import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { plusDays, todayInBrazil } from "../lib/equipment";
import { seedScenario, testDb } from "./fixtures";

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/tsa$/, { timeout: 15_000 });
}

const logout = (page: Page) => page.locator(".sidebar").getByRole("button", { name: "Sair" }).click();
test("entregas anteriores contam como em uso, sem conferência, e os registros ficam como estavam", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const companyId = "tsa";
    const s = await seedScenario(db);
    const today = todayInBrazil();
    const older = { companyId, id: randomUUID() };
    const newer = { companyId, id: randomUUID() };
    // Entrega antiga confirmada e ficha de papel do mesmo item: as duas eram "a conferir" antes.
    await db.delivery.create({ data: { ...older, employeeId: s.worker.id, equipmentId: s.uniform.item.id, warehouseId: s.warehouse.id,
      lotId: s.uniform.lot.id, actorId: s.operator.id, quantity: 2, trackedUsage: false, deliveredAt: plusDays(today, -20),
      receipt: { create: { actorId: s.employeeAccount.id } } } });
    await db.delivery.create({ data: { ...newer, employeeId: s.worker.id, equipmentId: s.uniform.item.id, historicalContractId: s.warehouse.id,
      contractNumber: s.warehouse.contractNumber, actorId: s.operator.id, quantity: 1, trackedUsage: false, deliveredAt: plusDays(today, -5),
      receipt: { create: { actorId: s.operator.id, historical: true } } } });
    await db.expectedItem.create({ data: { companyId, unitId: s.unit.id, equipmentId: s.uniform.item.id, quantity: 3 } });
    const originals = await db.delivery.findMany({ where: { id: { in: [older.id, newer.id] } }, include: { receipt: true }, orderBy: { deliveredAt: "asc" } });
    const member = page.locator(".team-member").filter({ hasText: s.worker.name });

    // O gestor vê as 3 unidades em uso, sem falta, sem "a conferir" e sem link de conferência.
    await login(page, s.manager.email, s.manager.password);
    await expect(page.getByText("Unidades a conferir")).toHaveCount(0);
    await page.goto("/tsa/colaboradores?pendencia=faltantes");
    await expect(member).toHaveCount(0);
    await page.goto("/tsa/colaboradores");
    await member.locator(":scope > summary").click();
    await expect(member.locator(":scope > summary")).toContainText("3 Em uso");
    await expect(member.locator(":scope > summary")).not.toContainText("A conferir");
    await member.getByRole("tab", { name: "Itens esperados" }).click();
    await expect(member.getByRole("row").filter({ hasText: s.uniform.item.name })).toContainText("Em uso");
    await expect(page.getByRole("option", { name: "Registros anteriores a conferir" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Conferir EPIs|Conferir itens/ })).toHaveCount(0);
    await page.goto(`/tsa/colaboradores?conferir=${s.worker.id}`);
    await expect(page.getByRole("heading", { name: "Conferência de EPIs" })).toHaveCount(0);
    await logout(page);

    // O colaborador vê os itens em uso, sem a seção "a conferir" e sem falta.
    await login(page, s.employeeAccount.email, s.employeeAccount.password);
    await expect(page.getByText("Unidades a conferir")).toHaveCount(0);
    await page.goto("/tsa/meus-epis");
    await expect.poll(async () => (await page.getByRole("region", { name: "Itens em uso" }).locator("article dl > div:first-child dd").allInnerTexts())
      .reduce((sum, value) => sum + Number(value), 0)).toBe(3);
    await expect(page.locator("#itens-a-conferir")).toHaveCount(0);
    await expect(page.getByText(/Faltam \d+ un\./)).toHaveCount(0);

    // Nada foi gravado nas entregas.
    const updated = await db.delivery.findMany({ where: { id: { in: [older.id, newer.id] } }, include: { receipt: true }, orderBy: { deliveredAt: "asc" } });
    expect(updated).toEqual(originals);
  } finally { await db.$disconnect(); }
});

test("item aguardando confirmação tem só Confirmar e Não confirmar, e Não confirmar registra o motivo", async ({ page }) => {
  test.setTimeout(60_000);
  const db = testDb();
  try {
    const companyId = "tsa";
    const s = await seedScenario(db);
    const pendingId = randomUUID();
    await db.delivery.create({ data: { companyId, id: pendingId, employeeId: s.worker.id, equipmentId: s.uniform.item.id, warehouseId: s.warehouse.id,
      lotId: s.uniform.lot.id, actorId: s.operator.id, quantity: 1, deliveredAt: todayInBrazil() } });
    await login(page, s.employeeAccount.email, s.employeeAccount.password);
    await page.goto("/tsa/meus-epis");
    const card = page.locator(`[id="entrega-${pendingId}"]`);
    await expect(card.getByRole("button", { name: /Confirm(o que recebi|ar recebimento)/ })).toBeVisible();
    await expect(card.getByText("Problemas com este item")).toHaveCount(0);
    await expect(card.getByText("Mais opções")).toHaveCount(0);
    await card.getByText("Não confirmar", { exact: true }).click();
    await card.locator("select[name=retirementReason]").selectOption("OTHER");
    await card.getByLabel("O que aconteceu?").fill("Não recebi este item.");
    await card.getByRole("button", { name: "Não confirmar o recebimento" }).click();
    await expect(page.getByRole("status")).toContainText("Recebimento não confirmado");
    await expect(card).toHaveCount(0);
    await expect(page.locator(".personal-retired-card").filter({ hasText: s.uniform.item.name })).toBeVisible();
    const saved = await db.delivery.findUniqueOrThrow({ where: { companyId_id: { companyId, id: pendingId } }, include: { receipt: true, retirements: true } });
    expect(saved.receipt).toBeNull();
    // "Não confirmar" vale para a entrega inteira.
    expect(saved.retiredQuantity).toBe(1);
    expect(saved.retirements).toHaveLength(1);
    expect(saved.retirements[0]).toMatchObject({ reason: "OTHER", note: "Não recebi este item.", quantity: 1 });
  } finally { await db.$disconnect(); }
});

test("encerramento administrativo libera contrato, preserva recebimento sem assinatura e bloqueia contrato encerrado", async ({ page }) => {
  test.setTimeout(75_000);
  const db = testDb();
  try {
    const companyId = "tsa";
    const s = await seedScenario(db);
    const contract = await db.warehouse.create({ data: { companyId, unitId: s.unit.id, name: `Contrato desmobilizado ${s.tag}`, contractNumber: `DESM-${s.tag}` } });
    const person = await db.employee.create({ data: { companyId, unitId: s.unit.id, contractId: contract.id,
      name: `Pessoa desligada ${s.tag}`, jobTitle: "Operação", registration: `DES-${s.tag}`, active: false } });
    await db.stock.create({ data: { companyId, warehouseId: contract.id, lotId: s.uniform.lot.id, quantity: 0 } });
    const key = { companyId, id: randomUUID() };
    await db.delivery.create({ data: { ...key, employeeId: person.id, equipmentId: s.uniform.item.id, warehouseId: contract.id,
      lotId: s.uniform.lot.id, actorId: s.operator.id, quantity: 1, deliveredAt: todayInBrazil() } });
    const stockBefore = await db.stock.findMany({ where: { companyId, lotId: s.uniform.lot.id }, orderBy: { warehouseId: "asc" } });
    await login(page, s.manager.email, s.manager.password);
    const closing = `/tsa/estoque?acao=encerrar&contrato=${contract.id}`;
    await page.goto(closing);
    const dialog = page.getByRole("dialog", { name: "Encerrar contrato" });
    await expect(dialog).toContainText("encerre o recebimento administrativamente no Histórico");
    await expect(dialog.getByRole("button", { name: "Confirmar encerramento" })).toHaveCount(0);
    await dialog.getByRole("link", { name: "Consultar recebimentos do contrato" }).click();
    const row = page.getByRole("row").filter({ hasText: person.name });
    await row.getByText("Encerrar recebimento", { exact: true }).click();
    await row.getByRole("combobox", { name: "Motivo" }).selectOption("desligamento");
    await row.getByRole("button", { name: "Encerrar administrativamente" }).click();
    await expect(row).toHaveCount(0);
    const recorded = await db.delivery.findUniqueOrThrow({ where: { companyId_id: key }, include: { receipt: true, movements: true, returns: true } });
    expect(recorded).toMatchObject({ receiptClosureReason: "desligamento", receipt: null, movements: [], returns: [], actorId: s.operator.id, quantity: 1 });
    const event = await db.equipmentEvent.findFirstOrThrow({ where: { companyId, subjectId: key.id, kind: "RECEIPT_CLOSED_ADMINISTRATIVELY" } });
    expect(event.actorId).toBe(s.manager.id);
    expect(JSON.parse(event.note!)).toMatchObject({ reason: "desligamento", employeeId: person.id, quantity: 1 });
    expect(await db.stock.findMany({ where: { companyId, lotId: s.uniform.lot.id }, orderBy: { warehouseId: "asc" } })).toEqual(stockBefore);
    await page.goto(`/tsa/entregas?q=${encodeURIComponent(person.registration)}`);
    await expect(page.getByRole("row").filter({ hasText: person.name })).toContainText("Encerrado administrativamente — recebimento não confirmado");
    await page.goto(closing);
    await page.getByRole("button", { name: "Confirmar encerramento" }).click();
    await expect(page.getByText("Contrato encerrado.", { exact: true })).toBeVisible();
    expect(await db.warehouse.findUnique({ where: { companyId_id: { companyId, id: contract.id } } })).toMatchObject({ active: false });

    // Operações normais exigem contrato ativo.
    await page.goto(`/tsa/estoque?acao=transferencias&contrato=${s.warehouse.id}`);
    await page.getByRole("combobox", { name: "Contrato de origem", exact: true }).selectOption(s.warehouse.id);
    await page.getByRole("combobox", { name: "Item", exact: true }).selectOption(s.uniform.item.id);
    await page.getByLabel("Quantidade").fill("1");
    const destination = page.getByRole("combobox", { name: "Contrato de destino", exact: true });
    expect(await destination.locator(`option[value="${contract.id}"]`).count()).toBe(0);
    await destination.evaluate((select, id) => select.append(new Option("Contrato encerrado", id)), contract.id);
    await destination.selectOption(contract.id);
    await page.getByRole("button", { name: "Registrar transferência" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "não estão disponíveis" })).toBeVisible();
    expect((await page.request.get(`/tsa/estoque?acao=encerrar&contrato=${contract.id}`)).status()).toBe(404);
    expect(await db.stockTransfer.count({ where: { companyId, destinationId: contract.id } })).toBe(0);
  } finally { await db.$disconnect(); }
});

test("remover a última responsabilidade operacional afeta só a empresa e não concede portal sem vínculo", async ({ page }) => {
  test.setTimeout(75_000);
  const db = testDb();
  try {
    const companyId = "tsa";
    const s = await seedScenario(db);
    const lynxUnit = await db.unit.create({ data: { companyId: "lynx", name: `Lynx ${s.tag}` } });
    await db.userScope.create({ data: { companyId: "lynx", userId: s.supervisor.id, name: `Estoque Lynx ${s.tag}`, role: "WAREHOUSE",
      allUnits: false, units: { create: { unitId: lynxUnit.id } } } });
    const lynxBefore = await db.userScope.findUniqueOrThrow({ where: { companyId_userId: { companyId: "lynx", userId: s.supervisor.id } }, include: { units: true } });
    const ro = await db.userScope.findUniqueOrThrow({ where: { companyId_userId: { companyId, userId: s.supervisor.id } } });

    // R.O. sem contrato de trabalho: vínculo apenas de responsabilidade.
    const onlyManager = await db.employee.create({ data: { companyId, unitId: s.unit.id, name: `R.O. terceirizado ${s.tag}`,
      registration: `ROT-${s.tag}`, jobTitle: "Supervisão", contractorCompany: "LUK",
      contractLinks: { create: { warehouseId: s.warehouse.id, manages: true } } } });
    const account = await db.user.create({ data: { email: `rot-${s.tag}@example.test`, passwordHash: s.employeeAccount.passwordHash,
      scopes: { create: { companyId, name: onlyManager.name, role: "SUPERVISOR", allUnits: false, employeeId: onlyManager.id } } } });

    await login(page, s.manager.email, s.manager.password);
    for (const employeeId of [ro.employeeId!, onlyManager.id]) {
      await page.goto(`/tsa/colaboradores?encarregado=${employeeId}`);
      await expect(page.getByText("Outras empresas não são alteradas.")).toBeVisible();
      await page.locator('input[name="managedContract"]').uncheck();
      await page.getByRole("button", { name: "Salvar responsabilidade" }).click();
      // Com o acesso desativado, a tela deixa de oferecer a responsabilidade e orienta a revisão do perfil.
      await expect(employeeId === onlyManager.id ? page.getByText("Revise o perfil desta pessoa em Acessos e perfis.") :
        page.getByRole("status")).toHaveText(employeeId === onlyManager.id ? "Revise o perfil desta pessoa em Acessos e perfis." : "Alterações salvas.");
    }

    // Pessoa com contrato de trabalho continua como colaboradora nesta empresa.
    expect(await db.userScope.findUniqueOrThrow({ where: { companyId_userId: { companyId, userId: s.supervisor.id } } }))
      .toMatchObject({ role: "EMPLOYEE", active: true, employeeId: ro.employeeId });
    expect(await db.userScope.findUniqueOrThrow({ where: { companyId_userId: { companyId: "lynx", userId: s.supervisor.id } }, include: { units: true } }))
      .toEqual(lynxBefore);
    expect(await db.user.findUnique({ where: { id: s.supervisor.id } })).toBeTruthy();
    expect(await db.employeeContract.findUniqueOrThrow({ where: { companyId_employeeId_warehouseId: { companyId, employeeId: ro.employeeId!, warehouseId: s.warehouse.id } } }))
      .toMatchObject({ manages: false });

    // Sem vínculo ativo de colaborador, o acesso nesta empresa fica desativado, sem excluir conta ou histórico.
    expect(await db.userScope.findUniqueOrThrow({ where: { companyId_userId: { companyId, userId: account.id } } }))
      .toMatchObject({ role: "EMPLOYEE", active: false, employeeId: onlyManager.id });
    const events = await db.equipmentEvent.findMany({ where: { companyId, subjectId: { in: [ro.employeeId!, onlyManager.id] }, kind: "ACCESS_CHANGED" } });
    expect(events.map((event) => JSON.parse(event.note!))).toEqual(expect.arrayContaining([
      expect.objectContaining({ userId: s.supervisor.id, before: "SUPERVISOR", after: "EMPLOYEE" }),
      expect.objectContaining({ userId: account.id, before: "SUPERVISOR", after: "EMPLOYEE", accessActive: false, reason: "sem-vinculo-ativo-de-colaborador" }),
    ]));
    expect(await db.equipmentEvent.count({ where: { companyId, subjectId: { in: [ro.employeeId!, onlyManager.id] }, kind: "OPERATIONAL_RESPONSIBILITY_CHANGED" } })).toBe(2);
    await logout(page);
    await login(page, s.supervisor.email, s.supervisor.password);
    await page.goto("/tsa/meus-epis");
    await expect(page.getByRole("heading", { name: "Meus EPIs", level: 1 })).toBeVisible();
  } finally { await db.$disconnect(); }
});
