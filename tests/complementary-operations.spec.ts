import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { todayInBrazil } from "../lib/equipment";
import { seedScenario, testDb } from "./fixtures";

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/tsa$/, { timeout: 15_000 });
}

test("conferência de entrega anterior diferencia falta, preserva prova e rejeita tela desatualizada", async ({ page, browser, baseURL }) => {
  test.setTimeout(90_000);
  const db = testDb();
  const other = await browser.newContext({ baseURL });
  try {
    const companyId = "tsa";
    const s = await seedScenario(db);
    const key = { companyId, id: randomUUID() };
    const attachment = await db.deliveryProof.findFirstOrThrow({ where: { companyId, deliveryId: s.hiddenDelivery.id } });
    await db.delivery.create({ data: { ...key, employeeId: s.worker.id, equipmentId: s.uniform.item.id, warehouseId: s.warehouse.id,
      lotId: s.uniform.lot.id, actorId: s.operator.id, quantity: 3, trackedUsage: false, deliveredAt: todayInBrazil(),
      receipt: { create: { actorId: s.employeeAccount.id } },
      proof: { create: { name: attachment.name, mime: attachment.mime, content: attachment.content, sha256: attachment.sha256 } },
    } });
    await db.expectedItem.create({ data: { companyId, unitId: s.unit.id, equipmentId: s.uniform.item.id, quantity: 3 } });
    const original = await db.delivery.findUniqueOrThrow({ where: { companyId_id: key }, include: { receipt: true, proof: true } });
    const stockKey = { companyId, warehouseId: s.warehouse.id, lotId: s.uniform.lot.id };
    const stock = await db.stock.findUniqueOrThrow({ where: { companyId_warehouseId_lotId: stockKey } });
    const movements = await db.stockMovement.count({ where: stockKey });
    await login(page, s.manager.email, s.manager.password);
    await page.goto("/tsa/colaboradores?pendencia=faltantes");
    await expect(page.getByText(s.worker.name, { exact: true })).toHaveCount(0);
    const history = `/tsa/entregas?q=${encodeURIComponent(s.worker.registration)}`;
    const second = await other.newPage();
    await login(second, s.supervisor.email, s.supervisor.password);
    await Promise.all([page.goto(history), second.goto(history)]);
    const row = page.getByRole("row").filter({ hasText: s.uniform.item.name });
    const stale = second.getByRole("row").filter({ hasText: s.uniform.item.name });
    await row.getByText("Conferir entrega", { exact: true }).click();
    await stale.getByText("Conferir entrega", { exact: true }).click();
    await row.getByLabel("Quantidade localizada").fill("3");
    await stale.getByLabel("Quantidade localizada").fill("1");
    await row.getByRole("button", { name: "Salvar conferência" }).click();
    await expect(row).toContainText("3 em uso");
    await stale.getByRole("button", { name: "Salvar conferência" }).click();
    await expect(stale.getByRole("alert")).toContainText("O registro mudou");
    await page.goto(history);
    await row.getByText("Corrigir conferência", { exact: true }).click();
    await row.getByLabel("Quantidade localizada").fill("2");
    await row.getByRole("checkbox", { name: "Há itens físicos sem registro" }).check();
    await row.getByRole("button", { name: "Salvar conferência" }).click();
    await expect(row).toContainText("2 em uso · 1 não localizada");
    const updated = await db.delivery.findUniqueOrThrow({ where: { companyId_id: key }, include: { receipt: true, proof: true } });
    expect(updated).toEqual({ ...original, conferenceRevision: 2, conferenceMissing: 1, conferenceUnregistered: true });
    expect(await db.stock.findUniqueOrThrow({ where: { companyId_warehouseId_lotId: stockKey } })).toEqual(stock);
    expect(await db.stockMovement.count({ where: stockKey })).toBe(movements);
    expect(await db.equipmentEvent.count({ where: { companyId, subjectId: key.id, kind: { in: ["EQUIPMENT_CHECKED", "EQUIPMENT_CHECK_CORRECTED"] } } })).toBe(2);
    await page.goto("/tsa/colaboradores?pendencia=faltantes");
    await expect(page.getByText(s.worker.name, { exact: true })).toBeVisible();
  } finally { await other.close(); await db.$disconnect(); }
});

test("encerramento administrativo libera contrato e preserva recebimento sem assinatura", async ({ page }) => {
  test.setTimeout(65_000);
  const db = testDb();
  try {
    const companyId = "tsa";
    const s = await seedScenario(db);
    const contract = await db.warehouse.create({ data: { companyId, unitId: s.unit.id, name: `Contrato desmobilizado ${s.tag}` } });
    const person = await db.employee.create({ data: { companyId, unitId: s.unit.id, contractId: contract.id,
      name: `Pessoa desligada ${s.tag}`, jobTitle: "Operação", registration: `DES-${s.tag}`, active: false } });
    await db.stock.create({ data: { companyId, warehouseId: contract.id, lotId: s.uniform.lot.id, quantity: 0 } });
    const key = { companyId, id: randomUUID() };
    await db.delivery.create({ data: { ...key, employeeId: person.id, equipmentId: s.uniform.item.id, warehouseId: contract.id,
      lotId: s.uniform.lot.id, actorId: s.operator.id, quantity: 1, deliveredAt: todayInBrazil() } });
    await login(page, s.manager.email, s.manager.password);
    const closing = `/tsa/estoque?acao=encerrar&contrato=${contract.id}`;
    await page.goto(closing);
    await page.getByRole("link", { name: "Consultar recebimentos do contrato" }).click();
    const row = page.getByRole("row").filter({ hasText: person.name });
    await row.getByText("Encerrar recebimento", { exact: true }).click();
    await row.getByRole("combobox", { name: "Motivo" }).selectOption("desligamento");
    await row.getByRole("button", { name: "Encerrar administrativamente" }).click();
    await expect(row).toHaveCount(0);
    const recorded = await db.delivery.findUniqueOrThrow({ where: { companyId_id: key }, include: { receipt: true, movements: true, returns: true } });
    expect(recorded).toMatchObject({ receiptClosureReason: "desligamento", receipt: null, movements: [], returns: [], actorId: s.operator.id });
    await page.goto(closing);
    await page.getByRole("button", { name: "Confirmar encerramento" }).click();
    await expect(page.getByText("Contrato encerrado.", { exact: true })).toBeVisible();
    expect(await db.warehouse.findUnique({ where: { companyId_id: { companyId, id: contract.id } } })).toMatchObject({ active: false });
  } finally { await db.$disconnect(); }
});
