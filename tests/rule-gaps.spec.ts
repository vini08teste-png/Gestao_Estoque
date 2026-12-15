import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { seedScenario, testDb } from "./fixtures";
import { inputDay, plusDays, todayInBrazil } from "../lib/equipment";

const companyId = "tsa";

async function login(page: Page, account: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(account.email);
  await page.getByLabel("Senha", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/tsa$/, { timeout: 15_000 });
}

async function logout(page: Page) {
  await page.locator(".sidebar").getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

/** Tira as travas do navegador (min, max, disabled, pattern) para provar que o servidor também recusa. */
async function unlock(page: Page, selector: string) {
  await page.locator(selector).evaluate((input: HTMLInputElement) => {
    input.removeAttribute("min"); input.removeAttribute("max"); input.removeAttribute("pattern"); input.disabled = false;
  });
}

test("entrada: não aceita item com CA vencido nem material já vencido", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const expired = s.scarce.item;
    await db.equipment.update({ where: { companyId_id: { companyId, id: expired.id } },
      data: { category: "EPI", certificate: "50505", caExpiresAt: plusDays(todayInBrazil(), -3) } });
    await login(page, s.operator);
    await page.goto(`/tsa/estoque?acao=entrada&contrato=${s.warehouse.id}`);
    const item = page.getByRole("combobox", { name: "Item", exact: true });
    await expect(item.locator(`option[value="${expired.id}"]`)).toBeDisabled();
    await expect(item.locator(`option[value="${expired.id}"]`)).toContainText("CA vencido em");
    await expect(page.getByText(/bloqueados?: não é permitido comprar EPI com CA vencido/)).toBeVisible();

    // Servidor: forçando a escolha do item com CA vencido.
    await item.evaluate((select: HTMLSelectElement, id) => {
      const option = select.querySelector<HTMLOptionElement>(`option[value="${id}"]`)!;
      option.disabled = false; select.value = id;
    }, expired.id);
    await page.getByLabel("Quantidade").fill("2");
    await page.getByRole("button", { name: "Salvar e continuar" }).click();
    await expect(page.locator("p[role=alert]")).toContainText("CA vencido");
    expect(await db.equipmentLot.count({ where: { companyId, equipmentId: expired.id, code: { startsWith: "@ESTOQUE:" } } })).toBe(0);

    // Validade do produto no passado: a tela limita e o servidor recusa.
    await page.goto(`/tsa/estoque?acao=entrada&contrato=${s.warehouse.id}`);
    await item.selectOption(s.uniform.item.id);
    await page.getByLabel("Quantidade").fill("2");
    const expiry = page.getByLabel("Validade do produto (opcional)");
    await expect(expiry).toHaveAttribute("min", inputDay(todayInBrazil()));
    await unlock(page, 'input[name="expiresAt"]');
    await expiry.fill(inputDay(plusDays(todayInBrazil(), -1)));
    await page.getByRole("button", { name: "Salvar e continuar" }).click();
    await expect(page.locator("p[role=alert]")).toContainText("A validade do produto já passou");
    expect(await db.equipmentLot.count({ where: { companyId, equipmentId: s.uniform.item.id, expiresAt: { not: null } } })).toBe(0);
  } finally { await db.$disconnect(); }
});

test("pedido: até 10 unidades e um pedido aberto por item e contrato", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    await login(page, s.employeeAccount);
    const send = async (quantity: string, reason: string) => {
      await page.goto(`/tsa/minhas-solicitacoes?edit=novo&item=${s.uniform.item.id}`);
      await expect(page.locator(`input[name=equipment][value="${s.uniform.item.id}"]`)).toBeChecked();
      await page.getByLabel("Quantidade").fill(quantity);
      await page.getByLabel("Motivo").fill(reason);
      await page.getByRole("button", { name: "Enviar solicitação" }).click();
    };

    // 11 unidades: o navegador barra; sem a trava, o servidor recusa.
    await page.goto(`/tsa/minhas-solicitacoes?edit=novo&item=${s.uniform.item.id}`);
    const quantity = page.getByLabel("Quantidade");
    await expect(quantity).toHaveAttribute("max", "10");
    await expect(page.getByText("Até 10 unidades por pedido.")).toBeVisible();
    await quantity.fill("11");
    expect(await quantity.evaluate((input: HTMLInputElement) => input.validity.rangeOverflow)).toBe(true);
    await unlock(page, 'input[name="quantity"]');
    await page.getByLabel("Motivo").fill("Pedido grande demais");
    await page.getByRole("button", { name: "Enviar solicitação" }).click();
    await expect(page.locator("form").getByRole("alert")).toContainText("de 1 a 10");
    expect(await db.equipmentRequest.count({ where: { companyId, employeeId: s.worker.id, reason: "Pedido grande demais" } })).toBe(0);

    // Primeiro pedido passa; o segundo do mesmo item e contrato é recusado.
    await send("2", "Primeiro pedido do item");
    await expect(page).toHaveURL(/minhas-solicitacoes/);
    await expect.poll(() => db.equipmentRequest.count({ where: { companyId, employeeId: s.worker.id, reason: "Primeiro pedido do item" } })).toBe(1);
    await send("1", "Pedido repetido do item");
    await expect(page.locator("form").getByRole("alert")).toContainText("Você já tem um pedido aberto deste item neste contrato");
    expect(await db.equipmentRequest.count({ where: { companyId, employeeId: s.worker.id, reason: "Pedido repetido do item" } })).toBe(0);

    // Cancelado o primeiro, um novo pedido do mesmo item volta a ser aceito.
    await db.equipmentRequest.updateMany({ where: { companyId, employeeId: s.worker.id, reason: "Primeiro pedido do item" }, data: { status: "CANCELLED" } });
    await send("1", "Novo pedido após cancelar");
    await expect.poll(() => db.equipmentRequest.count({ where: { companyId, employeeId: s.worker.id, reason: "Novo pedido após cancelar" } })).toBe(1);
  } finally { await db.$disconnect(); }
});

test("entrega com baixa: data de até 30 dias atrás", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    await login(page, s.operator);
    await page.goto("/tsa/entregas?edit=novo");
    await page.getByLabel("Colaborador").selectOption(s.worker.id);
    await page.getByLabel("Número do contrato", { exact: true }).selectOption(s.warehouse.id);
    await page.getByLabel("Item", { exact: true }).selectOption(s.uniform.item.id);
    const date = page.getByLabel("Data da entrega");
    await expect(date).toHaveAttribute("min", inputDay(plusDays(todayInBrazil(), -30)));
    await expect(page.getByText(/Até 30 dias atrás/)).toBeVisible();
    await unlock(page, 'input[name="deliveredAt"]');
    await date.fill(inputDay(plusDays(todayInBrazil(), -45)));
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.locator("p[role=alert]")).toContainText("até 30 dias atrás");
    expect(await db.delivery.count({ where: { companyId, employeeId: s.worker.id, equipmentId: s.uniform.item.id } })).toBe(0);

    await date.fill(inputDay(plusDays(todayInBrazil(), -10)));
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.getByText("Entrega registrada e saldo atualizado.")).toBeVisible();
    expect(await db.delivery.count({ where: { companyId, employeeId: s.worker.id, equipmentId: s.uniform.item.id } })).toBe(1);
  } finally { await db.$disconnect(); }
});

test("EPI de uso individual não volta ao estoque na troca (tela e servidor)", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const oldItem = await db.equipment.create({ data: { companyId, name: `Protetor auricular ${s.tag}`, category: "EPI", makerModel: "Teste", notes: "" } });
    const oldLot = await db.equipmentLot.create({ data: { companyId, equipmentId: oldItem.id, code: `IND-${s.tag}` } });
    const key = { companyId, warehouseId: s.warehouse.id, lotId: oldLot.id };
    await db.stock.create({ data: { ...key, quantity: 3 } });
    const original = await db.delivery.create({ data: { ...key, id: randomUUID(), employeeId: s.worker.id, actorId: s.operator.id,
      equipmentId: oldItem.id, quantity: 2, deliveredAt: plusDays(todayInBrazil(), -20), receipt: { create: { actorId: s.employeeAccount.id } } } });
    await db.stockMovement.create({ data: { ...key, delta: -2, actorId: s.operator.id, deliveryId: original.id } });
    const request = await db.equipmentRequest.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, unitId: s.unit.id,
      equipmentId: s.uniform.item.id, quantity: 1, reason: "Troca do protetor.", status: "WAITING_DELIVERY", replacementForId: original.id } });
    await login(page, s.operator);
    await page.goto(`/tsa/entregas?solicitacao=${request.id}`);
    await page.getByLabel("Data da devolução").fill(inputDay(todayInBrazil()));
    const apto = page.getByLabel(/Apto para reutilização/);
    await expect(apto).toBeDisabled();
    await expect(page.getByText("Este EPI é de uso individual e não volta ao estoque.", { exact: false })).toBeVisible();

    await apto.evaluate((input: HTMLInputElement) => { input.disabled = false; input.checked = true; });
    await page.getByRole("button", { name: "Confirmar entrega" }).click();
    await expect(page.locator("p[role=alert]")).toContainText("uso individual");
    expect((await db.stock.findUniqueOrThrow({ where: { companyId_warehouseId_lotId: key } })).quantity).toBe(3);
    expect((await db.equipmentRequest.findUniqueOrThrow({ where: { companyId_id: { companyId, id: request.id } } })).status).toBe("WAITING_DELIVERY");

    // Marcado como reutilizável no cadastro, a opção volta a valer.
    await db.equipment.update({ where: { companyId_id: { companyId, id: oldItem.id } }, data: { reusable: true } });
    await page.goto(`/tsa/entregas?solicitacao=${request.id}`);
    await expect(page.getByLabel(/Apto para reutilização/)).toBeEnabled();
  } finally { await db.$disconnect(); }
});

test("cadastro de item: CA só com números e avisos de CA vencido e repetido", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    // CA único por execução: o aviso de "CA repetido" aponta para o item deste cenário.
    const taken = String(Date.now() % 100_000_000).padStart(8, "1");
    await db.equipment.update({ where: { companyId_id: { companyId, id: s.scarce.item.id } },
      data: { category: "EPI", certificate: taken, caExpiresAt: plusDays(todayInBrazil(), 300) } });
    await login(page, s.manager);
    const open = async () => {
      await page.goto("/tsa/epis?edit=novo");
      await page.getByRole("combobox", { name: "Tipo de item" }).selectOption("EPI");
    };
    await open();
    const ca = page.getByLabel("CA", { exact: true });
    await ca.fill(`CA ${taken.slice(0, 2)}.${taken.slice(2)}`);
    await ca.blur();
    await expect(ca).toHaveValue(taken);
    await expect(page.getByRole("note").filter({ hasText: `O CA ${taken} já está no item ${s.scarce.item.name}` })).toBeVisible();
    await page.getByLabel("Validade do CA").fill(inputDay(plusDays(todayInBrazil(), -5)));
    await expect(page.getByRole("note").filter({ hasText: "CA vencido em" })).toBeVisible();
    await expect(page.getByLabel(/Pode voltar ao estoque quando devolvido/)).not.toBeChecked();

    // Os avisos não impedem o cadastro; o CA é gravado só com números e a marcação de reutilizável é salva.
    const name = `Capacete de teste ${s.tag}`;
    await page.getByLabel("Validade do CA").fill(inputDay(plusDays(todayInBrazil(), 200)));
    await ca.fill("CA 12.345");
    await page.getByLabel("Nome do item").fill(name);
    await page.getByLabel("Fabricante e modelo").fill("Modelo de teste");
    await page.getByLabel(/Pode voltar ao estoque quando devolvido/).check();
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect.poll(() => db.equipment.count({ where: { companyId, name: name.toLocaleUpperCase("pt-BR") } })).toBe(1);
    expect(await db.equipment.findFirstOrThrow({ where: { companyId, name: name.toLocaleUpperCase("pt-BR") } }))
      .toMatchObject({ certificate: "12345", reusable: true });

    // Letras no CA: recusado no servidor mesmo sem a trava do navegador.
    await open();
    await unlock(page, 'input[name="certificate"]');
    await ca.evaluate((input: HTMLInputElement) => { input.value = "ABC123"; });
    await page.getByLabel("Validade do CA").fill(inputDay(plusDays(todayInBrazil(), 200)));
    await page.getByLabel("Nome do item").fill(`Item com letras ${s.tag}`);
    await page.getByLabel("Fabricante e modelo").fill("Modelo de teste");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.locator("p[role=alert]")).toContainText("use somente números");
    expect(await db.equipment.count({ where: { companyId, name: `Item com letras ${s.tag}`.toLocaleUpperCase("pt-BR") } })).toBe(0);
  } finally { await db.$disconnect(); }
});

test("identificar pedido fora da lista não oferece item com CA vencido", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    await db.equipment.update({ where: { companyId_id: { companyId, id: s.scarce.item.id } },
      data: { category: "EPI", certificate: "60606", caExpiresAt: plusDays(todayInBrazil(), -2) } });
    const request = await db.equipmentRequest.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, unitId: s.unit.id,
      quantity: 1, status: "WAITING_CATALOG", requestedItem: `Item a identificar ${s.tag}`, reason: "Pedido fora da lista." } });
    await login(page, s.manager);
    await page.goto("/tsa/solicitacoes?fila=identificar");
    const card = page.getByRole("article").filter({ hasText: `Item a identificar ${s.tag}` });
    await card.getByText("Ver detalhes").click();
    const choice = card.getByLabel("Item correspondente");
    await expect(choice.locator(`option[value="${s.uniform.item.id}"]`)).toHaveCount(1);
    await expect(choice.locator(`option[value="${s.scarce.item.id}"]`)).toHaveCount(0);

    // Servidor: forçando o item com CA vencido.
    await choice.evaluate((select: HTMLSelectElement, id) => {
      const option = document.createElement("option"); option.value = id; select.append(option); select.value = id;
    }, s.scarce.item.id);
    await card.getByRole("button", { name: "Vincular ao catálogo" }).click();
    await expect(card.getByRole("alert")).toContainText("CA vencido");
    expect((await db.equipmentRequest.findUniqueOrThrow({ where: { companyId_id: { companyId, id: request.id } } })).status).toBe("WAITING_CATALOG");
    await logout(page);
  } finally { await db.$disconnect(); }
});
