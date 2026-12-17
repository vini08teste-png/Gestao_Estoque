import { createHash, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createAdmin, seedScenario, testDb } from "./fixtures";

const companyId = "tsa";

async function login(page: Page, account: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(account.email);
  await page.getByLabel("Senha", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/tsa$/, { timeout: 15_000 });
}

/** Imagem grande (como a de um celular), feita no navegador, em base64. */
const largeImage = (page: Page, color: string) => page.evaluate((fill) => {
  const canvas = document.createElement("canvas");
  canvas.width = 2400;
  canvas.height = 1800;
  const context = canvas.getContext("2d")!;
  context.fillStyle = fill;
  context.fillRect(0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png").split(",")[1];
}, color);

test("foto do item: arquivo ou imagem colada, reduzida, vista na lista e removida", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const admin = await createAdmin(db, companyId, s.tag);
    const item = s.uniform.item;
    await login(page, admin);

    // C · arquivo do celular ou do computador: a foto é reduzida antes de enviar.
    await page.goto(`/tsa/epis?edit=${item.id}`);
    await page.getByTestId("item-photo-file").setInputFiles({ name: "foto.png", mimeType: "image/png",
      buffer: Buffer.from(await largeImage(page, "#1f6f43"), "base64") });
    await expect(page.getByRole("img", { name: `Foto de ${item.name}` })).toBeVisible();
    const sent = await page.locator("input[name=itemPhoto]").evaluate((input: HTMLInputElement) => input.files?.[0]);
    expect(sent).toBeTruthy();
    await page.getByRole("button", { name: "Salvar e continuar" }).click();
    await expect(page.getByRole("status")).toHaveText("Alterações salvas.");
    const first = await db.equipmentPhoto.findUniqueOrThrow({ where: { companyId_equipmentId: { companyId, equipmentId: item.id } } });
    expect(first.mime).toBe("image/jpeg");
    expect(first.content.length).toBeLessThan(300 * 1024);

    // B · imagem copiada do Google e colada: substitui a foto anterior.
    await page.goto(`/tsa/epis?edit=${item.id}`);
    const pasted = await largeImage(page, "#2a4d8f");
    await page.getByRole("textbox", { name: "Colar a imagem copiada" }).evaluate((zone, data) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))], "copiada.png", { type: "image/png" }));
      zone.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    }, pasted);
    await expect(page.getByRole("button", { name: "Manter a foto atual" })).toBeVisible();
    // Colar o endereço em vez da imagem orienta a usar "Copiar imagem".
    await page.getByRole("textbox", { name: "Colar a imagem copiada" }).evaluate((zone) => {
      const transfer = new DataTransfer();
      transfer.setData("text/plain", "https://example.test/foto.jpg");
      zone.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    });
    await expect(page.locator(".item-photo").getByRole("alert")).toContainText("Copiar imagem");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page).toHaveURL(/\/tsa\/epis\?salvo=1$/);
    const second = await db.equipmentPhoto.findUniqueOrThrow({ where: { companyId_equipmentId: { companyId, equipmentId: item.id } } });
    expect(second.sha256).not.toBe(first.sha256);

    // Lista: miniatura carregada; a foto abre para quem é da empresa e não abre sem login nem em outra empresa.
    const thumb = page.getByRole("row").filter({ hasText: item.name }).getByRole("img", { name: `Foto de ${item.name}` });
    await thumb.scrollIntoViewIfNeeded();
    await expect.poll(() => thumb.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBe(800);
    const address = (await thumb.getAttribute("src"))!;
    expect(address).toContain(second.sha256.slice(0, 12));
    const photo = await page.request.get(address);
    expect(photo.status()).toBe(200);
    expect(photo.headers()["content-type"]).toBe("image/jpeg");
    const anonymous = await browser.newContext({ baseURL: new URL(page.url()).origin });
    expect((await anonymous.request.get(address)).status()).toBe(404);
    await anonymous.close();
    expect((await page.request.get(address.replace("/tsa/", "/lynx/"))).status()).toBe(404);

    // Remover a foto.
    await page.goto(`/tsa/epis?edit=${item.id}`);
    await page.getByRole("button", { name: "Remover foto" }).click();
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page).toHaveURL(/\/tsa\/epis\?salvo=1$/);
    expect(await db.equipmentPhoto.count({ where: { companyId, equipmentId: item.id } })).toBe(0);
    expect((await page.request.get(address)).status()).toBe(404);
  } finally {
    await db.$disconnect();
  }
});

test("catálogo de itens: só o colaborador vê, com foto, busca e pedido já com o item escolhido", async ({ page }) => {
  test.setTimeout(90_000);
  const db = testDb();
  try {
    const s = await seedScenario(db);
    const item = s.uniform.item;
    const content = Buffer.from("foto-de-teste");
    await db.equipmentPhoto.create({ data: { companyId, equipmentId: item.id, mime: "image/jpeg", content,
      sha256: createHash("sha256").update(content).digest("hex") } });
    await db.equipmentRequest.create({ data: { companyId, id: randomUUID(), employeeId: s.worker.id, unitId: s.unit.id, equipmentId: item.id,
      quantity: 1, reason: "Pedido com foto do item", status: "WAITING_DELIVERY" } });
    // Um EPI com CA e validade, para a busca por CA no pedido.
    const ca = String(700000 + Math.floor(Math.random() * 99999));
    await db.equipment.update({ where: { companyId_id: { companyId, id: s.scarce.item.id } },
      data: { category: "EPI", certificate: ca, caExpiresAt: new Date("2031-05-20T00:00:00Z") } });
    await login(page, s.employeeAccount);
    // Nos cartões de pedido, a foto do item fica no lugar do ícone.
    await page.goto("/tsa/minhas-solicitacoes");
    await expect(page.getByRole("article").filter({ hasText: item.name }).locator("img.request-item-photo").first())
      .toHaveAttribute("src", new RegExp(`/fotos-de-itens/tsa/${item.id}\\?v=`));
    await page.getByRole("navigation", { name: "Menu principal", exact: true }).getByRole("link", { name: "Catálogo de itens" }).click();
    await expect(page).toHaveURL(/\/tsa\/catalogo$/);
    await expect(page.getByRole("heading", { level: 1, name: "Catálogo de itens" })).toBeVisible();
    await page.getByRole("searchbox", { name: "Item, CA ou fabricante" }).fill(item.name);
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page).toHaveURL(/q=/);
    const card = page.getByRole("article", { name: item.name });
    await expect(card).toHaveCount(1);
    await expect(card.getByRole("img", { name: `Foto de ${item.name}` })).toHaveAttribute("src", new RegExp(`/fotos-de-itens/tsa/${item.id}\\?v=`));
    // A foto do catálogo não é link: o único link do cartão é "Solicitar".
    await expect(card.locator(".showcase-photo a")).toHaveCount(0);
    await card.getByRole("img", { name: `Foto de ${item.name}` }).click();
    await expect(page).toHaveURL(/\/tsa\/catalogo\?q=/);
    await card.getByRole("link", { name: `Solicitar ${item.name}` }).click();
    await expect(page).toHaveURL(/minhas-solicitacoes\?edit=novo&item=/);
    // O item vem escolhido e a lista fechada; "Trocar item" reabre a lista, que mostra CA e validade e busca pelo CA.
    const picker = page.getByRole("group", { name: "Item", exact: true });
    await expect(page.locator(`input[name=equipment][value="${item.id}"]`)).toBeChecked();
    await expect(picker.locator(".request-item-option")).toHaveCount(1);
    await picker.getByRole("button", { name: "Trocar item" }).click();
    await page.getByRole("searchbox", { name: "Buscar item" }).fill(`CA${ca}`);
    await expect(picker.getByRole("status")).toContainText("encontrado");
    const option = picker.locator(".request-item-option").filter({ hasText: s.scarce.item.name });
    await expect(option).toContainText(`CA ${ca}`);
    await expect(option).toContainText(/válido até \d{2}\/\d{2}\/2031/);
    await option.locator("input[name=equipment]").check();
    await expect(page.locator(`input[name=equipment][value="${s.scarce.item.id}"]`)).toBeChecked();
    await expect(picker.locator(".request-item-option")).toHaveCount(1);
    await expect(picker.getByRole("button", { name: "Trocar item" })).toBeVisible();
    // Gestão e estoque usam o Cadastro de itens; o catálogo é só do colaborador.
    await page.locator(".sidebar").getByRole("button", { name: "Sair" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await login(page, s.manager);
    await expect(page.getByRole("navigation", { name: "Menu principal", exact: true }).getByRole("link", { name: "Catálogo de itens" })).toHaveCount(0);
    expect((await page.request.get("/tsa/catalogo")).status()).toBe(404);
    // O gestor edita o item no Cadastro de itens.
    await page.goto("/tsa/epis");
    await page.getByRole("row").filter({ hasText: item.name }).getByRole("link", { name: "Editar", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Editar item" })).toBeVisible();
    const note = `Editado pelo gestor ${s.tag}`;
    await page.getByLabel("Observações").fill(note);
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect.poll(async () => (await db.equipment.findUniqueOrThrow({ where: { companyId_id: { companyId, id: item.id } } })).notes).toBe(note);
    // O operador de estoque cadastra itens novos, mas não edita os existentes.
    await page.locator(".sidebar").getByRole("button", { name: "Sair" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await login(page, s.operator);
    await page.goto("/tsa/epis");
    await expect(page.getByRole("link", { name: "Editar", exact: true })).toHaveCount(0);
    expect((await page.request.get(`/tsa/epis?edit=${item.id}`)).status()).toBe(404);
  } finally {
    await db.$disconnect();
  }
});
