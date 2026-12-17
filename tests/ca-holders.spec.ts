import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { seedScenario, testDb } from "./fixtures";
import { plusDays, todayInBrazil } from "../lib/equipment";

const companyId = "tsa";

async function login(page: Page, account: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(account.email);
  await page.getByLabel("Senha", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/tsa$/, { timeout: 15_000 });
}

test("alerta de CA vencido mostra quem está com o item, a lotação e quem recebeu depois do vencimento", async ({ page }) => {
  test.setTimeout(120_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const today = todayInBrazil();
    const item = await db.equipment.create({ data: { companyId, name: `LUVA CA VENCIDO ${s.tag}`, category: "EPI", makerModel: "Modelo",
      notes: "", certificate: `9${s.tag.replace(/\D/g, "").slice(0, 5) || "1234"}`, caExpiresAt: plusDays(today, -5) } });
    const lot = await db.equipmentLot.create({ data: { companyId, equipmentId: item.id, code: `${s.tag}-ca` } });
    await db.stock.create({ data: { companyId, warehouseId: s.warehouse.id, lotId: lot.id, quantity: 3 } });
    const deliver = (quantity: number, days: number) => db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id,
      equipmentId: item.id, warehouseId: s.warehouse.id, lotId: lot.id, actorId: s.operator.id, quantity, deliveredAt: plusDays(today, days) } });
    await deliver(2, -20); // antes do vencimento do CA
    await deliver(1, -2); // depois do vencimento do CA

    await login(page, s.operator);
    await page.goto("/tsa/alertas?tipo=ca");
    const row = page.getByRole("region", { name: "Lista de alertas" }).getByRole("row").filter({ hasText: item.name });
    await expect(row).toContainText("Em uso por 1 colaborador");
    await expect(row).toContainText(s.unit.name);
    await row.getByRole("link", { name: "Ver quem tem (1)" }).click();
    await expect(page).toHaveURL(new RegExp(`item=${item.id}`));
    const panel = page.getByRole("region", { name: `Quem está com ${item.name}` });
    await expect(panel).toContainText("1 colaborador com o item em uso");
    const holders = panel.getByRole("region", { name: `Colaboradores com ${item.name}` }).getByRole("row").filter({ hasText: s.worker.registration });
    await expect(holders).toHaveCount(1);
    await expect(holders).toContainText("3 un.");
    await expect(holders).toContainText("2 entregas");
    await expect(holders).toContainText("1 de 2 entregas com o CA vencido");
    await expect(panel.getByRole("heading", { name: "O que fazer" })).toBeVisible();
    await panel.getByRole("link", { name: "Fechar" }).click();
    await expect(page.getByRole("region", { name: `Quem está com ${item.name}` })).toHaveCount(0);
  } finally { await db.$disconnect(); }
});
