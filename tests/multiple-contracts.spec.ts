import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "../lib/password";
import { seedScenario, testDb } from "./fixtures";

test("contratos separam a atuação do R.O. dos vínculos como colaborador", async ({ page, browser, baseURL }) => {
  test.setTimeout(60_000);
  const db = testDb();
  const second = await browser.newContext({ baseURL });
  try {
    const scenario = await seedScenario(db);
    const companyId = "tsa";
    await db.company.update({ where: { id: companyId }, data: { requestApprovalEnabled: false } });
    const otherWarehouse = await db.warehouse.findFirstOrThrow({ where: { companyId, unitId: scenario.outsideUnit.id } });
    const siblingWarehouse = await db.warehouse.create({ data: {
      companyId, unitId: scenario.unit.id, name: `Outro projeto ${scenario.tag}`, contractNumber: `TERCEIRO-${scenario.tag}`,
    } });
    const secret = `Teste-contratos-${randomUUID()}`;
    const passwordHash = await hashPassword(secret);
    const admin = await db.user.create({ data: {
      email: `contratos-${randomUUID()}@example.test`, passwordHash,
      scopes: { create: { companyId, name: "Admin de contratos", role: "ADMIN", allUnits: true } },
    } });
    const alternateLead = await db.user.create({ data: {
      email: `gerencia-alternativa-${randomUUID()}@example.test`, passwordHash,
      scopes: { create: { companyId, name: "Gerência da outra unidade", role: "SUPERVISOR", allUnits: false, employeeId: scenario.outside.id } },
    } });
    await db.employeeContract.create({ data: { companyId, employeeId: scenario.outside.id, warehouseId: otherWarehouse.id, manages: true } });
    const balance = async () => (await db.stock.findUniqueOrThrow({ where: { companyId_warehouseId_lotId: {
      companyId, warehouseId: otherWarehouse.id, lotId: scenario.hidden.lot.id,
    } } })).quantity;
    const login = async (tab: Page, email: string, password: string) => {
      await tab.goto("/login");
      await tab.getByLabel("E-mail").fill(email);
      await tab.getByLabel("Senha", { exact: true }).fill(password);
      await tab.getByRole("button", { name: "Entrar", exact: true }).click();
      await expect(tab).toHaveURL(/\/tsa$/);
    };
    await login(page, admin.email, secret);
    await page.goto(`/tsa/colaboradores?edit=${scenario.worker.id}`);
    await page.getByRole("checkbox", { name: `${otherWarehouse.contractNumber} · ${scenario.outsideUnit.name}`, exact: true }).check();
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page).toHaveURL(/\/colaboradores$/);
    const member = page.getByRole("row").filter({ hasText: scenario.worker.name });
    await expect(member).toContainText(otherWarehouse.contractNumber!);
    await expect(member).toContainText(scenario.warehouse.contractNumber!);

    const worker = await second.newPage();
    await login(worker, scenario.employeeAccount.email, scenario.employeeAccount.password);
    await worker.goto("/tsa/minhas-solicitacoes?edit=novo");
    await expect(worker.getByLabel("Contrato")).toHaveValue("");
    await expect(worker.getByLabel("Contrato").locator(`option[value="${siblingWarehouse.id}"]`)).toHaveCount(0);
    await worker.getByLabel("Contrato").selectOption(otherWarehouse.id);
    await worker.locator(`input[name=equipment][value="${scenario.hidden.item.id}"]`).check();
    await worker.getByLabel("Quantidade").fill("1");
    const reason = `Pedido no contrato alternativo ${scenario.tag}`;
    await worker.getByLabel("Motivo").fill(reason);
    await worker.getByRole("button", { name: "Enviar solicitação" }).click();
    await expect(worker.getByText("Solicitação enviada.")).toBeVisible();
    const request = await db.equipmentRequest.findFirstOrThrow({ where: { companyId, reason } });
    expect(request).toMatchObject({ employeeId: scenario.worker.id, unitId: scenario.outsideUnit.id,
      contractId: otherWarehouse.id, status: "WAITING_DELIVERY" });

    await page.locator(".sidebar").getByRole("button", { name: "Sair" }).click();
    await login(page, scenario.supervisor.email, scenario.supervisor.password);
    await page.goto("/tsa/colaboradores");
    // O cadastro foi salvo pelo formulário, que grava o nome em caixa alta.
    await expect(page.getByText(scenario.worker.name.toLocaleUpperCase("pt-BR"), { exact: true })).toBeVisible();
    expect((await page.request.get(`/tsa/entregas?solicitacao=${request.id}`)).status()).toBe(404);
    await page.locator(".sidebar").getByRole("button", { name: "Sair" }).click();
    await login(page, alternateLead.email, secret);
    await page.goto("/tsa/colaboradores");
    // O cadastro foi salvo pelo formulário, que grava o nome em caixa alta.
    await expect(page.getByText(scenario.worker.name.toLocaleUpperCase("pt-BR"), { exact: true })).toBeVisible();
    const initialBalance = await balance();
    await page.goto(`/tsa/entregas?solicitacao=${request.id}`);
    await expect(page.getByLabel("Número do contrato")).toHaveValue(otherWarehouse.id);
    await page.getByRole("button", { name: "Confirmar entrega" }).click();
    await expect(page.getByText("Entrega registrada e saldo atualizado.")).toBeVisible();
    const result = await db.equipmentRequest.findUniqueOrThrow({
      where: { companyId_id: { companyId, id: request.id } }, include: { delivery: true },
    });
    expect(result.delivery?.warehouseId).toBe(otherWarehouse.id);
    expect(await balance()).toBe(initialBalance - 1);
    await worker.goto("/tsa/meus-epis");
    await expect(worker.getByRole("article").filter({ hasText: scenario.hidden.item.name })).toContainText(otherWarehouse.contractNumber!);

    const pending = await db.equipmentRequest.create({ data: {
      companyId, id: randomUUID(), employeeId: scenario.worker.id, unitId: scenario.unit.id,
      contractId: scenario.warehouse.id, equipmentId: scenario.hidden.item.id, quantity: 1,
      reason: `Teste de encaminhamento entre contratos ${scenario.tag}`, status: "WAITING_DELIVERY",
    } });
    await page.locator(".sidebar").getByRole("button", { name: "Sair" }).click();
    await login(page, admin.email, secret);
    await page.goto("/tsa/solicitacoes?fila=falta-estoque");
    const card = page.getByRole("article").filter({ hasText: pending.reason });
    await card.getByText("Ver detalhes").click();
    await card.getByLabel("Contrato de destino").selectOption(otherWarehouse.id);
    await card.getByRole("button", { name: "Encaminhar pedido" }).click();
    await expect.poll(async () => (await db.equipmentRequest.findUnique({
      where: { companyId_id: { companyId, id: pending.id } },
    }))?.contractId).toBe(otherWarehouse.id);
    const ro = await db.userScope.findUniqueOrThrow({
      where: { companyId_userId: { companyId, userId: scenario.supervisor.id } },
    });
    await db.employeeContract.createMany({ data: [
      { companyId, employeeId: ro.employeeId!, warehouseId: otherWarehouse.id, manages: true },
      { companyId, employeeId: ro.employeeId!, warehouseId: siblingWarehouse.id, manages: false },
    ] });
    await page.locator(".sidebar").getByRole("button", { name: "Sair" }).click();
    await login(page, scenario.supervisor.email, scenario.supervisor.password);
    await page.goto("/tsa/contratos");
    const contracts = page.getByRole("table").first();
    await expect(contracts).toContainText(scenario.warehouse.contractNumber!);
    await expect(contracts).toContainText(otherWarehouse.contractNumber!);
    await expect(contracts).not.toContainText(siblingWarehouse.contractNumber!);
    await page.goto("/tsa/minhas-solicitacoes?edit=novo");
    await expect(page.getByLabel("Contrato").locator(`option[value="${siblingWarehouse.id}"]`)).toHaveCount(1);
    await page.goto("/tsa/solicitacoes?status=WAITING_DELIVERY");
    await expect(page.getByRole("article").filter({ hasText: pending.reason })).toBeVisible();
  } finally {
    await second.close();
    await db.$disconnect();
  }
});
