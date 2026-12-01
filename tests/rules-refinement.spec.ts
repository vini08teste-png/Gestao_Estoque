import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { inputDay, plusDays, todayInBrazil } from "../lib/equipment";
import { createAdmin, seedScenario, testDb } from "./fixtures";

type Account = { email: string; password: string };
const companyId = "tsa";

async function login(page: Page, { email, password }: Account) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/tsa$/, { timeout: 15_000 });
}
async function logout(page: Page) {
  await page.goto("/tsa");
  await page.locator(".sidebar").getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test("transferência cancela pedidos antigos sem contrato e o desligamento cancela todos os pedidos abertos", async ({ page }) => {
  test.setTimeout(120_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    const target = await db.warehouse.create({ data: { companyId, unitId: s.unit.id, name: `Destino ${s.tag}`, contractNumber: `DEST-${s.tag}` } });
    const request = (contractId: string | null, reason: string) => db.equipmentRequest.create({ data: { companyId, id: randomUUID(),
      employeeId: s.worker.id, unitId: s.unit.id, contractId, equipmentId: s.uniform.item.id, quantity: 1, reason, status: "WAITING_DELIVERY" } });
    const [legacy, current] = await Promise.all([request(null, "Pedido antigo sem contrato"), request(s.warehouse.id, "Pedido do contrato")]);
    await login(page, admin);

    // Pedido antigo sem contrato de um colaborador de outro contrato não bloqueia o encerramento do contrato novo.
    await page.goto(`/tsa/estoque?acao=encerrar&contrato=${target.id}`);
    await expect(page.getByRole("dialog", { name: "Encerrar contrato" })).toContainText(/Solicitações pendentes0/);
    await page.goto(`/tsa/estoque?acao=encerrar&contrato=${s.warehouse.id}`);
    await expect(page.getByRole("dialog", { name: "Encerrar contrato" })).toContainText(/Consultar solicitações do contrato2/);

    // Transferência: o pedido sem contrato pertence ao contrato principal anterior.
    await page.goto(`/tsa/colaboradores?edit=${s.worker.id}`);
    await page.getByLabel("Contrato", { exact: true }).selectOption(target.id);
    await expect(page.locator(`input[name="additionalContract"][value="${s.warehouse.id}"]`)).not.toBeChecked();
    await expect(page.locator(".contract-change-warning")).toHaveText(
      "Este colaborador possui 2 solicitações abertas no contrato anterior. Elas serão canceladas automaticamente após a transferência.");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Contrato atualizado. 2 solicitações anteriores foram canceladas.");
    for (const row of await db.equipmentRequest.findMany({ where: { id: { in: [legacy.id, current.id] } } })) {
      expect(row).toMatchObject({ status: "CANCELLED", decisionNote: "Cancelado automaticamente por mudança de contrato." });
    }

    // Desligamento pelo cadastro: aviso prévio e cancelamento de todos os pedidos abertos.
    const fresh = await request(target.id, "Pedido do contrato novo");
    await page.goto(`/tsa/colaboradores?edit=${s.worker.id}`);
    await page.getByLabel("Cadastro ativo").uncheck();
    await expect(page.locator(".contract-change-warning")).toHaveText(
      "Este colaborador possui 1 solicitação aberta. Ela será cancelada automaticamente com o desligamento.");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Desligamento registrado." })).toHaveText(
      "Desligamento registrado. 1 solicitação anterior foi cancelada.");
    expect(await db.equipmentRequest.findUniqueOrThrow({ where: { companyId_id: { companyId, id: fresh.id } } })).toMatchObject({
      status: "CANCELLED", decisionNote: "Cancelado automaticamente pelo desligamento do colaborador." });
    const event = await db.equipmentEvent.findFirstOrThrow({ where: { companyId, subjectId: fresh.id, kind: "CANCELLED" } });
    expect(event.actorId).toBe(admin.id);
    expect(JSON.parse(event.note!)).toMatchObject({ automatic: true, deactivation: true, employeeId: s.worker.id, previousStatus: "WAITING_DELIVERY" });

    // Desligamento pela janela de desativação também cancela, inclusive pedidos sem contrato.
    await page.goto(`/tsa/colaboradores?apagar=${s.outside.id}`);
    await page.getByRole("button", { name: "Desativar colaborador" }).click();
    await expect(page).toHaveURL(/resultado=desativado&cancelados=1/);
    expect(await db.equipmentRequest.findUniqueOrThrow({ where: { companyId_id: { companyId, id: s.outsideRequest.id } } })).toMatchObject({
      status: "CANCELLED", decisionNote: "Cancelado automaticamente pelo desligamento do colaborador." });
  } finally { await db.$disconnect(); }
});

test("mínimo geral sem contrato com o item gera um único alerta e o R.O. não reduz abaixo do geral", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const empty = await db.warehouse.create({ data: { companyId, unitId: s.unit.id, name: `Sem itens ${s.tag}`, contractNumber: `VAZIO-${s.tag}` } });
    const unused = await db.equipment.create({ data: { companyId, name: `Item sem estoque ${s.tag}`, category: "EPI", makerModel: "Teste", notes: "" } });
    await db.stockMinimum.createMany({ data: [
      { companyId, unitId: s.unit.id, equipmentId: s.uniform.item.id, quantity: 10 },
      { companyId, unitId: s.unit.id, equipmentId: unused.id, quantity: 3 },
    ] });
    await login(page, s.manager);
    await page.goto("/tsa/alertas?tipo=estoque");
    const rows = page.getByRole("region", { name: "Alertas identificados" }).getByRole("row");
    await expect(rows.filter({ hasText: s.uniform.item.name })).toHaveCount(1);
    await expect(rows.filter({ hasText: s.uniform.item.name })).toContainText(s.warehouse.contractNumber!);
    await expect(rows.filter({ hasText: `VAZIO-${s.tag}` })).toHaveCount(0);
    const single = rows.filter({ hasText: unused.name });
    await expect(single).toHaveCount(1);
    await expect(single).toContainText("Nenhum contrato com o item");
    await expect(single).toContainText("0 / 3 un.");
    await expect(single.getByRole("link")).toHaveAttribute("href", `/tsa/estoque?unidade=${s.unit.id}`);
    await logout(page);

    await login(page, s.supervisor);
    const dialog = page.getByRole("dialog", { name: "Estoque mínimo do contrato" });
    const save = async (value: string) => {
      await page.goto(`/tsa/estoque?acao=minimo&contrato=${s.warehouse.id}&item=${s.uniform.item.id}`);
      await dialog.getByLabel("Utilizar mínimo geral do item").uncheck();
      const input = dialog.getByLabel("Mínimo específico do contrato");
      await input.evaluate((element: HTMLInputElement) => element.removeAttribute("min"));
      await input.fill(value);
      await dialog.getByRole("button", { name: "Salvar mínimo" }).click();
    };
    await save("0");
    await expect(dialog.getByRole("alert")).toContainText("não pode ser menor que o mínimo geral do item (10 un.)");
    await save("9");
    await expect(dialog.getByRole("alert")).toContainText("não pode ser menor que o mínimo geral do item (10 un.)");
    expect(await db.contractStockMinimum.count({ where: { companyId, warehouseId: s.warehouse.id } })).toBe(0);
    await save("12");
    await expect(dialog.getByRole("status")).toHaveText("Alterações salvas.");
    expect((await db.contractStockMinimum.findFirstOrThrow({ where: { companyId, warehouseId: s.warehouse.id } })).quantity).toBe(12);
    expect(empty.id).toBeTruthy();
  } finally { await db.$disconnect(); }
});

test("item retirado de uso é devolvido só como indisponível e a correção fica travada após devolução", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    const key = { companyId, warehouseId: s.warehouse.id, lotId: s.uniform.lot.id };
    const delivery = await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, equipmentId: s.uniform.item.id,
      warehouseId: s.warehouse.id, lotId: s.uniform.lot.id, actorId: s.operator.id, quantity: 1, deliveredAt: plusDays(todayInBrazil(), -5),
      receipt: { create: { actorId: s.employeeAccount.id } } } });
    await db.stockMovement.create({ data: { ...key, delta: -1, actorId: s.operator.id, deliveryId: delivery.id } });
    await db.deliveryRetirement.create({ data: { companyId, deliveryId: delivery.id, actorId: s.employeeAccount.id, reason: "DAMAGED", note: "Rasgado", retiredAt: new Date() } });
    const balance = async () => (await db.stock.findUniqueOrThrow({ where: { companyId_warehouseId_lotId: key } })).quantity;
    const before = await balance();
    await login(page, s.operator);
    await page.goto(`/tsa/entregas?devolver=${delivery.id}`);
    const dialog = page.getByRole("dialog", { name: "Registrar devolução" });
    await expect(dialog).toContainText("Este item foi retirado de uso. A devolução é registrada como indisponível");
    await expect(dialog.getByLabel(/Apto/)).toBeDisabled();
    // O servidor também recusa a condição apta.
    await dialog.getByLabel(/Apto/).evaluate((input: HTMLInputElement) => { input.disabled = false; input.checked = true; });
    await dialog.getByRole("button", { name: "Registrar devolução" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Registre a devolução como indisponível.");
    await page.goto(`/tsa/entregas?devolver=${delivery.id}`);
    await dialog.getByRole("button", { name: "Registrar devolução" }).click();
    await expect(dialog).toContainText("Não há unidades em uso nesta entrega.");
    expect(await db.independentReturn.findFirstOrThrow({ where: { companyId, deliveryId: delivery.id } })).toMatchObject({ condition: "indisponivel", quantity: 1 });
    expect(await balance()).toBe(before);
    await logout(page);

    // Ficha de papel com devolução: colaborador e item não podem mais ser trocados na correção.
    const paper = await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, equipmentId: s.scarce.item.id,
      actorId: s.operator.id, quantity: 2, trackedUsage: false, deliveredAt: plusDays(todayInBrazil(), -40),
      receipt: { create: { actorId: s.operator.id, historical: true } } } });
    await login(page, admin);
    await page.goto(`/tsa/entregas?edit=${paper.id}`);
    await expect(page.locator('select[name="employee"]')).toBeVisible();
    await db.$transaction([
      db.independentReturn.create({ data: { companyId, id: randomUUID(), deliveryId: paper.id, actorId: admin.id, quantity: 1,
        returnedAt: todayInBrazil(), condition: "indisponivel" } }),
      db.delivery.update({ where: { companyId_id: { companyId, id: paper.id } }, data: { returnedQuantity: 1 } }),
    ]);
    await page.goto(`/tsa/entregas?edit=${paper.id}`);
    await expect(page.locator('select[name="employee"]')).toHaveCount(0);
    await expect(page.locator('input[name="quantity"]')).toHaveAttribute("readonly", "");
  } finally { await db.$disconnect(); }
});

test("troca com devolução apta credita o lote de origem com movimento próprio", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const oldItem = await db.equipment.create({ data: { companyId, name: `Item antigo ${s.tag}`, category: "EPI", makerModel: "Teste", notes: "" } });
    const oldLot = await db.equipmentLot.create({ data: { companyId, equipmentId: oldItem.id, code: `OLD-${s.tag}` } });
    const key = { companyId, warehouseId: s.warehouse.id, lotId: oldLot.id };
    await db.stock.create({ data: { ...key, quantity: 3 } });
    const original = await db.delivery.create({ data: { ...key, id: randomUUID(), employeeId: s.worker.id, actorId: s.operator.id,
      equipmentId: oldItem.id, quantity: 2, deliveredAt: plusDays(todayInBrazil(), -20), receipt: { create: { actorId: s.employeeAccount.id } } } });
    await db.stockMovement.create({ data: { ...key, delta: -2, actorId: s.operator.id, deliveryId: original.id } });
    const request = await db.equipmentRequest.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, unitId: s.unit.id,
      equipmentId: s.uniform.item.id, quantity: 1, reason: "Troca com item em bom estado.", status: "WAITING_DELIVERY", replacementForId: original.id } });
    await login(page, s.operator);
    await page.goto(`/tsa/entregas?solicitacao=${request.id}`);
    await page.getByLabel("Data da devolução").fill(inputDay(todayInBrazil()));
    await page.getByLabel(/Apto para reutilização/).check();
    await page.getByRole("button", { name: "Confirmar entrega" }).click();
    await expect(page.getByText("Entrega registrada e saldo atualizado.")).toBeVisible();
    expect(await db.deliveryReturn.findUniqueOrThrow({ where: { companyId_requestId: { companyId, requestId: request.id } } })).toMatchObject({
      condition: "apto", warehouseId: s.warehouse.id, lotId: oldLot.id, quantity: 1 });
    expect((await db.stock.findUniqueOrThrow({ where: { companyId_warehouseId_lotId: key } })).quantity).toBe(4);
    expect(await db.stockMovement.findMany({ where: { companyId, tradeReturnId: request.id }, select: { delta: true, lotId: true } }))
      .toEqual([{ delta: 1, lotId: oldLot.id }]);
    expect((await db.delivery.findUniqueOrThrow({ where: { companyId_id: { companyId, id: original.id } } })).returnedQuantity).toBe(1);
    expect(await db.equipmentEvent.count({ where: { companyId, subjectId: original.id, kind: "RETURNED_TO_STOCK" } })).toBe(1);
    await page.goto(`/tsa/estoque?acao=movimentacoes&contrato=${s.warehouse.id}&lote=${oldLot.id}`);
    await expect(page.getByRole("row").filter({ hasText: "Devolução na troca" })).toHaveCount(1);
  } finally { await db.$disconnect(); }
});

test("histórico filtra entregas do próprio destinatário e a visão geral leva o filtro de unidade", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    const ro = await db.userScope.findUniqueOrThrow({ where: { companyId_userId: { companyId, userId: s.supervisor.id } } });
    const own = await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: ro.employeeId!, equipmentId: s.scarce.item.id,
      actorId: s.supervisor.id, quantity: 1, trackedUsage: false, deliveredAt: todayInBrazil() } });
    await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, equipmentId: s.scarce.item.id,
      actorId: s.supervisor.id, quantity: 1, trackedUsage: false, deliveredAt: todayInBrazil() } });
    await login(page, admin);
    await page.goto(`/tsa/entregas?q=${encodeURIComponent(s.scarce.item.name)}`);
    await expect(page.getByRole("row").filter({ hasText: s.scarce.item.name })).toHaveCount(2);
    await page.getByLabel("Somente registradas pelo próprio destinatário").check();
    await page.getByRole("button", { name: "Aplicar" }).click();
    await expect(page).toHaveURL(/registro=proprio/);
    const rows = page.getByRole("row").filter({ hasText: s.scarce.item.name });
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Registrada pelo próprio destinatário");
    expect(own.id).toBeTruthy();

    await page.goto(`/tsa?unidade=${s.unit.id}`);
    await expect(page.getByRole("link", { name: /Colaboradores ativos/ })).toHaveAttribute("href", `/tsa/colaboradores?status=ativo&unidade=${s.unit.id}`);
    await page.getByRole("link", { name: /Colaboradores ativos/ }).click();
    await expect(page.getByRole("row").filter({ hasText: s.worker.name })).toHaveCount(1);
    await expect(page.getByRole("row").filter({ hasText: s.outside.name })).toHaveCount(0);
  } finally { await db.$disconnect(); }
});
