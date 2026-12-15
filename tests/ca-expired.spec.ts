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

test("CA vencido: o colaborador não pede (tela e servidor) e a entrega só avisa", async ({ page }) => {
  test.setTimeout(120_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const item = s.scarce.item;
    await db.equipment.update({ where: { companyId_id: { companyId, id: item.id } },
      data: { category: "EPI", certificate: "40404", caExpiresAt: plusDays(todayInBrazil(), -1) } });
    await login(page, s.employeeAccount);

    // Catálogo: cartão com "CA vencido" e sem o botão Solicitar.
    await page.goto(`/tsa/catalogo?q=${encodeURIComponent(item.name)}`);
    const card = page.getByRole("article", { name: item.name });
    await expect(card).toContainText("CA vencido");
    await expect(card).toContainText("Não pode ser pedido");
    await expect(card.getByRole("link", { name: `Solicitar ${item.name}` })).toHaveCount(0);

    // Pedido: o item aparece, mas não dá para escolher; mesmo pelo link direto ele não vem marcado.
    await page.goto(`/tsa/minhas-solicitacoes?edit=novo&item=${item.id}`);
    const radio = page.locator(`input[name=equipment][value="${item.id}"]`);
    await expect(radio).toBeDisabled();
    await expect(radio).not.toBeChecked();
    await expect(page.locator(".request-item-option", { hasText: item.name })).toContainText("Não pode ser pedido");

    // Servidor: mesmo forçando o envio (campo liberado à mão), o pedido é recusado.
    await radio.evaluate((input: HTMLInputElement) => { input.disabled = false; input.checked = true; });
    await page.getByLabel("Quantidade").fill("1");
    await page.getByLabel("Motivo").fill("Tentativa com CA vencido");
    await page.getByRole("button", { name: "Enviar solicitação" }).click();
    await expect(page.locator("form").getByRole("alert")).toContainText("CA vencido e não pode ser pedido");
    expect(await db.equipmentRequest.count({ where: { companyId, equipmentId: item.id, reason: "Tentativa com CA vencido" } })).toBe(0);

    // Entrega: permitida, com aviso de CA vencido.
    await page.locator(".sidebar").getByRole("button", { name: "Sair" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await login(page, s.operator);
    await page.goto("/tsa/entregas?edit=novo");
    await page.getByLabel("Colaborador").selectOption(s.worker.id);
    await page.getByLabel("Número do contrato", { exact: true }).selectOption(s.warehouse.id);
    await page.getByLabel("Item", { exact: true }).selectOption(item.id);
    await expect(page.getByRole("note")).toContainText("CA vencido em");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.getByText("Entrega registrada e saldo atualizado.")).toBeVisible();
    expect(await db.delivery.count({ where: { companyId, equipmentId: item.id, employeeId: s.worker.id } })).toBe(1);
  } finally {
    await db.$disconnect();
  }
});
