import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createAdmin, seedScenario, testDb } from "./fixtures";
import { todayInBrazil } from "../lib/equipment";

const companyId = "tsa";

async function login(page: Page, account: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(account.email);
  await page.getByLabel("Senha", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/tsa$/, { timeout: 15_000 });
}

async function logout(page: Page) {
  await page.context().clearCookies();
}

test("só o administrador cria colaborador; gestor e R.O. não veem nem abrem o cadastro novo", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    for (const account of [s.manager, s.supervisor]) {
      await login(page, account);
      await page.goto("/tsa/colaboradores");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByRole("link", { name: "Novo colaborador" })).toHaveCount(0);
      expect((await page.goto("/tsa/colaboradores?edit=novo"))?.status()).toBe(404);
      await logout(page);
    }
    const admin = await createAdmin(db, companyId, s.tag);
    await login(page, admin);
    await page.goto("/tsa/colaboradores");
    await expect(page.getByRole("link", { name: "Novo colaborador" })).toBeVisible();
    await page.goto("/tsa/colaboradores?edit=novo");
    await page.getByLabel("Matrícula").fill(`${s.tag}-AUD`);
    await page.getByLabel("Nome completo").fill(`Auditoria ${s.tag}`);
    await page.locator('select[name="unit"]').selectOption(s.unit.id);
    await page.locator('select[name="contract"]').selectOption(s.warehouse.id);
    await page.getByLabel("Função").fill("Auxiliar");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    // Espera voltar à lista (o endereço do formulário também tem /colaboradores).
    await expect(page).toHaveURL(/\/tsa\/colaboradores$/);
    // O cadastro aparece na auditoria com quem fez.
    await page.goto("/tsa/auditoria?tipo=cadastros");
    const row = page.getByRole("row").filter({ hasText: `AUDITORIA ${s.tag.toUpperCase()}` }).filter({ hasText: "Colaborador cadastrado" });
    await expect(row).toHaveCount(1);
    await expect(page.getByRole("row").filter({ hasText: `AUDITORIA ${s.tag.toUpperCase()}` }).filter({ hasText: "Vínculo de contrato alterado" })).toHaveCount(1);
    await expect(row).toContainText(`Administração ${s.tag}`);
  } finally { await db.$disconnect(); }
});

test("auditoria: só administrador; mostra ajuste com motivo e entrada de estoque, com filtros", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    await db.equipmentEvent.create({ data: { companyId, actorId: s.manager.id, subjectId: s.warehouse.id, kind: "STOCK_ADJUSTED",
      note: JSON.stringify({ equipmentId: s.uniform.item.id, before: 4, after: 3, delta: -1, reason: `Contagem ${s.tag}` }) } });
    for (const account of [s.manager, s.supervisor, s.employeeAccount, s.operator]) {
      await login(page, account);
      await expect(page.locator(`a[href="/tsa/auditoria"]`)).toHaveCount(0);
      expect((await page.goto("/tsa/auditoria"))?.status()).toBe(404);
      await logout(page);
    }
    const admin = await createAdmin(db, companyId, s.tag);
    await login(page, admin);
    await page.locator(".sidebar").getByRole("link", { name: "Auditoria" }).click();
    await expect(page).toHaveURL(/\/tsa\/auditoria$/);
    const adjustment = page.getByRole("row").filter({ hasText: `Contagem ${s.tag}` });
    await expect(adjustment).toContainText("Ajuste de estoque");
    await expect(adjustment).toContainText("De 4 para 3");
    await expect(adjustment).toContainText(s.uniform.item.name);
    // Entrada de estoque (movimentação do cenário), filtrada pelo usuário que lançou.
    await page.goto(`/tsa/auditoria?usuario=${s.operator.id}&tipo=estoque`);
    const entry = page.getByRole("row").filter({ hasText: s.uniform.item.name });
    await expect(entry).toContainText("Entrada de estoque");
    await expect(entry).toContainText("Qtd. 4");
    await expect(page.getByRole("row").filter({ hasText: `Contagem ${s.tag}` })).toHaveCount(0);
    await page.goto(`/tsa/auditoria?usuario=${s.operator.id}&tipo=pedidos`);
    await expect(page.getByRole("row").filter({ hasText: s.uniform.item.name })).toHaveCount(0);
    await page.goto("/tsa/auditoria?inicio=2026-12-20&fim=2026-12-10");
    await expect(page.locator("p[role=alert]")).toHaveText("A data inicial deve ser anterior ou igual à data final.");
  } finally { await db.$disconnect(); }
});

test("relatório filtra pelo número do contrato, na tela e no CSV", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const other = await db.warehouse.create({ data: { companyId, unitId: s.unit.id, name: `Outro ${s.tag}`, contractNumber: `OUT-${s.tag}` } });
    await db.stock.create({ data: { companyId, warehouseId: other.id, lotId: s.uniform.lot.id, quantity: 5 } });
    for (const warehouseId of [s.warehouse.id, other.id]) {
      await db.delivery.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, equipmentId: s.uniform.item.id,
        warehouseId, lotId: s.uniform.lot.id, actorId: s.operator.id, quantity: 1, deliveredAt: todayInBrazil() } });
    }
    await login(page, s.manager);
    await page.goto("/tsa/relatorios?tipo=entregas");
    const rows = page.locator("tbody tr").filter({ hasText: s.uniform.item.name });
    await expect(rows).toHaveCount(2);
    const contract = page.getByLabel("Número do contrato");
    await expect(contract.locator("option")).toContainText([`OUT-${s.tag}`]);
    await expect(contract.locator("option", { hasText: `FORA ${s.tag}` })).toHaveCount(0);
    // O filtro aplica ao escolher, sem botão; o contrato aparece no título do grupo.
    await contract.selectOption(other.id);
    await expect(page).toHaveURL(new RegExp(`contrato=${other.id}`));
    await expect(rows).toHaveCount(1);
    await expect(page.locator(".report-group")).toContainText(`OUT-${s.tag}`);
    const csv = await (await page.request.get(await page.getByRole("link", { name: "Exportar CSV" }).getAttribute("href") ?? "")).text();
    expect(csv).toContain(`OUT-${s.tag}`);
    expect(csv).not.toContain(s.warehouse.contractNumber!);
    // Contrato fora do escopo ou de outra unidade: aviso, sem dados.
    await page.goto(`/tsa/relatorios?tipo=entregas&contrato=${encodeURIComponent("contrato-inexistente")}`);
    await expect(page.locator("p[role=alert]")).toHaveText("O contrato não está disponível no seu escopo.");
  } finally { await db.$disconnect(); }
});

test("Retirados de uso mostra só os itens do contrato atual do colaborador", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const old = await db.warehouse.create({ data: { companyId, unitId: s.unit.id, name: `Antigo ${s.tag}`, contractNumber: `ANT-${s.tag}` } });
    await db.stock.create({ data: { companyId, warehouseId: old.id, lotId: s.scarce.lot.id, quantity: 3 } });
    const deliver = (warehouseId: string, stock: typeof s.uniform) => db.delivery.create({ data: { companyId, id: randomUUID(),
      employeeId: s.worker.id, equipmentId: stock.item.id, warehouseId, lotId: stock.lot.id, actorId: s.operator.id, quantity: 1,
      deliveredAt: todayInBrazil() } });
    // Atual: contrato do colaborador. Antigo: contrato ao qual ele não está mais vinculado.
    const deliveries = [await deliver(s.warehouse.id, s.uniform), await deliver(old.id, s.scarce)];
    for (const delivery of deliveries) {
      await db.delivery.update({ where: { companyId_id: { companyId, id: delivery.id } }, data: { retiredQuantity: 1,
        retirements: { create: { id: randomUUID(), actorId: s.employeeAccount.id, reason: "DAMAGED", quantity: 1, note: `Retirada ${s.tag}`, retiredAt: new Date() } } } });
    }
    await login(page, s.employeeAccount);
    await page.goto("/tsa/meus-epis");
    const retired = page.locator(".personal-retired-card");
    await expect(retired.filter({ hasText: s.uniform.item.name })).toHaveCount(1);
    await expect(retired.filter({ hasText: s.scarce.item.name })).toHaveCount(0);
  } finally { await db.$disconnect(); }
});
