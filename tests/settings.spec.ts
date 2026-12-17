import { randomUUID } from "node:crypto";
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

test("configurações na tela: só o administrador altera, vale na hora e fica na auditoria", async ({ page }) => {
  test.setTimeout(180_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);

    // Gestor não vê a tela da Empresa.
    await login(page, s.manager);
    expect((await page.goto("/tsa/empresa"))?.status()).toBe(404);
    await page.context().clearCookies();

    await login(page, admin);
    // Operador de estoque: some da lista para acessos novos; a conta antiga mostra o perfil para troca.
    await page.goto("/tsa/usuarios?edit=novo");
    await expect(page.getByLabel("Perfil de trabalho").locator('option[value="WAREHOUSE"]')).toHaveCount(0);
    await page.goto(`/tsa/usuarios?edit=${s.operator.id}`);
    await expect(page.getByLabel("Perfil de trabalho").locator('option[value="WAREHOUSE"]')).toContainText("perfil antigo");
    await page.goto("/tsa/empresa");
    const rules = page.getByRole("region", { name: "Regras de acesso" });
    await expect(rules).toContainText("TSA Lynx");
    await expect(rules.getByLabel("Tentativas de login erradas antes do bloqueio")).toHaveValue("10");
    // Valor fora da faixa é recusado com a faixa permitida.
    await rules.getByLabel("Tamanho mínimo da senha").fill("40");
    await rules.getByLabel("Tamanho mínimo da senha").evaluate((input: HTMLInputElement) => input.removeAttribute("max"));
    await rules.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(rules.getByRole("alert")).toContainText("de 6 a 32 caracteres");
    await rules.getByLabel("Tamanho mínimo da senha").fill("8");
    await rules.getByLabel("Tentativas de login erradas antes do bloqueio").fill("3");
    await rules.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(rules.getByText("Alterações salvas.")).toBeVisible();
    await expect.poll(async () => (await db.systemSettings.findUnique({ where: { id: "sistema" } }))?.loginLimit).toBe(3);

    // Mínimo padrão de estoque da empresa.
    const company = page.getByRole("region", { name: "Dados da empresa" });
    await company.getByLabel("Estoque mínimo padrão").fill("9");
    await company.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(company.getByText("Alterações salvas.")).toBeVisible();
    await expect.poll(async () => (await db.company.findUniqueOrThrow({ where: { id: companyId } })).defaultStockMinimum).toBe(9);
    await page.goto("/tsa/estoque?acao=minimos");
    await expect(page.getByRole("main")).toContainText("vale o padrão de 9 unidades");

    // Auditoria nas duas empresas.
    await page.goto("/tsa/auditoria");
    await expect(page.getByRole("main")).toContainText("Tamanho mínimo da senha: 6 → 8 caracteres");
    await expect(page.getByRole("main")).toContainText("Estoque mínimo padrão: 5 → 9 unidades");
    expect(await db.equipmentEvent.count({ where: { companyId: "lynx", kind: "SETTINGS_CHANGED", note: { contains: "6 → 8" } } })).toBeGreaterThan(0);

    // A nova senha mínima vale na hora: senha temporária de 6 caracteres é recusada.
    await page.goto(`/tsa/usuarios?edit=${s.employeeAccount.id}`);
    await page.getByText("Redefinir senha", { exact: true }).first().click();
    const temporary = page.getByLabel("Nova senha temporária");
    await expect(temporary).toHaveAttribute("minlength", "8");
    await temporary.evaluate((input: HTMLInputElement) => input.removeAttribute("minlength"));
    await temporary.fill("Ab-123");
    await page.getByRole("button", { name: "Redefinir senha" }).click();
    await expect(page.getByText("Informe uma senha temporária de 8 a 128 caracteres.")).toBeVisible();
    await page.context().clearCookies();

    // O novo limite de login vale na hora: 3 senhas erradas bloqueiam, até com a senha certa.
    for (let i = 0; i < 3; i++) {
      await page.goto("/login");
      await page.getByLabel("E-mail").fill(s.operator.email);
      await page.getByLabel("Senha", { exact: true }).fill(`errada-${randomUUID()}`);
      await page.getByRole("button", { name: "Entrar", exact: true }).click();
      await expect(page.getByText("Não foi possível entrar")).toBeVisible();
    }
    await page.goto("/login");
    await page.getByLabel("E-mail").fill(s.operator.email);
    await page.getByLabel("Senha", { exact: true }).fill(s.operator.password);
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page.getByText("Não foi possível entrar")).toBeVisible();
  } finally {
    // As regras são do sistema todo: volta aos padrões para os demais testes.
    await db.systemSettings.deleteMany({});
    await db.company.update({ where: { id: companyId }, data: { defaultStockMinimum: 5 } });
    await db.$disconnect();
  }
});
