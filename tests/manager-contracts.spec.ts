import { expect, test, type Page } from "@playwright/test";
import { createAdmin, seedScenario, testDb } from "./fixtures";

const companyId = "tsa";

async function login(page: Page, { email, password }: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/tsa$/, { timeout: 15_000 });
}

test("gestor por contratos: vê só os contratos marcados, mesmo em unidades diferentes", async ({ page }) => {
  test.setTimeout(150_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    // Terceiro contrato na mesma unidade do primeiro: fica fora do acesso do gestor.
    const spare = await db.warehouse.create({ data: { companyId, unitId: s.unit.id, name: `Sobra ${s.tag}`, contractNumber: `SOBRA-${s.tag}` } });
    const spareWorker = await db.employee.create({ data: { companyId, unitId: s.unit.id, name: `Pessoa da sobra ${s.tag}`,
      registration: `${s.tag}-sobra`, department: "Operação", jobTitle: "Auxiliar", contractId: spare.id } });
    const spareItem = await db.equipment.create({ data: { companyId, name: `Item da sobra ${s.tag}`, category: "UNIFORM", makerModel: "M", notes: "" } });
    const spareLot = await db.equipmentLot.create({ data: { companyId, equipmentId: spareItem.id, code: s.tag } });
    await db.stock.create({ data: { companyId, warehouseId: spare.id, lotId: spareLot.id, quantity: 7 } });
    const outsideContract = await db.warehouse.findFirstOrThrow({ where: { companyId, unitId: s.outsideUnit.id } });
    // Unidade com muitos contratos, para o seletor em modo "muitos contratos".
    const bulkUnit = await db.unit.create({ data: { companyId, name: `Massa ${s.tag}` } });
    await db.warehouse.createMany({ data: Array.from({ length: 45 }, (_, index) =>
      ({ companyId, unitId: bulkUnit.id, name: `Massa ${s.tag} ${index}`, contractNumber: `M${String(index).padStart(3, "0")}-${s.tag}` })) });

    // Administrador: troca o gestor de "Unidades inteiras" para "Contratos específicos".
    await login(page, admin);
    await page.goto(`/tsa/usuarios?edit=${s.manager.id}`);
    await page.getByRole("radio", { name: /Contratos específicos/ }).check();
    await expect(page.getByRole("status").filter({ hasText: "Marque pelo menos um contrato." })).toBeVisible();
    // Muitos contratos: unidades recolhidas, com contagem; abrir, buscar e "Marcar todos".
    const bulk = page.getByRole("region", { name: `Massa ${s.tag}` });
    await expect(bulk).toContainText("45 contratos");
    await expect(bulk.getByRole("checkbox")).toHaveCount(0);
    await bulk.getByRole("button", { name: `Massa ${s.tag}` }).click();
    await expect(bulk.getByRole("checkbox")).toHaveCount(45);
    await bulk.getByRole("button", { name: "Marcar todos" }).click();
    await expect(bulk).toContainText("45 marcados");
    await expect(page.getByText("45 contratos em 1 unidade.")).toBeVisible();
    await page.getByRole("button", { name: "Limpar", exact: true }).click();
    await page.getByLabel("Buscar contrato ou unidade").fill(s.tag);
    await page.getByRole("checkbox", { name: `CTR ${s.tag}` }).check();
    await page.getByRole("checkbox", { name: `FORA ${s.tag}` }).check();
    await expect(page.getByRole("button", { name: `Tirar FORA ${s.tag}` })).toBeVisible();
    await expect(page.getByText("2 contratos em 2 unidades.")).toBeVisible();
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page).toHaveURL(/\/tsa\/usuarios(\?|$)/);
    const row = page.getByRole("row").filter({ hasText: s.manager.email });
    await expect(row).toContainText(`Contratos: CTR ${s.tag}, FORA ${s.tag}`);
    const saved = await db.scopeContract.findMany({ where: { companyId, userId: s.manager.id }, select: { warehouseId: true } });
    expect(saved.map(({ warehouseId }) => warehouseId).sort()).toEqual([s.warehouse.id, outsideContract.id].sort());
    const audit = await db.equipmentEvent.findFirst({ where: { companyId, subjectId: s.manager.id, kind: "ACCESS_CHANGED" }, orderBy: { occurredAt: "desc" } });
    expect(audit?.note).toContain(outsideContract.id);

    // Reabrir a edição mantém a escolha.
    await page.goto(`/tsa/usuarios?edit=${s.manager.id}`);
    await expect(page.getByRole("radio", { name: /Contratos específicos/ })).toBeChecked();
    await expect(page.getByRole("button", { name: `Tirar CTR ${s.tag}` })).toBeVisible();
    await page.getByLabel("Buscar contrato ou unidade").fill(`SOBRA-${s.tag}`);
    await expect(page.getByRole("checkbox", { name: `SOBRA-${s.tag}` })).not.toBeChecked();
    await page.locator(".sidebar").getByRole("button", { name: "Sair" }).click();
    await expect(page).toHaveURL(/\/login$/);

    // Gestor: equipe com as pessoas dos dois contratos, sem a do contrato de sobra.
    await login(page, s.manager);
    await page.goto("/tsa/colaboradores");
    const list = page.locator(".team-list");
    await expect(list).toContainText(s.worker.name);
    await expect(list).toContainText(s.outside.name);
    await expect(list).not.toContainText(spareWorker.name);
    const filters = page.getByRole("form", { name: "Filtros da equipe" });
    const contractFilter = filters.getByRole("combobox", { name: "Contrato", exact: true });
    await expect(contractFilter.locator(`option[value="${spare.id}"]`)).toHaveCount(0);
    await expect(contractFilter.locator(`option[value="${outsideContract.id}"]`)).toHaveCount(1);

    // Agrupar por contrato: um título por contrato, cada pessoa no seu.
    await filters.getByLabel("Agrupar por contrato").check();
    await filters.getByRole("button", { name: "Filtrar" }).click();
    await expect(page).toHaveURL(/agrupar=1/);
    await expect(page.locator(".team-group-heading").filter({ hasText: `FORA ${s.tag}` })).toHaveCount(1);
    await expect(page.locator(".team-group-heading").filter({ hasText: `CTR ${s.tag}` })).toHaveCount(1);
    await contractFilter.selectOption(outsideContract.id);
    await filters.getByRole("button", { name: "Filtrar" }).click();
    await expect(list).toContainText(s.outside.name);
    await expect(list).not.toContainText(s.worker.name);

    // Estoque: os dois contratos, sem o de sobra; sem criar contrato nem mudar o mínimo da unidade.
    await page.goto("/tsa/estoque");
    await expect(page.getByRole("main")).toContainText(s.uniform.item.name);
    await expect(page.getByRole("main")).toContainText(s.hidden.item.name);
    await expect(page.getByRole("main")).not.toContainText(spareItem.name);
    await expect(page.getByRole("link", { name: "Estoque mínimo" })).toHaveCount(0);
    expect((await page.goto("/tsa/estoque?acao=minimos"))?.status()).toBe(404);

    // Relatórios e Solicitações seguem a mesma regra.
    await page.goto("/tsa/relatorios");
    const reportContract = page.getByRole("combobox", { name: "Número do contrato" });
    await expect(reportContract.locator(`option[value="${spare.id}"]`)).toHaveCount(0);
    await expect(reportContract.locator(`option[value="${outsideContract.id}"]`)).toHaveCount(1);
    await page.goto("/tsa/solicitacoes");
    await expect(page.getByRole("main")).toContainText(s.outside.name);
  } finally { await db.$disconnect(); }
});
