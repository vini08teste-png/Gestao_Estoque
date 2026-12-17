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

test("retirar de uso e trocar escolhem a quantidade: 2 de 5 un. saem de uso, o resto continua", async ({ page }) => {
  test.setTimeout(120_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const delivery = await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, equipmentId: s.uniform.item.id,
      warehouseId: s.warehouse.id, lotId: s.uniform.lot.id, actorId: s.operator.id, quantity: 5, deliveredAt: plusDays(todayInBrazil(), -3),
      receipt: { create: { actorId: s.employeeAccount.id } } } });
    // Movimento da entrega: identifica o lote de origem (devolução apta volta para ele).
    await db.stockMovement.create({ data: { companyId, warehouseId: s.warehouse.id, lotId: s.uniform.lot.id, delta: -5, actorId: s.operator.id, deliveryId: delivery.id } });
    await login(page, s.employeeAccount);
    await page.goto("/tsa/meus-epis");
    const card = page.locator(`[id="entrega-${delivery.id}"]`);
    await expect(card.locator("dd").first()).toHaveText("5");
    await card.getByRole("button", { name: "Retirar de uso", exact: true }).click();
    const dialog = card.getByRole("dialog", { name: "Retirar de uso" });
    // Troca: a quantidade não vem preenchida com o total.
    await dialog.locator("select[name=retirementReason]").selectOption("TROCA");
    await expect(dialog.getByLabel("Quantidade")).toHaveValue("");
    await dialog.locator("select[name=retirementReason]").selectOption("DAMAGED");
    const quantity = dialog.getByLabel("Quantidade a retirar");
    await expect(quantity).toHaveValue("");
    await expect(quantity).toHaveAttribute("max", "5");
    await dialog.getByLabel("Justificativa da retirada").fill("Duas peças rasgaram");
    // O servidor recusa mais do que está em uso.
    await quantity.evaluate((input: HTMLInputElement) => { input.removeAttribute("max"); input.value = "6"; });
    await dialog.getByRole("button", { name: "Confirmar retirada" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Informe quantas unidades retirar: de 1 a 5.");
    await quantity.fill("2");
    await dialog.getByRole("button", { name: "Confirmar retirada" }).click();
    await expect(page.getByRole("status")).toContainText("Item retirado de uso");
    await expect(card.locator("dd").first()).toHaveText(/^3/);
    await expect(card.locator(".dd-note")).toHaveText("2 retiradas de uso");
    const retired = page.locator(`[id="retirado-${delivery.id}"]`);
    await expect(retired.getByRole("listitem")).toContainText("2 un. · Dano ou desgaste");
    const saved = await db.delivery.findUniqueOrThrow({ where: { companyId_id: { companyId, id: delivery.id } }, include: { retirements: true } });
    expect(saved.retiredQuantity).toBe(2);
    expect(saved.retirements.map(({ quantity }) => quantity)).toEqual([2]);
    // Troca pelo card de retirados: vem a quantidade retirada.
    await retired.getByRole("button", { name: "Solicitar troca", exact: true }).click();
    await expect(retired.getByLabel("Quantidade")).toHaveValue("2");

    // Devolução pela gestão: apto só cobre as 3 un. em uso; as retiradas saem primeiro no descarte.
    await page.context().clearCookies();
    await login(page, s.operator);
    await page.goto(`/tsa/entregas?devolver=${delivery.id}`);
    const back = page.getByRole("dialog", { name: "Registrar devolução" });
    await expect(back).toContainText("Retiradas de uso");
    await back.getByLabel("Quantidade devolvida").fill("4");
    await back.getByLabel(/Apto/).check();
    await back.getByRole("button", { name: "Registrar devolução" }).click();
    await expect(back.getByRole("alert")).toContainText("Só 3 un. seguem em uso");
    await page.goto(`/tsa/entregas?devolver=${delivery.id}`);
    await back.getByLabel("Quantidade devolvida").fill("2");
    await back.getByLabel(/Indisponível/).check();
    await back.getByRole("button", { name: "Registrar devolução" }).click();
    await expect(page.getByRole("status")).toContainText("Devolução registrada");
    const after = await db.delivery.findUniqueOrThrow({ where: { companyId_id: { companyId, id: delivery.id } } });
    expect(after).toMatchObject({ returnedQuantity: 2, retiredQuantity: 0 });
  } finally { await db.$disconnect(); }
});
