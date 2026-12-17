import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { plusDays, todayInBrazil } from "../lib/equipment";
import { createAdmin, seedScenario, testDb } from "./fixtures";

type Account = { email: string; password: string };
const companyId = "tsa";
const open = ["WAITING_CATALOG", "PENDING_APPROVAL", "WAITING_DELIVERY"] as const;

async function login(page: Page, { email, password }: Account, company = "tsa") {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/${company}$`), { timeout: 15_000 });
}
async function logout(page: Page, company = "tsa") {
  await page.goto(`/${company}`);
  await page.locator(".sidebar").getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test("somente o administrador reativa um contrato encerrado, sem restaurar vínculos", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    const lynx = await seedScenario(db, "lynx");
    const lynxAdmin = await createAdmin(db, "lynx", lynx.tag);
    const closed = await db.warehouse.create({ data: { companyId, unitId: s.unit.id, name: `Encerrado ${s.tag}`, contractNumber: `ENC-${s.tag}`, active: false } });
    await db.stock.create({ data: { companyId, warehouseId: closed.id, lotId: s.uniform.lot.id, quantity: 0 } });
    const history = await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, equipmentId: s.uniform.item.id,
      warehouseId: closed.id, lotId: s.uniform.lot.id, actorId: s.operator.id, quantity: 1, deliveredAt: plusDays(todayInBrazil(), -30),
      receipt: { create: { actorId: s.employeeAccount.id } } } });
    const cancelled = await db.equipmentRequest.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, unitId: s.unit.id,
      contractId: closed.id, equipmentId: s.uniform.item.id, quantity: 1, reason: "Pedido antigo", status: "CANCELLED" } });
    const path = `/tsa/estoque?acao=reativar&contrato=${closed.id}`;
    for (const account of [s.manager, s.supervisor, s.operator]) {
      await login(page, account);
      expect((await page.request.get(path)).status(), account.email).toBe(404);
      await logout(page);
    }
    await login(page, lynxAdmin, "lynx");
    expect((await page.request.get(path)).status()).toBe(404);
    await logout(page, "lynx");
    await login(page, admin);
    await page.goto("/tsa/contratos");
    await page.getByRole("link", { name: `Reativar contrato ${closed.contractNumber}` }).click();
    const dialog = page.getByRole("dialog", { name: "Reativar contrato" });
    await expect(dialog).toContainText("Os vínculos anteriores de colaboradores e responsáveis não serão restabelecidos automaticamente.");
    await dialog.getByRole("button", { name: "Reativar contrato" }).click();
    await expect(page.getByRole("status")).toHaveText("Contrato reativado.");
    expect(await db.warehouse.findUniqueOrThrow({ where: { companyId_id: { companyId, id: closed.id } } })).toMatchObject({ active: true, contractNumber: closed.contractNumber });
    expect(await db.employeeContract.count({ where: { companyId, warehouseId: closed.id } })).toBe(0);
    expect(await db.delivery.findUniqueOrThrow({ where: { companyId_id: { companyId, id: history.id } } })).toEqual(history);
    expect((await db.equipmentRequest.findUniqueOrThrow({ where: { companyId_id: { companyId, id: cancelled.id } } })).status).toBe("CANCELLED");
    expect((await db.stock.findUniqueOrThrow({ where: { companyId_warehouseId_lotId: { companyId, warehouseId: closed.id, lotId: s.uniform.lot.id } } })).quantity).toBe(0);
    const event = await db.equipmentEvent.findFirstOrThrow({ where: { companyId, subjectId: closed.id, kind: "CONTRACT_REOPENED" } });
    expect(event.actorId).toBe(admin.id);
    expect(JSON.parse(event.note!)).toEqual({ unitId: s.unit.id, contractNumber: closed.contractNumber, before: "Encerrado", after: "Ativo" });
    expect((await page.request.get(path)).status()).toBe(404);
  } finally { await db.$disconnect(); }
});

test("mudança de contrato cancela só os pedidos abertos do vínculo encerrado", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    const [target, kept] = await Promise.all(["DESTINO", "MANTIDO"].map((label) =>
      db.warehouse.create({ data: { companyId, unitId: s.unit.id, name: `${label} ${s.tag}`, contractNumber: `${label}-${s.tag}` } })));
    await db.employeeContract.create({ data: { companyId, employeeId: s.worker.id, warehouseId: kept.id } });
    const request = (status: "WAITING_DELIVERY" | "PENDING_APPROVAL" | "WAITING_CATALOG" | "COMPLETED", contractId: string) => db.equipmentRequest.create({ data: {
      companyId, id: randomUUID(), employeeId: s.worker.id, unitId: s.unit.id, contractId, quantity: 1, reason: `Pedido ${status}`, status,
      ...(status === "WAITING_CATALOG" ? { requestedItem: "Item a identificar" } : { equipmentId: s.uniform.item.id }) } });
    const [waiting, approval, catalog, completed, other] = await Promise.all([
      request("WAITING_DELIVERY", s.warehouse.id), request("PENDING_APPROVAL", s.warehouse.id), request("WAITING_CATALOG", s.warehouse.id),
      request("COMPLETED", s.warehouse.id), request("WAITING_DELIVERY", kept.id)]);
    const deliveries = await db.delivery.findMany({ where: { companyId, employeeId: s.worker.id } });
    await login(page, admin);
    const edit = `/tsa/colaboradores?edit=${s.worker.id}`;
    const box = (id: string) => page.locator(`input[name="additionalContract"][value="${id}"]`);

    // Novo vínculo não cancela nada.
    await page.goto(edit);
    await box(target.id).check();
    await expect(page.locator(".contract-change-warning")).toHaveCount(0);
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page).toHaveURL(/\/tsa\/colaboradores$/);
    expect(await db.equipmentRequest.count({ where: { companyId, employeeId: s.worker.id, status: { in: [...open] } } })).toBe(4);

    // Transferência do contrato principal encerra o vínculo anterior.
    await page.goto(edit);
    await page.getByLabel("Contrato", { exact: true }).selectOption(target.id);
    // O contrato principal anterior é desmarcado automaticamente na transferência.
    await expect(box(s.warehouse.id)).not.toBeChecked();
    await expect(box(kept.id)).toBeChecked();
    await expect(page.locator(".contract-change-warning")).toHaveText(
      "Este colaborador possui 3 solicitações abertas no contrato anterior. Elas serão canceladas automaticamente após a transferência.");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Contrato atualizado. 3 solicitações anteriores foram canceladas.");
    const after = await db.equipmentRequest.findMany({ where: { id: { in: [waiting.id, approval.id, catalog.id, completed.id, other.id] } } });
    const status = Object.fromEntries(after.map((row) => [row.id, row]));
    for (const row of [waiting, approval, catalog]) {
      expect(status[row.id]).toMatchObject({ status: "CANCELLED", decisionNote: "Cancelado automaticamente por mudança de contrato.", contractId: s.warehouse.id });
    }
    expect(status[completed.id].status).toBe("COMPLETED");
    expect(status[other.id].status).toBe("WAITING_DELIVERY");
    expect(await db.delivery.findMany({ where: { companyId, employeeId: s.worker.id } })).toEqual(deliveries);
    const events = await db.equipmentEvent.findMany({ where: { companyId, subjectId: { in: [waiting.id, approval.id, catalog.id] }, kind: "CANCELLED" } });
    expect(events).toHaveLength(3);
    expect(events.every((event) => event.actorId === admin.id)).toBe(true);
    expect(events.map((event) => JSON.parse(event.note!)).find((note) => note.previousStatus === "PENDING_APPROVAL")).toMatchObject({
      automatic: true, employeeId: s.worker.id, fromContractId: s.warehouse.id, toContractIds: [], reason: "Cancelado automaticamente por mudança de contrato." });
    await logout(page);
    await login(page, s.employeeAccount);
    await page.goto("/tsa/minhas-solicitacoes?status=CANCELLED");
    await expect(page.getByRole("article").filter({ hasText: "Pedido PENDING_APPROVAL" })).toContainText("Cancelado automaticamente por mudança de contrato.");
  } finally { await db.$disconnect(); }
});

test("cancelamento por mudança de contrato e atendimento simultâneo têm um único resultado", async ({ page, browser, baseURL }) => {
  test.setTimeout(90_000);
  const db = testDb();
  const other = await browser.newContext({ baseURL });
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    const target = await db.warehouse.create({ data: { companyId, unitId: s.unit.id, name: `Destino ${s.tag}`, contractNumber: `DEST-${s.tag}` } });
    const request = await db.equipmentRequest.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, unitId: s.unit.id,
      contractId: s.warehouse.id, equipmentId: s.uniform.item.id, quantity: 1, reason: "Pedido disputado", status: "WAITING_DELIVERY" } });
    const operator = await other.newPage();
    await Promise.all([login(page, admin), login(operator, s.operator)]);
    await page.goto(`/tsa/colaboradores?edit=${s.worker.id}`);
    await page.getByLabel("Contrato", { exact: true }).selectOption(target.id);
    await operator.goto(`/tsa/entregas?solicitacao=${request.id}`);
    await expect(operator.getByRole("button", { name: "Confirmar entrega" })).toBeVisible();
    await Promise.all([
      page.getByRole("button", { name: "Salvar", exact: true }).click(),
      operator.getByRole("button", { name: "Confirmar entrega" }).click(),
    ]);
    await expect.poll(async () => (await db.equipmentRequest.findUniqueOrThrow({ where: { companyId_id: { companyId, id: request.id } } })).status,
      { timeout: 15_000 }).toMatch(/COMPLETED|CANCELLED/);
    await page.waitForLoadState("networkidle");
    await operator.waitForLoadState("networkidle");
    const final = await db.equipmentRequest.findUniqueOrThrow({ where: { companyId_id: { companyId, id: request.id } }, include: { delivery: true } });
    const stock = await db.stock.findUniqueOrThrow({ where: { companyId_warehouseId_lotId: { companyId, warehouseId: s.warehouse.id, lotId: s.uniform.lot.id } } });
    if (final.status === "COMPLETED") {
      expect(final.delivery).not.toBeNull();
      expect(stock.quantity).toBe(3);
    } else {
      expect(final.delivery).toBeNull();
      expect(final.decisionNote).toBe("Cancelado automaticamente por mudança de contrato.");
      expect(stock.quantity).toBe(4);
    }
    expect(await db.delivery.count({ where: { companyId, requestId: request.id } })).toBe(final.status === "COMPLETED" ? 1 : 0);
  } finally { await other.close(); await db.$disconnect(); }
});

test("devolução independente parcial e integral atualiza uso e estoque sem alterar a entrega original", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const db = testDb();
  const other = await browser.newContext({ baseURL });
  try {
    const s = await seedScenario(db);
    const proof = await db.deliveryProof.findFirstOrThrow({ where: { companyId, deliveryId: s.hiddenDelivery.id } });
    const stockKey = { companyId, warehouseId: s.warehouse.id, lotId: s.uniform.lot.id };
    const delivery = await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, equipmentId: s.uniform.item.id,
      warehouseId: s.warehouse.id, lotId: s.uniform.lot.id, actorId: s.operator.id, quantity: 5, returnedQuantity: 1, deliveredAt: plusDays(todayInBrazil(), -10),
      receipt: { create: { actorId: s.employeeAccount.id } },
      proof: { create: { name: proof.name, mime: proof.mime, content: proof.content, sha256: proof.sha256 } } } });
    await db.stockMovement.create({ data: { ...stockKey, delta: -5, actorId: s.operator.id, deliveryId: delivery.id } });
    const paper = await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, equipmentId: s.scarce.item.id,
      historicalContractId: s.warehouse.id, contractNumber: s.warehouse.contractNumber, actorId: s.operator.id, quantity: 2, trackedUsage: false,
      deliveredAt: plusDays(todayInBrazil(), -40), receipt: { create: { actorId: s.operator.id, historical: true } } } });
    const original = await db.delivery.findUniqueOrThrow({ where: { companyId_id: { companyId, id: delivery.id } }, include: { receipt: true, proof: true } });
    const balance = async () => (await db.stock.findUniqueOrThrow({ where: { companyId_warehouseId_lotId: stockKey } })).quantity;
    const before = await balance();
    const dialogPath = (id: string) => `/tsa/entregas?devolver=${id}`;

    // Colaborador e R.O. fora do escopo não registram devoluções.
    await login(page, s.employeeAccount);
    await page.goto(dialogPath(delivery.id));
    await expect(page.getByRole("dialog", { name: "Registrar devolução" })).toHaveCount(0);
    await logout(page);
    await login(page, s.supervisor);
    expect((await page.request.get(dialogPath(s.hiddenDelivery.id))).status()).toBe(404);

    // Devolução parcial de material apto: 4 restantes, devolve 2 e o saldo do lote recebe 2.
    const second = await other.newPage();
    await login(second, s.manager);
    await Promise.all([page.goto(`/tsa/entregas?q=${encodeURIComponent(s.worker.registration)}`), second.goto(dialogPath(delivery.id))]);
    await page.getByRole("link", { name: `Registrar devolução de ${s.uniform.item.name} para ${s.worker.name}` }).click();
    const dialog = page.getByRole("dialog", { name: "Registrar devolução" });
    await expect(dialog).toContainText("4 un.");
    await dialog.getByLabel("Quantidade devolvida").evaluate((input: HTMLInputElement) => input.removeAttribute("max"));
    await dialog.getByLabel("Quantidade devolvida").fill("5");
    await dialog.getByLabel(/Apto/).check();
    await dialog.getByRole("button", { name: "Registrar devolução" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Informe um número inteiro de 1 a 4.");
    await dialog.getByLabel("Quantidade devolvida").fill("2");
    await dialog.getByRole("button", { name: "Registrar devolução" }).click();
    await expect(dialog.getByRole("status")).toHaveText("Devolução registrada.");
    expect(await balance()).toBe(before + 2);

    // Formulário aberto antes da devolução (concorrência) é rejeitado.
    const stale = second.getByRole("dialog", { name: "Registrar devolução" });
    await stale.getByLabel("Quantidade devolvida").fill("1");
    await stale.getByLabel(/Indisponível/).check();
    await stale.getByRole("button", { name: "Registrar devolução" }).click();
    await expect(stale.getByRole("alert")).toContainText("O registro mudou");

    // Devolução integral do restante como material indisponível: não volta ao estoque.
    await page.goto(dialogPath(delivery.id));
    await expect(dialog).toContainText("2 un.");
    await dialog.getByLabel("Quantidade devolvida").fill("2");
    await dialog.getByLabel(/Indisponível/).check();
    await dialog.getByRole("button", { name: "Registrar devolução" }).click();
    // Devolveu tudo: volta ao histórico com o aviso; reabrir a devolução mostra que não resta nada.
    await expect(page.getByRole("status")).toHaveText("Devolução registrada.");
    await page.goto(dialogPath(delivery.id));
    await expect(dialog).toContainText("Não há unidades em uso nesta entrega.");
    expect(await balance()).toBe(before + 2);

    const returns = await db.independentReturn.findMany({ where: { companyId, deliveryId: delivery.id }, orderBy: { recordedAt: "asc" } });
    expect(returns.map(({ quantity, condition, actorId, lotId }) => ({ quantity, condition, actorId, lotId }))).toEqual([
      { quantity: 2, condition: "apto", actorId: s.supervisor.id, lotId: s.uniform.lot.id },
      { quantity: 2, condition: "indisponivel", actorId: s.supervisor.id, lotId: s.uniform.lot.id }]);
    expect(await db.stockMovement.findMany({ where: { companyId, returnId: { in: returns.map(({ id }) => id) } }, select: { delta: true } })).toEqual([{ delta: 2 }]);
    const updated = await db.delivery.findUniqueOrThrow({ where: { companyId_id: { companyId, id: delivery.id } }, include: { receipt: true, proof: true } });
    expect(updated).toEqual({ ...original, returnedQuantity: 5 });
    expect(await db.equipmentEvent.count({ where: { companyId, subjectId: delivery.id, kind: "INDEPENDENT_RETURN_RECORDED" } })).toBe(2);

    // Ficha de papel sem lote identificado: só pode ser registrada como indisponível.
    await page.goto(dialogPath(paper.id));
    await expect(dialog).toContainText("O lote original não foi identificado.");
    await expect(dialog.getByLabel(/Apto/)).toBeDisabled();
    await dialog.getByLabel("Quantidade devolvida").fill("1");
    await dialog.getByRole("button", { name: "Registrar devolução" }).click();
    await expect(dialog.getByRole("status")).toHaveText("Devolução registrada.");
    expect(await db.independentReturn.findFirst({ where: { companyId, deliveryId: paper.id } })).toMatchObject({ condition: "indisponivel", warehouseId: null, lotId: null });
    await logout(page);

    // Reflexo para o colaborador (a coluna "Situação do item" saiu do histórico): o item todo devolvido sai de "Itens em uso"
    // e o devolvido em parte mostra só o que resta.
    await login(page, s.employeeAccount);
    await page.goto("/tsa/meus-epis");
    const inUse = page.getByRole("region", { name: "Itens em uso" });
    await expect(inUse.locator(`[id="entrega-${delivery.id}"]`)).toHaveCount(0);
    await expect(inUse.locator(`[id="entrega-${paper.id}"] dl > div:first-child dd`)).toHaveText("1");
    await expect(page.getByRole("columnheader", { name: "Situação do item" })).toHaveCount(0);
    await expect(page.getByRole("columnheader", { name: "CA", exact: true })).toBeVisible();
  } finally { await other.close(); await db.$disconnect(); }
});

test("contrato encerrado bloqueia devolução para todos os perfis e a reativação volta a permitir", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    const contract = await db.warehouse.create({ data: { companyId, unitId: s.unit.id, name: `Temporário ${s.tag}`, contractNumber: `TEMP-${s.tag}` } });
    const key = { companyId, warehouseId: contract.id, lotId: s.uniform.lot.id };
    await db.stock.create({ data: { ...key, quantity: 0 } });
    const delivery = await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, equipmentId: s.uniform.item.id,
      warehouseId: contract.id, lotId: s.uniform.lot.id, actorId: s.operator.id, quantity: 1, deliveredAt: todayInBrazil(),
      receipt: { create: { actorId: s.employeeAccount.id } } } });
    await db.stockMovement.create({ data: { ...key, delta: -1, actorId: s.operator.id, deliveryId: delivery.id } });
    const movements = await db.stockMovement.count({ where: key });
    await login(page, admin);
    await page.goto(`/tsa/entregas?devolver=${delivery.id}`);
    const dialog = page.getByRole("dialog", { name: "Registrar devolução" });
    await dialog.getByLabel("Quantidade devolvida").fill("1");
    await dialog.getByLabel(/Apto/).check();
    await db.warehouse.update({ where: { companyId_id: { companyId, id: contract.id } }, data: { active: false } });
    await dialog.getByRole("button", { name: "Registrar devolução" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Não é possível registrar uma devolução porque o contrato de origem está encerrado.");
    await page.goto(`/tsa/entregas?devolver=${delivery.id}`);
    await expect(dialog).toContainText("Não é possível registrar uma devolução porque o contrato de origem está encerrado.");
    await expect(dialog.getByRole("button", { name: "Registrar devolução" })).toHaveCount(0);
    await page.goto(`/tsa/entregas?q=${encodeURIComponent(s.worker.registration)}`);
    await expect(page.getByRole("row").filter({ hasText: `TEMP-${s.tag}` })).toContainText("Devolução indisponível: contrato encerrado.");
    expect(await db.independentReturn.count({ where: { companyId, deliveryId: delivery.id } })).toBe(0);
    expect(await db.stockMovement.count({ where: key })).toBe(movements);
    expect((await db.stock.findUniqueOrThrow({ where: { companyId_warehouseId_lotId: key } })).quantity).toBe(0);
    await page.goto(`/tsa/estoque?acao=encerrar&contrato=${s.warehouse.id}`);
    await expect(page.getByRole("dialog", { name: "Encerrar contrato" })).toContainText("não será possível registrar devoluções");
    await page.goto(`/tsa/estoque?acao=reativar&contrato=${contract.id}`);
    await page.getByRole("dialog", { name: "Reativar contrato" }).getByRole("button", { name: "Reativar contrato" }).click();
    await expect(page.getByRole("status")).toHaveText("Contrato reativado.");
    await page.goto(`/tsa/entregas?devolver=${delivery.id}`);
    await dialog.getByLabel("Quantidade devolvida").fill("1");
    await dialog.getByLabel(/Apto/).check();
    await dialog.getByRole("button", { name: "Registrar devolução" }).click();
    await expect(page.getByRole("status")).toHaveText("Devolução registrada.");
    await page.goto(`/tsa/entregas?devolver=${delivery.id}`);
    await expect(dialog).toContainText("Não há unidades em uso nesta entrega.");
    expect(await db.independentReturn.count({ where: { companyId, deliveryId: delivery.id } })).toBe(1);
    expect((await db.stock.findUniqueOrThrow({ where: { companyId_warehouseId_lotId: key } })).quantity).toBe(1);
  } finally { await db.$disconnect(); }
});

test("R.O. registra a própria entrega e confirma o recebimento em outra operação", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const ro = await db.userScope.findUniqueOrThrow({ where: { companyId_userId: { companyId, userId: s.supervisor.id } } });
    const second = await db.warehouse.create({ data: { companyId, unitId: s.unit.id, name: `Segundo ${s.tag}`, contractNumber: `SEG-${s.tag}` } });
    await db.employeeContract.create({ data: { companyId, employeeId: ro.employeeId!, warehouseId: second.id, manages: true } });
    await db.stock.create({ data: { companyId, warehouseId: second.id, lotId: s.uniform.lot.id, quantity: 3 } });
    const stockKey = { companyId, warehouseId: s.warehouse.id, lotId: s.uniform.lot.id };
    const fill = async (contractId: string, quantity: string) => {
      await page.goto("/tsa/entregas?edit=novo");
      await page.getByLabel("Colaborador").selectOption(ro.employeeId!);
      await page.getByLabel("Número do contrato", { exact: true }).selectOption(contractId);
      await page.getByLabel("Item", { exact: true }).selectOption(s.uniform.item.id);
      await page.getByLabel("Quantidade").evaluate((input: HTMLInputElement) => input.removeAttribute("max"));
      await page.getByLabel("Quantidade").fill(quantity);
    };
    await login(page, s.supervisor);
    // Estoque insuficiente.
    await fill(s.warehouse.id, "9");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.locator("form").getByRole("alert")).toContainText("não tem saldo disponível suficiente");
    // Contrato fora da responsabilidade no momento do envio.
    await fill(second.id, "1");
    await db.employeeContract.update({ where: { companyId_employeeId_warehouseId: { companyId, employeeId: ro.employeeId!, warehouseId: second.id } }, data: { manages: false } });
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.locator("form").getByRole("alert")).toContainText("Selecione o estoque do seu contrato.");
    await db.employeeContract.update({ where: { companyId_employeeId_warehouseId: { companyId, employeeId: ro.employeeId!, warehouseId: second.id } }, data: { manages: true } });
    // Contrato encerrado no momento do envio.
    await fill(second.id, "1");
    await db.warehouse.update({ where: { companyId_id: { companyId, id: second.id } }, data: { active: false } });
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.locator("form").getByRole("alert")).toContainText("Selecione um contrato disponível");
    expect((await db.stock.findUniqueOrThrow({ where: { companyId_warehouseId_lotId: { ...stockKey, warehouseId: second.id } } })).quantity).toBe(3);
    // Registro válido.
    await fill(s.warehouse.id, "1");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page).toHaveURL(/registrada=1/);
    const delivery = await db.delivery.findFirstOrThrow({ where: { companyId, employeeId: ro.employeeId!, equipmentId: s.uniform.item.id },
      include: { receipt: true, movements: true } });
    expect(delivery).toMatchObject({ actorId: s.supervisor.id, receipt: null, trackedUsage: true });
    expect(delivery.movements.map(({ delta }) => delta)).toEqual([-1]);
    expect((await db.stock.findUniqueOrThrow({ where: { companyId_warehouseId_lotId: stockKey } })).quantity).toBe(3);
    const registered = await db.equipmentEvent.findFirstOrThrow({ where: { companyId, subjectId: delivery.id, kind: "DELIVERED" } });
    expect(JSON.parse(registered.note!)).toMatchObject({ selfRegistered: true, recipientId: ro.employeeId });
    await page.goto(`/tsa/entregas?q=${encodeURIComponent(s.uniform.item.name)}`);
    await expect(page.getByRole("row").filter({ hasText: s.uniform.item.name }).first()).toContainText("Registrada pelo próprio destinatário");
    // Ficha de papel para o próprio cadastro geraria confirmação automática.
    await page.goto("/tsa/entregas?edit=ficha");
    await page.getByLabel("Colaborador").selectOption(ro.employeeId!);
    await page.locator('select[name="equipment"]').selectOption(s.uniform.item.id);
    await page.getByRole("textbox", { name: /Número do contrato/ }).fill(s.warehouse.contractNumber!);
    await page.getByLabel("Data da entrega").fill(new Date().toISOString().slice(0, 10));
    await page.getByRole("button", { name: "Salvar e continuar" }).click();
    await expect(page.locator("form").getByRole("alert")).toContainText("deve ser feito por outro responsável");
    // Confirmação separada na área pessoal.
    await page.goto("/tsa/meus-epis");
    const pending = page.getByRole("region", { name: "Aguardando confirmação" });
    await pending.getByRole("button", { name: "Confirmo que recebi" }).click();
    await expect(page.getByRole("region", { name: "Itens em uso" })).toContainText(s.uniform.item.name);
    const confirmed = await db.deliveryReceipt.findUniqueOrThrow({ where: { companyId_deliveryId: { companyId, deliveryId: delivery.id } } });
    expect(confirmed.actorId).toBe(s.supervisor.id);
    expect(confirmed.confirmedAt.getTime()).toBeGreaterThan(delivery.createdAt.getTime());
    expect(await db.equipmentEvent.count({ where: { companyId, subjectId: delivery.id, kind: "RECEIPT_CONFIRMED", actorId: s.supervisor.id } })).toBe(1);
  } finally { await db.$disconnect(); }
});

test("estoque mínimo por contrato herda o mínimo geral e gera um alerta por contrato", async ({ page }) => {
  test.setTimeout(120_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const lynx = await seedScenario(db, "lynx");
    const lynxAdmin = await createAdmin(db, "lynx", lynx.tag);
    const [b, c] = await Promise.all(["B", "C"].map((label) =>
      db.warehouse.create({ data: { companyId, unitId: s.unit.id, name: `Contrato ${label} ${s.tag}`, contractNumber: `${label}-${s.tag}` } })));
    const blocked = await db.equipmentLot.create({ data: { companyId, equipmentId: s.uniform.item.id, code: `BLOQ-${s.tag}`, blocked: true } });
    await db.stock.createMany({ data: [
      { companyId, warehouseId: b.id, lotId: s.uniform.lot.id, quantity: 4 },
      { companyId, warehouseId: c.id, lotId: s.uniform.lot.id, quantity: 8 },
      { companyId, warehouseId: c.id, lotId: blocked.id, quantity: 50 },
    ] });
    await db.stock.update({ where: { companyId_warehouseId_lotId: { companyId, warehouseId: s.warehouse.id, lotId: s.uniform.lot.id } }, data: { quantity: 35 } });
    await db.stockMinimum.create({ data: { companyId, unitId: s.unit.id, equipmentId: s.uniform.item.id, quantity: 10 } });
    const stocks = await db.stock.findMany({ where: { companyId }, orderBy: [{ warehouseId: "asc" }, { lotId: "asc" }] });
    const movements = await db.stockMovement.count({ where: { companyId } });
    const minimumPath = (contractId: string) => `/tsa/estoque?acao=minimo&contrato=${contractId}&item=${s.uniform.item.id}`;

    await login(page, s.manager);
    const dialog = page.getByRole("dialog", { name: "Estoque mínimo do contrato" });
    const setMinimum = async (contractId: string, value: string | null) => {
      await page.goto(minimumPath(contractId));
      const inherit = dialog.getByLabel("Utilizar mínimo geral do item");
      if (value === null) await inherit.check(); else { await inherit.uncheck(); await dialog.getByLabel("Mínimo específico do contrato").fill(value); }
      await dialog.getByRole("button", { name: "Salvar mínimo" }).click();
      await expect(dialog.getByRole("status")).toHaveText("Alterações salvas.");
    };
    await setMinimum(s.warehouse.id, "20");
    await setMinimum(b.id, "10");
    await page.goto(minimumPath(c.id));
    await expect(dialog).toContainText("8 un.");
    await expect(dialog).toContainText("10 un. · mínimo geral do item na unidade");
    await expect(dialog).toContainText("Estoque baixo");

    await page.goto("/tsa/alertas?tipo=estoque");
    const alerts = page.getByRole("region", { name: "Alertas identificados" }).getByRole("row").filter({ hasText: s.uniform.item.name });
    await expect(alerts).toHaveCount(2);
    await expect(alerts.filter({ hasText: `B-${s.tag}` })).toContainText("4 / 10 un.");
    await expect(alerts.filter({ hasText: `C-${s.tag}` })).toContainText("8 / 10 un.");
    await expect(alerts.filter({ hasText: s.warehouse.contractNumber! })).toHaveCount(0);

    // Zero desativa o alerta de saldo baixo; remover o específico volta a herdar o geral.
    await setMinimum(b.id, "0");
    await page.goto("/tsa/alertas?tipo=estoque");
    await expect(alerts.filter({ hasText: `B-${s.tag}` })).toHaveCount(0);
    await setMinimum(b.id, null);
    expect(await db.contractStockMinimum.findUnique({ where: { companyId_warehouseId_equipmentId_size: { companyId, warehouseId: b.id, equipmentId: s.uniform.item.id, size: "" } } })).toBeNull();
    await page.goto("/tsa/alertas?tipo=estoque");
    await expect(alerts.filter({ hasText: `B-${s.tag}` })).toContainText("4 / 10 un.");

    // Valores inválidos são rejeitados no servidor.
    await page.goto(minimumPath(b.id));
    await dialog.getByLabel("Utilizar mínimo geral do item").uncheck();
    const input = dialog.getByLabel("Mínimo específico do contrato");
    await input.evaluate((element: HTMLInputElement) => { element.form!.noValidate = true; });
    for (const value of ["-1", "2.5", "abc"]) {
      await input.evaluate((element: HTMLInputElement, raw) => { element.type = "text"; element.value = raw; }, value);
      await dialog.getByRole("button", { name: "Salvar mínimo" }).click();
      await expect(dialog.getByRole("alert")).toContainText("Informe um número inteiro de 0 a 1.000.000");
    }

    expect(await db.stock.findMany({ where: { companyId }, orderBy: [{ warehouseId: "asc" }, { lotId: "asc" }] })).toEqual(stocks);
    expect(await db.stockMovement.count({ where: { companyId } })).toBe(movements);
    const events = await db.equipmentEvent.findMany({ where: { companyId, kind: "STOCK_MINIMUM_CHANGED", subjectId: b.id }, orderBy: { occurredAt: "asc" } });
    expect(events.map((event) => JSON.parse(event.note!)).map(({ before, after }) => [before, after])).toEqual([[null, 10], [10, 0], [0, null]]);
    expect(events.every((event) => event.actorId === s.manager.id)).toBe(true);
    await logout(page);

    // Operador e R.O. consultam; outra empresa não acessa.
    await login(page, s.operator);
    await page.goto(minimumPath(b.id));
    await expect(dialog).toContainText("Consulta somente.");
    await logout(page);
    // O mínimo é definido pelo gestor: o R.O. só consulta, inclusive no próprio contrato.
    await login(page, s.supervisor);
    expect((await page.request.get(minimumPath(b.id))).status()).toBe(404);
    await page.goto(minimumPath(s.warehouse.id));
    await expect(dialog).toContainText("Consulta somente. O mínimo é definido pelo gestor.");
    await expect(dialog.getByRole("button", { name: "Salvar mínimo" })).toHaveCount(0);
    await logout(page);
    await login(page, lynxAdmin, "lynx");
    expect((await page.request.get(minimumPath(s.warehouse.id))).status()).toBe(404);
    expect((await db.contractStockMinimum.findUniqueOrThrow({ where: { companyId_warehouseId_equipmentId_size: {
      companyId, warehouseId: s.warehouse.id, equipmentId: s.uniform.item.id, size: "" } } })).quantity).toBe(20);
  } finally { await db.$disconnect(); }
});
