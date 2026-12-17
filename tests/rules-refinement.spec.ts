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

test("pedido sem contrato não é atribuído na transferência e o desligamento cancela todos os pedidos abertos", async ({ page }) => {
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

    // Origem desconhecida: o pedido sem contrato pesa em todos os contratos da unidade até o tratamento administrativo.
    await page.goto(`/tsa/estoque?acao=encerrar&contrato=${target.id}`);
    await expect(page.getByRole("dialog", { name: "Encerrar contrato" })).toContainText("Consultar solicitações do contrato1");
    await page.goto(`/tsa/estoque?acao=encerrar&contrato=${s.warehouse.id}`);
    await expect(page.getByRole("dialog", { name: "Encerrar contrato" })).toContainText("Consultar solicitações do contrato2");

    // Transferência: só o pedido do contrato anterior é cancelado; o pedido sem contrato é preservado.
    await page.goto(`/tsa/colaboradores?edit=${s.worker.id}`);
    await page.getByLabel("Contrato", { exact: true }).selectOption(target.id);
    await expect(page.locator(`input[name="additionalContract"][value="${s.warehouse.id}"]`)).not.toBeChecked();
    await expect(page.locator(".contract-change-warning")).toHaveText(
      "Este colaborador possui 1 solicitação aberta no contrato anterior. Ela será cancelada automaticamente após a transferência.");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Contrato atualizado. 1 solicitação anterior foi cancelada.");
    expect(await db.equipmentRequest.findUniqueOrThrow({ where: { companyId_id: { companyId, id: current.id } } })).toMatchObject({
      status: "CANCELLED", decisionNote: "Cancelado automaticamente por mudança de contrato." });
    expect(await db.equipmentRequest.findUniqueOrThrow({ where: { companyId_id: { companyId, id: legacy.id } } })).toEqual(legacy);

    // Desligamento pelo cadastro: aviso prévio e cancelamento de todos os pedidos abertos da pessoa, com ou sem contrato.
    const fresh = await request(target.id, "Pedido do contrato novo");
    await page.goto(`/tsa/colaboradores?edit=${s.worker.id}`);
    await page.getByLabel("Cadastro ativo").uncheck();
    await expect(page.locator(".contract-change-warning")).toHaveText(
      "Este colaborador possui 2 solicitações abertas. Elas serão canceladas automaticamente com o desligamento.");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Desligamento registrado." })).toHaveText(
      "Desligamento registrado. 2 solicitações anteriores foram canceladas.");
    for (const row of await db.equipmentRequest.findMany({ where: { id: { in: [fresh.id, legacy.id] } } })) {
      expect(row).toMatchObject({ status: "CANCELLED", decisionNote: "Cancelado automaticamente pelo desligamento do colaborador." });
    }
    const event = await db.equipmentEvent.findFirstOrThrow({ where: { companyId, subjectId: fresh.id, kind: "CANCELLED" } });
    expect(event.actorId).toBe(admin.id);
    expect(JSON.parse(event.note!)).toMatchObject({ automatic: true, deactivation: true, employeeId: s.worker.id, previousStatus: "WAITING_DELIVERY" });

    // Desligamento pela janela de desativação também cancela.
    await page.goto(`/tsa/colaboradores?apagar=${s.outside.id}`);
    await page.getByRole("button", { name: "Desativar colaborador" }).click();
    await expect(page).toHaveURL(/resultado=desativado&cancelados=1/);
    expect(await db.equipmentRequest.findUniqueOrThrow({ where: { companyId_id: { companyId, id: s.outsideRequest.id } } })).toMatchObject({
      status: "CANCELLED", decisionNote: "Cancelado automaticamente pelo desligamento do colaborador." });
  } finally { await db.$disconnect(); }
});

test("administrador consulta e cancela em lote pedidos abertos de colaboradores inativos", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    const former = await db.employee.create({ data: { companyId, unitId: s.unit.id, name: `Desligado ${s.tag}`, registration: `${s.tag}-DESL`,
      department: "Operação", jobTitle: "Auxiliar", contractId: s.warehouse.id, active: false } });
    const request = (status: "WAITING_DELIVERY" | "PENDING_APPROVAL" | "COMPLETED") => db.equipmentRequest.create({ data: { companyId, id: randomUUID(),
      employeeId: former.id, unitId: s.unit.id, contractId: s.warehouse.id, equipmentId: s.uniform.item.id, quantity: 1, reason: `Antigo ${status}`, status } });
    const [, , completed] = await Promise.all([request("WAITING_DELIVERY"), request("PENDING_APPROVAL"), request("COMPLETED")]);
    const openInactive = { companyId, status: { in: ["WAITING_CATALOG" as const, "PENDING_APPROVAL" as const, "WAITING_DELIVERY" as const] }, employee: { active: false } };
    const expected = await db.equipmentRequest.count({ where: openInactive });
    await login(page, admin);
    await page.goto("/tsa/solicitacoes");
    const panel = page.getByRole("region", { name: "Tratamento administrativo" });
    await expect(panel.getByRole("link", { name: `Colaboradores inativos: ${expected} solicitações abertas` })).toBeVisible();
    await panel.getByRole("link", { name: /Colaboradores inativos/ }).click();
    await expect(page).toHaveURL(/tratamento=inativos/);
    await expect(page.getByRole("article").filter({ hasText: `Desligado ${s.tag}` })).toHaveCount(2);
    await expect(panel).toContainText(`Serão canceladas ${expected} solicitações abertas`);

    // A lista muda antes da confirmação: nada é cancelado.
    await request("WAITING_DELIVERY");
    await panel.getByRole("button", { name: `Cancelar ${expected} solicitações` }).click();
    await expect(panel.getByRole("alert")).toContainText("A lista mudou. Revise a quantidade e confirme novamente.");
    expect(await db.equipmentRequest.count({ where: openInactive })).toBe(expected + 1);

    await page.reload();
    await panel.getByRole("button", { name: `Cancelar ${expected + 1} solicitações` }).click();
    await expect(page).toHaveURL(new RegExp(`tratamento=inativos&cancelados=${expected + 1}`));
    await expect(panel.getByRole("status")).toContainText(`${expected + 1} solicitações canceladas.`);
    expect(await db.equipmentRequest.count({ where: openInactive })).toBe(0);
    expect((await db.equipmentRequest.findUniqueOrThrow({ where: { companyId_id: { companyId, id: completed.id } } })).status).toBe("COMPLETED");
    const cancelledIds = (await db.equipmentRequest.findMany({ where: { companyId, employeeId: former.id, status: "CANCELLED" }, select: { id: true } })).map(({ id }) => id);
    const events = await db.equipmentEvent.findMany({ where: { companyId, kind: "CANCELLED", subjectId: { in: cancelledIds } } });
    expect(events).toHaveLength(3);
    expect(events.every((event) => event.actorId === admin.id && JSON.parse(event.note!).batch === true && JSON.parse(event.note!).group === "inativos")).toBe(true);
    await logout(page);

    // Outros perfis não têm o tratamento.
    await login(page, s.manager);
    await page.goto("/tsa/solicitacoes?tratamento=inativos");
    await expect(page.getByRole("region", { name: "Tratamento administrativo" })).toHaveCount(0);
  } finally { await db.$disconnect(); }
});

test("mínimo geral sem contrato com o item gera um único alerta e só o gestor define o mínimo do contrato", async ({ page }) => {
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

    // O mínimo é definido pelo gestor: o R.O. só consulta.
    const dialog = page.getByRole("dialog", { name: "Estoque mínimo do contrato" });
    const minimumPath = `/tsa/estoque?acao=minimo&contrato=${s.warehouse.id}&item=${s.uniform.item.id}`;
    await login(page, s.supervisor);
    await page.goto(minimumPath);
    await expect(dialog).toContainText("Consulta somente. O mínimo é definido pelo gestor.");
    await expect(dialog.getByRole("button", { name: "Salvar mínimo" })).toHaveCount(0);
    await logout(page);
    // O gestor pode definir qualquer valor, inclusive abaixo do mínimo geral.
    await login(page, s.manager);
    await page.goto(minimumPath);
    await dialog.getByLabel("Utilizar mínimo geral do item").uncheck();
    await dialog.getByLabel("Mínimo específico do contrato").fill("3");
    await dialog.getByRole("button", { name: "Salvar mínimo" }).click();
    await expect(dialog.getByRole("status")).toHaveText("Alterações salvas.");
    expect((await db.contractStockMinimum.findFirstOrThrow({ where: { companyId, warehouseId: s.warehouse.id } })).quantity).toBe(3);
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
    await db.delivery.update({ where: { companyId_id: { companyId, id: delivery.id } }, data: { retiredQuantity: 1,
      retirements: { create: { id: randomUUID(), actorId: s.employeeAccount.id, reason: "DAMAGED", quantity: 1, note: "Rasgado", retiredAt: new Date() } } } });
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
    const events = await db.equipmentEvent.findMany({ where: { companyId, subjectId: delivery.id }, orderBy: { occurredAt: "asc" } });
    await page.goto(`/tsa/entregas?devolver=${delivery.id}`);
    // Formulário aberto em outra aba antes da devolução: a segunda tentativa é recusada.
    const second = await page.context().newPage();
    await second.goto(`/tsa/entregas?devolver=${delivery.id}`);
    await dialog.getByRole("button", { name: "Registrar devolução" }).click();
    await expect(page.getByRole("status")).toHaveText("Devolução registrada.");
    await page.goto(`/tsa/entregas?devolver=${delivery.id}`);
    await expect(dialog).toContainText("As unidades retiradas de uso desta entrega já foram devolvidas.");
    const stale = second.getByRole("dialog", { name: "Registrar devolução" });
    await stale.getByRole("button", { name: "Registrar devolução" }).click();
    await expect(stale.getByRole("alert")).toContainText("O registro mudou");
    await second.close();
    // Uma única devolução física, sem saldo negativo, sem disponibilizar o material e preservando os eventos anteriores.
    expect(await db.independentReturn.findMany({ where: { companyId, deliveryId: delivery.id }, select: { condition: true, quantity: true, lotId: true } }))
      .toEqual([{ condition: "indisponivel", quantity: 1, lotId: s.uniform.lot.id }]);
    const after = await db.delivery.findUniqueOrThrow({ where: { companyId_id: { companyId, id: delivery.id } } });
    expect(after.quantity - after.returnedQuantity - after.replacedWithoutReturn).toBe(0);
    expect(await db.stockMovement.count({ where: { companyId, returnId: { not: null }, independentReturn: { deliveryId: delivery.id } } })).toBe(0);
    expect(await balance()).toBe(before);
    const latest = await db.equipmentEvent.findMany({ where: { companyId, subjectId: delivery.id }, orderBy: { occurredAt: "asc" } });
    expect(latest.slice(0, events.length)).toEqual(events);
    expect(latest.slice(events.length).map(({ kind }) => kind)).toEqual(["INDEPENDENT_RETURN_RECORDED"]);
    expect(JSON.parse(latest.at(-1)!.note!)).toMatchObject({ retired: true, condition: "indisponivel" });
    await logout(page);
    // A quantidade em uso não muda: o item retirado já estava fora de uso antes da devolução.
    await login(page, s.employeeAccount);
    await page.goto("/tsa/meus-epis");
    await expect(page.getByRole("region", { name: "Itens em uso" })).not.toContainText(s.uniform.item.name);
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
    // EPI reutilizável (ex.: capacete): pode voltar ao estoque quando devolvido apto.
    const oldItem = await db.equipment.create({ data: { companyId, name: `Item antigo ${s.tag}`, category: "EPI", makerModel: "Teste", notes: "", reusable: true } });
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
    await page.getByRole("button", { name: "Filtrar" }).click();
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

test("todo EPI novo pertence a um contrato e os registros antigos sem contrato continuam válidos", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    const legacy = await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, equipmentId: s.scarce.item.id,
      actorId: s.operator.id, quantity: 1, trackedUsage: false, deliveredAt: plusDays(todayInBrazil(), -90),
      receipt: { create: { actorId: s.operator.id, historical: true } } } });
    const legacyRequest = await db.equipmentRequest.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, unitId: s.unit.id,
      equipmentId: s.uniform.item.id, quantity: 1, reason: "Pedido antigo válido", status: "WAITING_DELIVERY" } });
    await login(page, s.operator);
    await page.goto(`/tsa/entregas?edit=ficha&colaborador=${s.worker.id}`);
    const contract = page.getByRole("textbox", { name: /Número do contrato/ });
    await expect(contract).toHaveAttribute("required", "");
    await page.getByRole("combobox", { name: "Item", exact: true }).selectOption(s.uniform.item.id);
    await page.getByLabel("Data da entrega").fill("2025-03-10");
    await contract.fill(`INEXISTENTE-${s.tag}`);
    await page.getByRole("button", { name: "Salvar e continuar" }).click();
    await expect(page.locator("form").getByRole("alert")).toContainText("Todo EPI registrado deve pertencer a um contrato.");
    await contract.fill(s.warehouse.contractNumber!);
    await page.getByRole("button", { name: "Salvar e continuar" }).click();
    await expect(page.getByText("Entrega anterior registrada.")).toBeVisible();
    await expect(contract).toHaveValue(s.warehouse.contractNumber!);
    expect(await db.delivery.findFirstOrThrow({ where: { companyId, employeeId: s.worker.id, deliveredAt: new Date("2025-03-10") } }))
      .toMatchObject({ historicalContractId: s.warehouse.id, warehouseId: null });
    await logout(page);

    // Registro antigo sem contrato pode ser corrigido sem receber contrato; o pedido antigo continua aberto e válido.
    await login(page, admin);
    await page.goto(`/tsa/entregas?edit=${legacy.id}`);
    await expect(page.getByText("(registro antigo sem contrato)")).toBeVisible();
    await page.getByLabel("Motivo da correção").fill("Ajuste de data.");
    await page.getByLabel("Data da entrega").fill(inputDay(plusDays(todayInBrazil(), -80)));
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect.poll(async () => (await db.delivery.findUniqueOrThrow({ where: { companyId_id: { companyId, id: legacy.id } } })).deliveredAt.getTime())
      .toBe(plusDays(todayInBrazil(), -80).getTime());
    await page.goto("/tsa/solicitacoes?tratamento=sem-contrato");
    const panel = page.getByRole("region", { name: "Tratamento administrativo" });
    await expect(panel).toContainText("Continuam válidas");
    await expect(panel.getByRole("button", { name: /Cancelar/ })).toHaveCount(0);
    expect((await db.equipmentRequest.findUniqueOrThrow({ where: { companyId_id: { companyId, id: legacyRequest.id } } })).status).toBe("WAITING_DELIVERY");
  } finally { await db.$disconnect(); }
});

test("nome do colaborador é gravado em caixa alta, com acentos e espaços padronizados", async ({ page }) => {
  test.setTimeout(60_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    await login(page, admin);
    await page.goto("/tsa/colaboradores?edit=novo");
    await page.getByLabel("Matrícula").fill(`${s.tag}-CX`);
    await page.getByLabel("Nome completo").fill("  joão   da conceição ");
    await page.locator('select[name="unit"]').selectOption(s.unit.id);
    await page.locator('select[name="contract"]').selectOption(s.warehouse.id);
    await page.getByLabel("Função").fill("Auxiliar");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page).toHaveURL(/\/tsa\/colaboradores/);
    await expect.poll(async () => (await db.employee.findFirst({ where: { companyId, registration: `${s.tag}-CX`.toUpperCase() } }))?.name)
      .toBe("JOÃO DA CONCEIÇÃO");
  } finally { await db.$disconnect(); }
});

test("administrador informa o contrato de ficha conferida sem contrato, sem alterar o resto do registro", async ({ page }) => {
  test.setTimeout(60_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    const closed = await db.warehouse.create({ data: { companyId, unitId: s.unit.id, name: `Antigo ${s.tag}`, contractNumber: `ANT-${s.tag}`, active: false } });
    const paper = await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, equipmentId: s.scarce.item.id,
      actorId: s.operator.id, quantity: 1, trackedUsage: false, deliveredAt: plusDays(todayInBrazil(), -200), conferenceRevision: 1,
      conferenceAt: new Date(), receipt: { create: { actorId: s.operator.id, historical: true } } } });
    await login(page, admin);
    await page.goto(`/tsa/entregas?q=${encodeURIComponent(s.worker.registration)}`);
    const row = page.getByRole("row").filter({ hasText: s.scarce.item.name });
    await expect(row).toContainText("Registro preservado");
    await row.getByRole("link", { name: "Informar contrato" }).click();
    await page.locator('select[name="contractNumber"]').selectOption(`ANT-${s.tag}`);
    await page.getByLabel("Motivo").fill("Atribuição por período.");
    await page.getByRole("button", { name: "Salvar contrato" }).click();
    await expect(page.getByRole("status")).toHaveText("Contrato informado.");
    const after = await db.delivery.findUniqueOrThrow({ where: { companyId_id: { companyId, id: paper.id } } });
    expect(after).toEqual({ ...paper, contractNumber: `ANT-${s.tag}`, historicalContractId: closed.id });
    const event = await db.equipmentEvent.findFirstOrThrow({ where: { companyId, subjectId: paper.id, kind: "DELIVERY_CONTRACT_ASSIGNED" } });
    expect(event.actorId).toBe(admin.id);
    await page.goto(`/tsa/entregas?informar=${paper.id}`);
    await expect(page.getByText("Esta entrega já tem contrato.")).toBeVisible();
  } finally { await db.$disconnect(); }
});

test("unidade de medida do item aparece na ficha individual", async ({ page }) => {
  test.setTimeout(60_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    await db.equipment.update({ where: { companyId_id: { companyId, id: s.scarce.item.id } }, data: { category: "EPI", certificate: "30916" } });
    await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, equipmentId: s.scarce.item.id, actorId: s.operator.id,
      quantity: 2, trackedUsage: false, historicalContractId: s.warehouse.id, contractNumber: s.warehouse.contractNumber,
      deliveredAt: plusDays(todayInBrazil(), -10), receipt: { create: { actorId: s.operator.id, historical: true } } } });
    await login(page, admin);

    // Item: unidade de medida no cadastro.
    await page.goto(`/tsa/epis?edit=${s.scarce.item.id}`);
    await page.getByLabel("Validade do CA").fill("2030-12-31");
    await page.getByLabel("Unidade de medida").selectOption("PAR");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect.poll(async () => (await db.equipment.findUniqueOrThrow({ where: { companyId_id: { companyId, id: s.scarce.item.id } } })).measureUnit).toBe("PAR");

    // Ficha individual.
    await page.goto(`/tsa/relatorios?tipo=ficha&colaborador=${s.worker.id}`);
    await expect(page.locator(".epi-sheet-data")).not.toContainText("Admissão");
    const row = page.getByRole("row").filter({ hasText: s.scarce.item.name });
    await expect(row.locator('[data-column="Unidade de medida"]')).toHaveText("Par");
  } finally { await db.$disconnect(); }
});

test("login: só tentativas erradas bloqueiam e a senha temporária libera na hora", async ({ page }) => {
  test.setTimeout(300_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    const attempt = async (password: string) => {
      await page.goto("/login");
      await page.getByLabel("E-mail").fill(s.employeeAccount.email);
      await page.getByLabel("Senha", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Entrar", exact: true }).click();
    };
    // Logins certos seguidos não bloqueiam.
    for (let i = 0; i < 11; i++) {
      await attempt(s.employeeAccount.password);
      await expect(page).toHaveURL(/\/tsa$/, { timeout: 15_000 });
      await page.context().clearCookies();
    }
    // Dez tentativas erradas bloqueiam, até com a senha certa.
    for (let i = 0; i < 10; i++) {
      await attempt("senha-errada-123");
      await expect(page.getByText("Não foi possível entrar")).toBeVisible();
    }
    await attempt(s.employeeAccount.password);
    await expect(page.getByText("Não foi possível entrar")).toBeVisible();
    // O administrador define uma senha temporária: o bloqueio sai na hora.
    await login(page, admin);
    await page.goto(`/tsa/usuarios?edit=${s.employeeAccount.id}`);
    await page.getByText("Redefinir senha", { exact: true }).first().click();
    await page.getByLabel("Nova senha temporária").fill("Temporaria-2026");
    await page.getByRole("button", { name: "Redefinir senha" }).click();
    await expect.poll(async () => (await db.user.findUniqueOrThrow({ where: { id: s.employeeAccount.id } })).mustChangePassword).toBe(true);
    await page.context().clearCookies();
    await attempt("Temporaria-2026");
    await expect(page).toHaveURL(/\/conta\/senha/, { timeout: 15_000 });
    await page.locator('input[name="currentPassword"]').fill("Temporaria-2026");
    await page.locator('input[name="password"]').fill("Definitiva-2026");
    await page.locator('input[name="confirmation"]').fill("Definitiva-2026");
    await page.getByRole("button", { name: "Salvar nova senha" }).click();
    await expect(page).not.toHaveURL(/\/conta\/senha/, { timeout: 15_000 });
    expect((await db.user.findUniqueOrThrow({ where: { id: s.employeeAccount.id } })).mustChangePassword).toBe(false);
  } finally { await db.$disconnect(); }
});

test("relatórios: abas em texto, agrupar por contrato e período por atalho", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    const other = await db.warehouse.create({ data: { companyId, unitId: s.unit.id, name: `REL ${s.tag}`, contractNumber: `REL-${s.tag}` } });
    await db.stock.create({ data: { companyId, warehouseId: other.id, lotId: s.uniform.lot.id, quantity: 3 } });
    const deliver = (warehouseId: string, deliveredAt: Date) => db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id,
      equipmentId: s.uniform.item.id, warehouseId, lotId: s.uniform.lot.id, actorId: s.operator.id, quantity: 1, deliveredAt } });
    await deliver(s.warehouse.id, todayInBrazil());
    await deliver(other.id, todayInBrazil());
    await deliver(other.id, plusDays(todayInBrazil(), -200));
    // Mais de 40 contratos: garante o campo de busca no lugar do menu.
    await db.warehouse.createMany({ data: Array.from({ length: 41 }, (_, index) =>
      ({ companyId, unitId: s.unit.id, name: `Massa ${s.tag} ${index}`, contractNumber: `MASSA-${s.tag}-${String(index).padStart(2, "0")}` })) });
    const ca = `CA${s.tag}`.slice(0, 12);
    await db.equipment.update({ where: { companyId_id: { companyId, id: s.uniform.item.id } }, data: { certificate: ca } });
    await login(page, admin);
    await page.goto("/tsa/relatorios");
    const tabs = page.getByRole("navigation", { name: "Relatório" });
    await expect(tabs.getByRole("link")).toHaveText(["Entregas", "Pendências", "Vencimentos", "Em falta", "Ficha individual"]);
    await expect(tabs.getByRole("link", { name: "Entregas" })).toHaveAttribute("aria-current", "page");
    // Este mês: as duas entregas de hoje, cada uma no grupo do seu contrato.
    const mine = page.locator("tbody tr:not(.report-group)").filter({ hasText: s.uniform.item.name });
    await expect(mine).toHaveCount(2);
    await expect(page.locator(".report-group").filter({ hasText: `REL-${s.tag}` })).toHaveCount(1);
    await expect(page.locator(".report-totals")).toContainText("aguardando confirmação");
    // Desagrupar: some o título dos grupos, a lista continua.
    await page.getByLabel("Agrupar por contrato").uncheck();
    await expect(page).toHaveURL(/agrupar=0/);
    await expect(page.locator(".report-group")).toHaveCount(0);
    await expect(mine).toHaveCount(2);
    // Todo o período inclui a entrega antiga; o contrato filtra.
    await page.getByLabel("Período").selectOption("todos");
    await expect(mine).toHaveCount(3);
    // Muitos contratos: o menu vira busca; digita parte do número e escolhe.
    await expect(page.locator('select[name="contrato"]')).toHaveCount(0);
    await page.getByRole("combobox", { name: "Número do contrato" }).fill(`REL-${s.tag}`);
    await page.getByRole("option", { name: new RegExp(`REL-${s.tag}`) }).click();
    await expect(page).toHaveURL(new RegExp(`contrato=${other.id}`));
    await expect(mine).toHaveCount(2);
    await expect(page.getByRole("combobox", { name: "Número do contrato" })).toHaveValue(new RegExp(`REL-${s.tag}`));
    // A aba leva os filtros escolhidos.
    await tabs.getByRole("link", { name: "Em falta" }).click();
    await expect(page).toHaveURL(new RegExp(`tipo=compras.*contrato=${other.id}|contrato=${other.id}.*tipo=compras`));
    await expect(tabs.getByRole("link", { name: "Em falta" })).toHaveAttribute("aria-current", "page");
    // Todas as abas mostram o CA do produto.
    for (const name of ["Entregas", "Pendências", "Vencimentos", "Em falta"]) {
      await tabs.getByRole("link", { name }).click();
      await expect(tabs.getByRole("link", { name })).toHaveAttribute("aria-current", "page");
      const table = page.locator(".report-table");
      if (await table.count()) await expect(table.getByRole("columnheader", { name: "CA", exact: true })).toBeVisible();
    }
    await tabs.getByRole("link", { name: "Entregas" }).click();
    await expect(page.locator("tbody tr:not(.report-group)").filter({ hasText: s.uniform.item.name }).first()
      .locator('[data-column="CA"]')).toHaveText(ca);
  } finally { await db.$disconnect(); }
});
