import { expect, test, type Page } from "@playwright/test";
import { seedScenario, testDb } from "./fixtures";

const companyId = "tsa";

async function login(page: Page, account: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(account.email);
  await page.getByLabel("Senha", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/tsa$/, { timeout: 15_000 });
}

test("tamanhos: entrada por tamanho, medida do colaborador no pedido, falta do tamanho pedido e entrega do lote certo", async ({ page }) => {
  test.setTimeout(180_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const item = await db.equipment.create({ data: { companyId, name: `CAMISA COM GRADE ${s.tag}`, category: "UNIFORM", makerModel: "Modelo", notes: "", sizeGrid: "TOP" } });
    const sizes = async () => Object.fromEntries((await db.stock.findMany({ where: { companyId, warehouseId: s.warehouse.id, lot: { equipmentId: item.id } },
      select: { quantity: true, lot: { select: { size: true } } } })).map(({ quantity, lot }) => [lot.size, quantity]));

    // Entrada: uma quantidade por tamanho; cada tamanho vira um lote.
    await login(page, s.operator);
    await page.goto(`/tsa/estoque?acao=entrada&contrato=${s.warehouse.id}&item=${item.id}`);
    await page.getByLabel("Quantidade do tamanho PP", { exact: true }).fill("3");
    await page.getByLabel("Quantidade do tamanho M", { exact: true }).fill("2");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page).toHaveURL(/entrada=1/);
    expect(await sizes()).toEqual({ PP: 3, M: 2 });

    // O colaborador informa a medida e ela vem no pedido.
    await page.context().clearCookies();
    await login(page, s.employeeAccount);
    await page.goto("/tsa/colaboradores");
    await page.locator("select[name=sizeTop]").selectOption("GG");
    await page.getByRole("button", { name: "Salvar medidas" }).click();
    await expect(page.getByRole("status")).toContainText("Alterações salvas");
    await page.goto(`/tsa/minhas-solicitacoes?edit=novo&item=${item.id}`);
    await expect(page.locator("select[name=size]")).toHaveValue("GG");
    await page.locator("input[name=quantity]").fill("1");
    await page.locator("textarea[name=reason]").fill("Camisa nova");
    await page.getByRole("button", { name: "Enviar solicitação" }).click();
    await expect(page).toHaveURL(/enviada=1/);
    const request = await db.equipmentRequest.findFirstOrThrow({ where: { companyId, employeeId: s.worker.id, equipmentId: item.id } });
    expect(request.size).toBe("GG");
    if (request.status !== "WAITING_DELIVERY") await db.equipmentRequest.update({ where: { companyId_id: { companyId, id: request.id } }, data: { status: "WAITING_DELIVERY" } });

    // Há 5 camisas, mas nenhuma GG: o pedido não fica "Disponível" e o estoque aponta o tamanho que falta.
    await page.context().clearCookies();
    await login(page, s.operator);
    await page.goto("/tsa/solicitacoes?status=aberto");
    const card = page.locator("article.request-card", { hasText: `CAMISA COM GRADE ${s.tag} · Tam. GG` });
    await expect(card).toContainText("Sem o tamanho GG");
    await page.goto(`/tsa/estoque?q=${encodeURIComponent(`GRADE ${s.tag}`)}`);
    const row = page.locator("tbody tr", { hasText: `CAMISA COM GRADE ${s.tag}` });
    await expect(row.locator(".size-stock li.zero")).toContainText("GG");
    await expect(row).toContainText("Pedido sem saldo: GG");
    await page.goto(`/tsa/relatorios?tipo=compras&contrato=${s.warehouse.id}`);
    await expect(page.locator(".report-table")).toContainText(`CAMISA COM GRADE ${s.tag} · Tam. GG`);

    // Chega GG: o atendimento tira do lote GG.
    await page.goto(`/tsa/estoque?acao=entrada&contrato=${s.warehouse.id}&item=${item.id}`);
    await page.getByLabel("Quantidade do tamanho GG", { exact: true }).fill("1");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page).toHaveURL(/entrada=1/);
    await page.goto(`/tsa/entregas?solicitacao=${request.id}`);
    await expect(page.locator(".delivery-summary")).toContainText("Tam. GG");
    await page.getByRole("button", { name: "Confirmar entrega" }).click();
    await expect(page).toHaveURL(/registrada=1/);
    const delivery = await db.delivery.findFirstOrThrow({ where: { companyId, requestId: request.id }, include: { stock: { include: { lot: true } } } });
    expect(delivery.size).toBe("GG");
    expect(delivery.stock?.lot.size).toBe("GG");
    expect(await sizes()).toEqual({ PP: 3, M: 2, GG: 0 });

    // O colaborador vê o tamanho em Meus EPIs.
    await page.context().clearCookies();
    await login(page, s.employeeAccount);
    await page.goto("/tsa/meus-epis");
    const mine = page.locator("article.personal-equipment-card", { hasText: `CAMISA COM GRADE ${s.tag}` }).first();
    await expect(mine.locator(".size-badge")).toHaveText("Tam. GG");
  } finally { await db.$disconnect(); }
});
