import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { seedScenario, testDb } from "./fixtures";
import { todayInBrazil } from "../lib/equipment";

test("ajuste, transferência aprovada e encerramento preservam saldos e auditoria", async ({ page }) => {
  test.setTimeout(60_000);
  const db = testDb();
  try {
    const scenario = await seedScenario(db);
    const companyId = "tsa";
    const target = await db.warehouse.create({ data: {
      companyId, unitId: scenario.unit.id, name: `Destino ${scenario.tag}`, contractNumber: `TRANSF-${scenario.tag}`,
    } });
    const foreign = await db.unit.create({ data: { companyId: "lynx", name: `Externo ${scenario.tag}` } });
    const external = await db.warehouse.create({ data: { companyId: "lynx", unitId: foreign.id, name: `Externo ${scenario.tag}` } });
    const key = (warehouseId: string) => ({ companyId_warehouseId_lotId: { companyId, warehouseId, lotId: scenario.uniform.lot.id } });
    const balance = async (warehouseId: string) => (await db.stock.findUnique({ where: key(warehouseId) }))?.quantity ?? 0;
    await db.stock.update({ where: key(scenario.warehouse.id), data: { quantity: 20 } });
    await db.stock.create({ data: { ...key(target.id).companyId_warehouseId_lotId, quantity: 5 } });
    const login = async (account: { email: string; password: string }) => {
      await page.goto("/login");
      await page.getByLabel("E-mail").fill(account.email);
      await page.getByLabel("Senha", { exact: true }).fill(account.password);
      await page.getByRole("button", { name: "Entrar", exact: true }).click();
      await expect(page).toHaveURL(/\/tsa$/, { timeout: 15_000 });
    };
    const logout = () => page.locator(".sidebar").getByRole("button", { name: "Sair" }).click();
    await login(scenario.operator);
    await page.goto(`/tsa/estoque?acao=ajustar&contrato=${scenario.warehouse.id}&lote=${scenario.uniform.lot.id}`);
    await page.getByLabel("Quantidade correta").fill("18");
    // Sem motivo, o ajuste não é salvo (campo obrigatório).
    await page.getByRole("button", { name: "Salvar quantidade" }).click();
    expect(await page.getByLabel("Motivo do ajuste").evaluate((field: HTMLTextAreaElement) => field.validity.valueMissing)).toBe(true);
    expect(await balance(scenario.warehouse.id)).toBe(20);
    await page.getByLabel("Motivo do ajuste").fill("Contagem física do inventário");
    await page.getByRole("button", { name: "Salvar quantidade" }).click();
    await expect(page.getByRole("status")).toHaveText("Quantidade ajustada.");
    expect(await balance(scenario.warehouse.id)).toBe(18);
    const adjustment = await db.equipmentEvent.findFirstOrThrow({ where: { companyId, kind: "STOCK_ADJUSTED", actorId: scenario.operator.id } });
    expect(JSON.parse(adjustment.note!)).toMatchObject({ before: 20, after: 18, delta: -2, lotId: scenario.uniform.lot.id,
      reason: "Contagem física do inventário" });
    await page.goto(`/tsa/estoque?acao=ajustar&contrato=${scenario.warehouse.id}&lote=${scenario.uniform.lot.id}`);
    await db.stock.update({ where: key(scenario.warehouse.id), data: { quantity: 20 } });
    await page.getByLabel("Quantidade correta").fill("17");
    await page.getByLabel("Motivo do ajuste").fill("Recontagem do lote");
    await page.getByRole("button", { name: "Salvar quantidade" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "O saldo mudou" })).toBeVisible();
    expect(await balance(scenario.warehouse.id)).toBe(20);
    await logout();

    await login(scenario.supervisor);
    await page.goto("/tsa/estoque?acao=transferencias");
    const replacement = page.getByRole("combobox", { name: "Contrato de destino", exact: true });
    expect(await replacement.locator(`option[value="${external.id}"]`).count()).toBe(0);
    await page.getByRole("combobox", { name: "Contrato de origem", exact: true }).selectOption(scenario.warehouse.id);
    await page.getByRole("combobox", { name: "Item", exact: true }).selectOption(scenario.uniform.item.id);
    await page.getByLabel("Quantidade").fill("8");
    await replacement.evaluate((select, id) => select.append(new Option("Contrato de outra empresa", id)), external.id);
    await replacement.selectOption(external.id);
    await page.getByRole("button", { name: "Registrar transferência" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "não estão disponíveis" })).toBeVisible();
    await replacement.selectOption(target.id);
    await page.getByRole("button", { name: "Registrar transferência" }).click();
    await expect(page.getByText("Aguardando autorização", { exact: true })).toBeVisible();
    expect(await balance(scenario.warehouse.id)).toBe(20);
    await logout();
    await login(scenario.manager);
    await page.goto("/tsa/estoque?acao=transferencias");
    const card = page.getByRole("article").filter({ hasText: scenario.uniform.item.name });
    await card.getByText("Ações", { exact: true }).click();
    await card.getByRole("button", { name: "Autorizar e transferir" }).click();
    await expect(card.getByText("Concluída", { exact: true })).toBeVisible();
    expect(await balance(scenario.warehouse.id)).toBe(12);
    expect(await balance(target.id)).toBe(13);
    const transfer = await db.stockTransfer.findFirstOrThrow({ where: { companyId, destinationId: target.id }, include: { movements: true } });
    expect(transfer).toMatchObject({ requesterId: scenario.supervisor.id, approverId: scenario.manager.id, executorId: scenario.manager.id });
    expect(transfer.movements.map(({ delta }) => delta).sort((a, b) => a - b)).toEqual([-8, 8]);
    const closure = `/tsa/estoque?acao=encerrar&contrato=${target.id}`;
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto(closure);
    const dialog = page.getByRole("dialog", { name: "Encerrar contrato" });
    await expect(dialog.getByText("Resolva as pendências antes de encerrar o contrato.")).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(360);
    expect(box!.y + box!.height).toBeLessThanOrEqual(640);
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/tsa\/estoque$/);
    await page.goto(`/tsa/estoque?acao=zerar&contrato=${target.id}&lote=${scenario.uniform.lot.id}`);
    await page.getByLabel("Motivo da exclusão do saldo").fill("Material descartado por avaria");
    await page.getByRole("button", { name: "Confirmar exclusão do saldo" }).click();
    await expect(page.getByRole("status")).toHaveText("Quantidade ajustada.");
    await page.goto(closure);
    await page.getByRole("button", { name: "Confirmar encerramento" }).click();
    await expect(page.getByRole("status")).toHaveText("Contrato encerrado.");
    await expect(page.getByRole("row").filter({ hasText: target.contractNumber! })).toContainText("Encerrado");
    expect((await page.request.get(`/tsa/estoque?acao=ajustar&contrato=${target.id}&lote=${scenario.uniform.lot.id}`)).status()).toBe(404);
  } finally {
    await db.$disconnect();
  }
});

test("uso soma entregas complementares e a troca sem devolução não inventa retorno", async ({ page }) => {
  test.setTimeout(60_000);
  const db = testDb();
  try {
    const scenario = await seedScenario(db);
    const companyId = "tsa";
    const row = { companyId, employeeId: scenario.worker.id, equipmentId: scenario.uniform.item.id,
      warehouseId: scenario.warehouse.id, lotId: scenario.uniform.lot.id, deliveredAt: todayInBrazil(), actorId: scenario.operator.id };
    await db.expectedItem.create({ data: { companyId, unitId: scenario.unit.id, equipmentId: row.equipmentId, quantity: 3 } });
    const [original] = await Promise.all([2, 1].map((quantity) => db.delivery.create({ data: {
      ...row, id: randomUUID(), quantity, receipt: { create: { actorId: scenario.employeeAccount.id } },
    } })));
    const request = await db.equipmentRequest.create({ data: { companyId, id: randomUUID(), employeeId: row.employeeId,
      unitId: scenario.unit.id, contractId: scenario.warehouse.id, equipmentId: row.equipmentId, replacementForId: original.id,
      quantity: 1, reason: `Troca por perda ${scenario.tag}`, status: "WAITING_DELIVERY" } });
    const login = async ({ email, password }: { email: string; password: string }) => {
      await page.goto("/login");
      await page.getByLabel("E-mail").fill(email);
      await page.getByLabel("Senha", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Entrar", exact: true }).click();
      await expect(page).toHaveURL(/\/tsa$/, { timeout: 15_000 });
    };
    const logout = () => page.locator(".sidebar").getByRole("button", { name: "Sair" }).click();
    const inUse = page.getByRole("region", { name: "Itens em uso" });
    // Soma a "Quantidade" dos cards em uso (o texto de total saiu da tela).
    const unitsInUse = async () => (await inUse.locator("article dl > div:first-child dd").allInnerTexts()).reduce((sum, value) => sum + Number(value), 0);
    await login(scenario.employeeAccount);
    await page.goto("/tsa/meus-epis");
    await expect.poll(unitsInUse).toBe(3);
    await logout();
    await login(scenario.operator);
    await page.goto(`/tsa/entregas?solicitacao=${request.id}`);
    await page.getByLabel("Item antigo indisponível para devolução").check();
    await page.getByLabel("Justificativa da troca sem devolução").fill("Item perdido no deslocamento.");
    await page.getByRole("button", { name: "Confirmar entrega" }).click();
    await expect(page.getByRole("status")).toContainText("Entrega registrada");
    const recorded = await db.equipmentRequest.findUniqueOrThrow({
      where: { companyId_id: { companyId, id: request.id } }, include: { itemReturn: true, replacementFor: true },
    });
    expect(recorded).toMatchObject({ itemReturn: null, returnException: "Item perdido no deslocamento.",
      replacementFor: { returnedQuantity: 0, replacedWithoutReturn: 1 } });
    await logout();
    await login(scenario.manager);
    await page.goto("/tsa/colaboradores");
    const member = page.locator(".team-member").filter({ hasText: scenario.worker.name });
    await member.locator(":scope > summary").click();
    await member.getByRole("tab", { name: "Itens esperados" }).click();
    const expected = member.getByRole("row").filter({ hasText: scenario.uniform.item.name });
    await expect(expected.getByRole("cell").last().getByText("A confirmar", { exact: true })).toBeVisible();
    await logout();
    await login(scenario.employeeAccount);
    await page.goto("/tsa/meus-epis");
    await expect.poll(unitsInUse).toBe(2);
    const pending = page.getByRole("region", { name: "Aguardando confirmação" });
    await pending.getByRole("button", { name: "Confirmo que recebi" }).click();
    await expect.poll(unitsInUse).toBe(3);
  } finally { await db.$disconnect(); }
});

test("R.O. aprova a própria solicitação no contrato que administra", async ({ page }) => {
  const db = testDb();
  try {
    const scenario = await seedScenario(db);
    const companyId = "tsa";
    await db.company.update({ where: { id: companyId }, data: { requestApprovalEnabled: true } });
    const ro = await db.userScope.findUniqueOrThrow({ where: { companyId_userId: { companyId, userId: scenario.supervisor.id } } });
    const request = await db.equipmentRequest.create({ data: { companyId, id: randomUUID(), employeeId: ro.employeeId!,
      contractId: scenario.warehouse.id, unitId: scenario.unit.id, equipmentId: scenario.uniform.item.id,
      status: "PENDING_APPROVAL", quantity: 1, reason: `Pedido próprio ${scenario.tag}` } });
    await page.goto("/login");
    await page.getByLabel("E-mail").fill(scenario.supervisor.email);
    await page.getByLabel("Senha", { exact: true }).fill(scenario.supervisor.password);
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page).toHaveURL(/\/tsa$/, { timeout: 15_000 });
    await page.goto("/tsa/solicitacoes?status=PENDING_APPROVAL");
    const card = page.getByRole("article").filter({ hasText: scenario.uniform.item.name });
    await card.getByText("Ver detalhes").click();
    await card.getByRole("button", { name: "Aprovar", exact: true }).click();
    await expect(card).toHaveCount(0);
    expect(await db.equipmentEvent.findFirst({ where: { companyId, subjectId: request.id, actorId: scenario.supervisor.id, kind: "WAITING_DELIVERY" } })).toBeTruthy();
  } finally { await db.$disconnect(); }
});
