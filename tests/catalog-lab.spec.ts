import { expect, test, type Page } from "@playwright/test";
import { seedScenario, testDb } from "./fixtures";

const catalog = "/teste-catalogo";
const imageSearch = "/api/teste-catalogo/imagens";

async function signIn(page: Page, account: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(account.email);
  await page.getByLabel("Senha", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/tsa$/);
}

test("laboratório de catálogo valida sessão, perfil, empresa e consulta de imagens", async ({ page }) => {
  const db = testDb();
  try {
    const scenario = await seedScenario(db);
    const url = `${imageSearch}?empresa=tsa&q=CA+13`;
    expect((await page.request.get(url)).status()).toBe(401);
    await page.goto(catalog);
    await expect(page).toHaveURL(/\/login/);

    await signIn(page, scenario.employeeAccount);
    expect((await page.request.get(url)).status()).toBe(403);
    const restricted = await page.goto(catalog);
    expect(restricted?.status()).toBe(404);

    await page.context().clearCookies();
    await signIn(page, scenario.operator);
    expect((await page.request.get(url.replace("tsa", "lynx"))).status()).toBe(403);
    expect((await page.request.get(`${imageSearch}?empresa=tsa&q=CA`)).status()).toBe(400);
    await page.goto(catalog);
    await expect(page.getByRole("heading", { name: "Teste de catálogo de itens" })).toBeVisible();
  } finally {
    await db.$disconnect();
  }
});

test("laboratório consulta o CA, pré-visualiza fotos e mantém o catálogo no navegador", async ({ page }) => {
  const db = testDb();
  try {
    const scenario = await seedScenario(db);
    await signIn(page, scenario.operator);
    const png = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 640;
      return canvas.toDataURL("image/png").split(",")[1];
    });
    const image = "https://images.example.test/catalog.png";
    await page.route(image, (route) => route.fulfill({ contentType: "image/png", body: Buffer.from(png, "base64") }));
    await page.route(`**${imageSearch}?*`, (route) => route.fulfill({ json: {
      provider: "Busca simulada",
      results: [{ image: "https://images.example.test/indisponivel.png", thumbnail: image, title: "Foto sugerida", source: "Fonte de teste", page: "" }],
    } }));
    await page.route("https://images.example.test/indisponivel.png", (route) => route.fulfill({ status: 404 }));
    await page.goto(catalog);
    const ca = page.getByLabel("Número do CA");
    const consult = page.getByRole("button", { name: "Consultar CA" });
    const save = page.getByRole("button", { name: "Salvar no catálogo de teste" });
    const itemName = page.getByLabel("Nome do item");
    const preview = page.getByRole("region", { name: /Prévia do item/ });
    const saved = page.getByRole("region", { name: "3 · Catálogo de teste" });

    await consult.click();
    await expect(page.getByRole("region", { name: "1 · Item pelo CA" }).getByRole("alert")).toContainText("Informe um número de CA válido");
    await ca.fill("00013");
    await consult.click();
    await expect(itemName).not.toHaveValue("");
    const localName = `ITEM DE TESTE ${scenario.tag.toUpperCase()}`;
    await itemName.fill(localName);
    await expect(save).toBeDisabled();

    await page.getByRole("button", { name: "Buscar fotos" }).click();
    await page.getByRole("button", { name: /Foto sugerida/ }).click();
    await preview.getByRole("img").scrollIntoViewIfNeeded();
    await expect(preview.getByRole("img")).toHaveAttribute("src", image);
    await expect(preview).toContainText("Busca automática");

    const paste = page.getByRole("textbox", { name: "Cole a imagem ou o endereço dela" });
    await paste.fill("http://images.example.test/catalog.png");
    await page.getByRole("button", { name: "Usar endereço colado" }).click();
    await expect(preview.getByRole("status")).toContainText("começando com https://");
    await paste.fill(image);
    await page.getByRole("button", { name: "Usar endereço colado" }).click();
    await expect(preview).toContainText("Google + colar");

    await page.getByLabel("Foto do item", { exact: true }).setInputFiles({
      name: "item.png", mimeType: "image/png", buffer: Buffer.from(png, "base64"),
    });
    const photo = preview.getByRole("img");
    await expect(photo).toHaveAttribute("src", /^data:image\/jpeg;base64,/);
    await photo.scrollIntoViewIfNeeded();
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(640);
    await save.click();
    await expect(saved.getByRole("article")).toHaveCount(1);
    await page.reload();
    await expect(saved.getByRole("article")).toContainText("CA 13");
    await expect(saved.getByRole("article")).toContainText("Foto enviada");
    await saved.getByRole("button", { name: "Tirar do teste" }).click();
    await expect(saved.getByRole("article")).toHaveCount(0);
    expect(await db.equipment.count({ where: { companyId: "tsa", name: localName } })).toBe(0);
  } finally {
    await db.$disconnect();
  }
});
