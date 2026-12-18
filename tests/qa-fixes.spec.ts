import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createAdmin, seedScenario, testDb } from "./fixtures";
import { plusDays, todayInBrazil } from "../lib/equipment";

// Regressões dos achados do teste exploratório de QA (dez/2026).
const companyId = "tsa";

async function login(page: Page, account: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(account.email);
  await page.getByLabel("Senha", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/tsa$/, { timeout: 15_000 });
}

test("entrega aceita com o termo não pode ser editada nem apagada", async ({ page }) => {
  const db = testDb();
  const version = 900_000 + Math.floor(Math.random() * 90_000);
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    const delivery = await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, equipmentId: s.uniform.item.id,
      warehouseId: s.warehouse.id, lotId: s.uniform.lot.id, actorId: s.operator.id, quantity: 1, deliveredAt: todayInBrazil() } });
    // Termo já retirado: não muda o fluxo dos outros testes, mas o aceite continua válido.
    await db.receiptTerm.create({ data: { companyId, version, content: "Termo de teste para a regressão da entrega aceita com o termo eletrônico.", actorId: admin.id, retiredAt: new Date() } });
    const acceptance = await db.receiptAcceptance.create({ data: { companyId, id: randomUUID(), code: `T-${s.tag}`, termVersion: version,
      actorId: s.employeeAccount.id, confirmedAt: new Date(), signedContent: "conteúdo", signatureHash: "hash", seal: "selo" } });
    await db.deliveryReceipt.create({ data: { companyId, deliveryId: delivery.id, actorId: s.employeeAccount.id, acceptanceId: acceptance.id } });

    await login(page, admin);
    expect((await page.goto(`/tsa/entregas?edit=${delivery.id}`))?.status()).toBe(404);
    expect((await page.goto(`/tsa/entregas?apagar=${delivery.id}`))?.status()).toBe(404);
    await page.goto(`/tsa/entregas?q=${encodeURIComponent(s.worker.registration)}`);
    await expect(page.getByRole("row").filter({ hasText: s.uniform.item.name }).first()).toContainText("Assinado");
  } finally {
    await db.$disconnect();
  }
});

test("gestor por contrato não abre o encerramento de um contrato fora do seu escopo", async ({ page }) => {
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const outsideWarehouseId = s.hidden.stockValue.split("|")[0];
    const password = `Teste-gestor-${randomUUID()}`;
    const { hashPassword } = await import("../lib/password");
    const account = await db.user.create({ data: { email: `gestor-contrato-${randomUUID()}@example.test`, passwordHash: await hashPassword(password),
      scopes: { create: { companyId, name: `Gestor por contrato ${s.tag}`, role: "MANAGER", allUnits: false,
        contracts: { create: { warehouseId: s.warehouse.id } } } } } });

    await login(page, { email: account.email, password });
    expect((await page.goto(`/tsa/estoque?acao=encerrar&contrato=${outsideWarehouseId}`))?.status()).toBe(404);
    await page.goto(`/tsa/estoque?acao=encerrar&contrato=${s.warehouse.id}`);
    await expect(page.getByRole("dialog")).toContainText(s.warehouse.contractNumber!);
  } finally {
    await db.$disconnect();
  }
});

test("\"Não confirmar\" aparece como recebimento não confirmado no relatório, não como aguardando", async ({ page }) => {
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    const delivery = await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, equipmentId: s.uniform.item.id,
      warehouseId: s.warehouse.id, lotId: s.uniform.lot.id, actorId: s.operator.id, quantity: 1, retiredQuantity: 1, deliveredAt: todayInBrazil() } });
    await db.deliveryRetirement.create({ data: { companyId, id: randomUUID(), deliveryId: delivery.id, actorId: s.employeeAccount.id,
      reason: "NOT_RECEIVED", quantity: 1, note: "Não chegou" } });

    await login(page, admin);
    await page.goto(`/tsa/relatorios?contrato=${s.warehouse.id}`);
    const row = page.getByRole("row").filter({ hasText: s.worker.name }).filter({ hasText: s.uniform.item.name });
    await expect(row).toContainText("Recebimento não confirmado");
    await expect(page.locator(".report-totals")).toContainText("0 aguardando confirmação");
  } finally {
    await db.$disconnect();
  }
});

test("quem recebeu no dia seguinte ao vencimento do CA aparece como recebido com o CA vencido", async ({ page }) => {
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const today = todayInBrazil();
    const item = await db.equipment.create({ data: { companyId, name: `MÁSCARA DIA SEGUINTE ${s.tag}`, category: "EPI", makerModel: "Modelo",
      notes: "", certificate: `8${s.tag.replace(/\D/g, "").slice(0, 5) || "1234"}`, caExpiresAt: plusDays(today, -5) } });
    const lot = await db.equipmentLot.create({ data: { companyId, equipmentId: item.id, code: `${s.tag}-dia` } });
    await db.stock.create({ data: { companyId, warehouseId: s.warehouse.id, lotId: lot.id, quantity: 2 } });
    await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, equipmentId: item.id,
      warehouseId: s.warehouse.id, lotId: lot.id, actorId: s.operator.id, quantity: 1, deliveredAt: plusDays(today, -4) } });

    await login(page, s.operator);
    await page.goto(`/tsa/alertas?tipo=ca&item=${item.id}#quem-tem`);
    const holders = page.getByRole("region", { name: `Colaboradores com ${item.name}` }).getByRole("row").filter({ hasText: s.worker.registration });
    await expect(holders).toContainText("Recebeu com o CA vencido");
  } finally {
    await db.$disconnect();
  }
});
