import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { todayInBrazil } from "../lib/equipment";
import { seedScenario, testDb } from "./fixtures";

const desktop = { width: 1440, height: 1000 };
const mobile = { width: 390, height: 844 };

for (const company of ["tsa", "lynx"] as const) {
  test(`fundação visual valida cinco perfis no tema ${company}`, async ({ browser, baseURL }) => {
    test.setTimeout(240_000);
    const db = testDb();
    try {
      const scenario = await seedScenario(db, company);
      const admin = await db.user.create({ data: {
        email: `admin-visual-${randomUUID()}@example.test`, passwordHash: scenario.manager.passwordHash,
        scopes: { create: { companyId: company, name: "Administrador Exemplo", role: "ADMIN", allUnits: true } },
      } });
      const base = `/${company}`;
      const deliveredAt = todayInBrazil();
      const delivery = {
        companyId: company, employeeId: scenario.worker.id, warehouseId: scenario.warehouse.id,
        actorId: scenario.operator.id, deliveredAt, quantity: 1,
      };
      await db.delivery.create({ data: { ...delivery, id: randomUUID(), equipmentId: scenario.uniform.item.id, lotId: scenario.uniform.lot.id,
        receipt: { create: { actorId: scenario.employeeAccount.id } } } });
      await db.delivery.create({ data: { ...delivery, id: randomUUID(), equipmentId: scenario.scarce.item.id, lotId: scenario.scarce.lot.id } });
      await db.equipmentRequest.create({ data: {
        companyId: company, id: randomUUID(), employeeId: scenario.worker.id, unitId: scenario.unit.id, contractId: scenario.warehouse.id,
        equipmentId: scenario.uniform.item.id, status: "WAITING_DELIVERY", quantity: 1, reason: "Kit adicional para a unidade.",
      } });
      const extraLot = await db.equipmentLot.create({ data: { companyId: company,
        equipmentId: scenario.uniform.item.id, code: "VISUAL", expiresAt: new Date("2030-01-01") } });
      await db.stock.create({ data: { companyId: company, warehouseId: scenario.warehouse.id, lotId: extraLot.id, quantity: 1 } });
      await db.expectedItem.create({ data: { companyId: company, unitId: scenario.unit.id, equipmentId: scenario.uniform.item.id, quantity: 3 } });

      async function accessible(page: Page, label: string) {
        const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect.soft(result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), label).toEqual([]);
      }

      const accounts = [
        // A gestão não tem mais "Tarefas de trabalho" na Visão geral (o menu já leva a essas telas).
        { ...admin, password: scenario.manager.password, role: "Administrador", task: "Abrir relatórios" },
        { ...scenario.manager, role: "Gestor", task: "Abrir relatórios" },
        { ...scenario.supervisor, role: "Responsável Operacional (R.O.)", task: "Abrir relatórios" },
        { ...scenario.operator, role: "Operador de estoque", task: "Abrir relatórios" },
        { ...scenario.employeeAccount, role: "Colaborador", task: "Solicitar EPI" },
      ];

      for (const [index, account] of accounts.entries()) {
        const context = await browser.newContext({ baseURL, viewport: desktop });
        try {
          const page = await context.newPage();
          await page.goto("/login");
          await page.getByLabel("E-mail").fill(account.email);
          await page.getByLabel("Senha", { exact: true }).fill(account.password);
          await page.getByRole("button", { name: "Entrar", exact: true }).click();
          await expect(page).toHaveURL(new RegExp(`${base}$`), { timeout: 15_000 });
          // Só o administrador vê "Visão geral" no título; os demais são recebidos pelo primeiro nome.
          await expect(page.getByRole("heading", { level: 1, name: index === 0 ? "Visão geral" : /^Olá, \S+!$/ })).toBeVisible();
          await expect(page.locator(".hero")).toContainText(account.role);
          await expect(page.getByRole("link", { name: account.task, exact: true })).toBeVisible();
          if (account.task === "Abrir relatórios") for (const removed of ["Tarefas de trabalho", "Alertas de validade", "Pendências", "Histórico"]) {
            await expect(page.getByRole("heading", { name: removed, exact: true })).toHaveCount(0);
          }
          await expect(page.locator(".shell")).toHaveAttribute("data-company", company);
          const navigation = page.getByRole("navigation", { name: "Menu principal", exact: true });
          await expect(navigation.getByRole("link", { name: "Visão geral" })).toHaveAttribute("aria-current", "page");
          const topbar = page.locator(".topbar");
          if (index === 0) {
            await expect(topbar.getByText("Todas as unidades", { exact: true })).toBeVisible();
            const settings = navigation.getByRole("button", { name: "Configurações" });
            await expect(settings).toHaveAttribute("aria-expanded", "false");
            await settings.click();
            await expect(navigation.getByRole("link", { name: "Acessos e perfis" })).toBeVisible();
            await settings.click();
            await navigation.getByRole("link", { name: "Contratos", exact: true }).click();
            await expect(page).toHaveURL(new RegExp(`${base}/contratos$`));
            await expect(page.getByRole("heading", { name: "Contratos", exact: true })).toBeVisible();
            await expect(navigation.getByRole("link", { name: "Contratos", exact: true })).toHaveAttribute("aria-current", "page");
            await expect(page.getByRole("columnheader", { name: "Responsáveis operacionais" })).toBeVisible();
            await page.goto(base);
          } else {
            await expect(topbar.getByText(scenario.unit.name, { exact: index === 1 || index === 3 })).toBeVisible();
          }
          if (index === 4) {
            // Colaborador: mesma tela no computador e no celular, sem os painéis que repetiam os cartões e Meus EPIs.
            await expect(page.getByRole("region", { name: "Recebimento pendente" })).toBeVisible();
            await expect(page.getByRole("region", { name: "Meus equipamentos" })).toBeVisible();
            for (const removed of ["Pendências", "Histórico"]) await expect(page.getByRole("heading", { name: removed, exact: true })).toHaveCount(0);
            await expect(navigation.getByRole("link", { name: /^Meus pedidos.*1 em aberto$/ })).toBeVisible();
            await expect(navigation.getByRole("link", { name: /^Meus EPIs.*1 a confirmar$/ })).toBeVisible();
            await expect(topbar.getByRole("link", { name: "Abrir alertas" })).toHaveCount(0);
            await expect(page.getByRole("link", { name: /Itens esperados em falta/ })).toContainText("1");
          } else {
            await expect(navigation.getByRole("link", { name: /^Solicitações.*em aberto$/ })).toBeVisible();
            await expect(topbar.getByRole("link", { name: "Abrir alertas" })).toBeVisible();
          }
          const brand = await page.locator(".shell").evaluate((shell) => getComputedStyle(shell).getPropertyValue("--brand").trim());
          expect(brand).toBe(company === "tsa" ? "#a51e22" : "#303d82");
          for (const width of [360, 390, 768, 1024, 1440]) {
            await page.setViewportSize({ width, height: width < 768 ? mobile.height : desktop.height });
            expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), `${account.role}, ${width}px`).toBe(width);
          }
          await accessible(page, `Dashboard ${account.role}`);
          await page.setViewportSize(mobile);
          const employee = index === 4;
          const bottom = page.getByRole("navigation", { name: "Área do colaborador" });
          const menu = page.getByRole("button", { name: employee ? "Perfil" : "Abrir menu", exact: true });
          if (employee) {
            await expect(page.getByRole("heading", { name: /^Olá,/ })).toBeVisible();
            await expect(page.getByRole("link", { name: "Solicitar EPI" })).toBeVisible();
            await expect(page.getByRole("region", { name: "Meus equipamentos" })).toContainText(scenario.uniform.item.name);
            await expect(page.getByRole("link", { name: "Confirmar recebimento" })).toHaveAttribute("href", `${base}/meus-epis#itens-a-confirmar`);
            await expect(bottom.getByRole("link", { name: "Início" })).toHaveAttribute("aria-current", "page");
            await expect(bottom.getByRole("link", { name: /^Meus EPIs.*a confirmar$/ })).toBeVisible();
            await accessible(page, "Navegação inferior");
          } else await expect(bottom).toHaveCount(0);
          await menu.click();
          const drawer = page.getByRole("dialog", { name: employee ? "Perfil" : "Menu principal", exact: true });
          if (employee) {
            await expect(drawer.getByRole("link", { name: "Meu cadastro" })).toBeVisible();
            await expect(drawer.getByRole("link", { name: "Trocar senha" })).toBeVisible();
            await expect(drawer.getByRole("button", { name: "Sair" })).toBeVisible();
          } else await expect(drawer.getByRole("link", { name: "Visão geral" })).toHaveAttribute("aria-current", "page");
          await expect(drawer.getByText(account.role, { exact: true })).toBeVisible();
          await accessible(page, `Menu móvel ${account.role}`);
          await page.keyboard.press("Escape");
          await expect(drawer).toBeHidden();
          await expect(menu).toBeFocused();
          if (employee) {
            const orders = bottom.getByRole("link", { name: /^Pedidos/ });
            await orders.click();
            await expect(page).toHaveURL(new RegExp(`${base}/minhas-solicitacoes$`));
            await expect(page.getByRole("heading", { name: "Meus pedidos", exact: true })).toBeVisible();
            await expect(drawer).toBeHidden();
            await expect(orders).toHaveAttribute("aria-current", "page");
            await menu.click();
            await page.setViewportSize(desktop);
            await expect(navigation).toBeVisible();
            await expect(drawer).toBeHidden();
          }

          for (const [format, viewport] of [["desktop", desktop], ["mobile", mobile]] as const) {
            if (index > 0 && index < 4) continue;
            await page.setViewportSize(viewport);
            if (index === 0) {
              const sections = [
                ["estoque", `${base}/estoque`, "Estoque"],
                ["solicitacoes", `${base}/solicitacoes?status=WAITING_DELIVERY`, "Solicitações"],
                ["colaboradores", `${base}/colaboradores`, "Colaboradores"],
                ["formulario", `${base}/estoque?acao=entrada&contrato=${scenario.warehouse.id}`, "Registrar entrada"],
                ["ficha", `${base}/relatorios?tipo=ficha&colaborador=${scenario.worker.id}`, "Ficha individual de controle de EPIs"],
              ];
              for (const [name, route, heading] of sections) {
                await page.goto(route);
                await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
                if (name === "solicitacoes") await expect(page.getByRole("article").filter({ hasText: scenario.uniform.item.name })
                  .getByRole("link", { name: "Atender pedido" })).toBeVisible();
                if (name === "formulario") {
                  await expect(topbar.getByText(`Contrato ${scenario.warehouse.contractNumber}`, { exact: false })).toBeVisible();
                  await expect(page.getByRole("button", { name: "Salvar", exact: true })).toBeVisible();
                  await expect(page.getByRole("button", { name: "Salvar e continuar" })).toBeVisible();
                }
                expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), `${heading}, ${format}`).toBe(viewport.width);
                await accessible(page, `${heading}, ${format}`);
                if (name === "estoque") {
                  const contract = page.getByRole("row").filter({ hasText: scenario.warehouse.contractNumber! });
                  await expect(contract.getByRole("link", { name: "Registrar entrada", exact: true })).toBeVisible();
                  const positions = contract.filter({ hasText: scenario.uniform.item.name }).getByRole("button", { name: "Posições de estoque" });
                  await positions.click();
                  const sheet = page.getByRole("dialog", { name: "Posições de estoque" });
                  await expect(sheet).toContainText(scenario.uniform.item.name);
                  const box = await sheet.boundingBox();
                  expect(box?.width).toBe(format === "mobile" ? viewport.width : 440);
                  await accessible(page, `Posições de estoque, ${format}`);
                  await page.keyboard.press("Escape");
                  await expect(sheet).toBeHidden();
                  await expect(positions).toBeFocused();
                  const selectedStock = page.getByRole("row").filter({ hasText: scenario.scarce.item.name });
                  await selectedStock.getByRole("button", { name: "Ações da posição de estoque" }).click();
                  await selectedStock.getByRole("link", { name: "Consultar movimentações" }).click();
                  await expect(page.getByRole("heading", { name: "Movimentações de estoque" })).toBeVisible();
                  await expect(page.getByRole("region", { name: "Movimentações" })).toContainText("Entrada");
                  await page.goto(route);
                  const stockFilters = page.getByRole("form", { name: "Filtros de estoque" });
                  await stockFilters.getByRole("searchbox").fill(scenario.scarce.item.name);
                  await stockFilters.getByRole("button", { name: "Filtrar" }).click();
                  const balances = page.getByRole("region", { name: "Saldo por item" }).getByRole("table");
                  await expect(balances.getByRole("row").filter({ hasText: scenario.uniform.item.name })).toHaveCount(0);
                  await balances.getByRole("link", { name: `Registrar entrada de ${scenario.scarce.item.name}` }).click();
                  await expect(page.getByRole("combobox", { name: "Item", exact: true })).toHaveValue(scenario.scarce.item.id);
                  const confirm = `${base}/estoque?acao=zerar&contrato=${scenario.warehouse.id}&lote=${scenario.uniform.lot.id}`;
                  await page.goto(confirm);
                  const destructive = page.getByRole("button", { name: "Confirmar exclusão do saldo" });
                  await expect(destructive).toHaveCSS("color", "rgb(140, 37, 57)");
                  await expect(destructive).toHaveCSS("background-color", "rgb(250, 233, 237)");
                }
                if (name === "ficha" && format === "desktop") {
                  await page.emulateMedia({ media: "print" });
                  const sheet = page.getByRole("region", { name: heading });
                  await expect(sheet).toBeVisible();
                  await expect(page.locator(".topbar")).toBeHidden();
                  const document = await page.pdf({ preferCSSPageSize: true });
                  expect(document.toString("latin1")).toMatch(/\/MediaBox\s*\[0 0 84[1-3](?:\.\d+)? 59[4-6](?:\.\d+)?\]/);
                  await page.emulateMedia({ media: "screen" });
                }
              }
              await page.goto(base);
            } else {
              await page.goto(`${base}/meus-epis`);
              await expect(page.getByRole("region", { name: "Itens esperados" })).toContainText("Faltam 2 un.");
              const item = page.getByRole("region", { name: "Itens em uso" }).getByRole("article");
              const button = item.getByRole("button", { name: "Retirar de uso" });
              await expect(button).toBeVisible();
              expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), `Meus EPIs, ${format}`).toBe(viewport.width);
              await accessible(page, `Meus EPIs, ${format}`);
              await button.click();
              const dialog = page.getByRole("dialog", { name: "Retirar de uso" });
              await expect(dialog).toBeVisible();
              await dialog.locator("select[name=retirementReason]").selectOption("TROCA");
              const size = await dialog.boundingBox();
              expect(size!.width).toBeLessThanOrEqual(viewport.width);
              expect(size!.height).toBeLessThanOrEqual(viewport.height);
              await accessible(page, `Modal de troca, ${format}`);
              await page.keyboard.press("Escape");
              await expect(dialog).toBeHidden();
              await expect(button).toBeFocused();
            }
          }
          if (index === 0) {
            const otherCompany = company === "tsa" ? "lynx" : "tsa";
            await db.userScope.create({ data: { companyId: otherCompany, userId: admin.id, name: "Administrador Exemplo", role: "ADMIN", allUnits: true } });
            await page.goto(`${base}/alertas?unidade=${scenario.unit.id}`);
            await expect(topbar.getByText(scenario.unit.name, { exact: true })).toBeVisible();
            const select = topbar.getByRole("combobox", { name: "Empresa", exact: true });
            await select.selectOption(otherCompany);
            await expect(page).toHaveURL(new RegExp(`/${otherCompany}/alertas$`));
            await expect(select).toHaveValue(otherCompany);
            await expect(topbar.getByText("Todas as unidades", { exact: true })).toBeVisible();
          }
        } finally {
          await context.close();
        }
      }
    } finally {
      await db.$disconnect();
    }
  });
}
