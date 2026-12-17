import { expect, test, type Page } from "@playwright/test";
import { createAdmin, seedScenario, testDb } from "./fixtures";

async function signIn(page: Page, account: { email: string; password: string }, base: string) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(account.email);
  await page.getByLabel("Senha", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${base}$`));
}

for (const company of ["tsa", "lynx"] as const) {
  test(`páginas administrativas e do colaborador carregam na empresa ${company}`, async ({ page }) => {
    test.setTimeout(90_000);
    const db = testDb();
    const base = `/${company}`;
    const browserErrors: string[] = [];
    page.on("pageerror", (error) => browserErrors.push(error.message));

    async function check(route: string, name: string | RegExp) {
      await test.step(route, async () => {
        const response = await page.goto(route);
        expect(response?.status()).toBe(200);
        await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
      });
    }

    try {
      const scenario = await seedScenario(db, company);
      const admin = await createAdmin(db, company, scenario.tag);
      await signIn(page, admin, base);
      const administrative = [
        ["", "Visão geral"], ["/unidades", "Unidades"], ["/colaboradores", "Colaboradores"],
        ["/usuarios", "Acessos e perfis"], ["/empresa", "Empresa"], ["/epis", "Cadastro de itens"],
        ["/contratos", "Contratos"], ["/estoque", "Estoque"], ["/entregas", "Histórico de entregas"],
        ["/solicitacoes", "Solicitações"], ["/alertas", "Alertas"], ["/relatorios", "Relatórios"],
        ["/regras-aprovacao", "Regras de aprovação"], ["/itens-esperados", "Itens esperados"],
      ];
      for (const [section, title] of administrative) await check(`${base}${section}`, title);

      await page.context().clearCookies();
      await signIn(page, scenario.employeeAccount, base);
      const personal = [
        ["/colaboradores", "Meu cadastro"], ["/meus-epis", "Meus EPIs"],
        ["/minhas-solicitacoes", "Meus pedidos"], ["/catalogo", "Catálogo de itens"],
      ];
      for (const [section, title] of personal) await check(`${base}${section}`, title);
      await check("/conta/senha", "Trocar senha");
      await page.goto(`${base}/pagina-inexistente-qa`);
      await expect(page.getByRole("heading", { name: "Página indisponível" })).toBeVisible();
      expect(browserErrors).toEqual([]);
    } finally {
      await db.$disconnect();
    }
  });
}
