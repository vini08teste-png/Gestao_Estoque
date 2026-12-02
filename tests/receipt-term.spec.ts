import { createHash, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { plusDays, todayInBrazil } from "../lib/equipment";
import { createAdmin, seedScenario, testDb } from "./fixtures";

type Account = { email: string; password: string };
const companyId = "tsa";
const termText = "Declaro que recebi da empresa os equipamentos de proteção individual relacionados, fui orientado sobre o uso correto, " +
  "a guarda e a conservação, e me comprometo a usá-los conforme a NR-6.";

async function login(page: Page, { email, password }: Account) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/tsa$/, { timeout: 15_000 });
}
async function logout(page: Page) {
  await page.goto("/tsa");
  await page.locator(".sidebar").getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test("termo publicado gera um aceite selado com código curto para várias entregas e aparece na ficha", async ({ page }) => {
  test.setTimeout(120_000);
  const db = testDb();
  let admin: Account | undefined;
  try {
    const s = await seedScenario(db);
    admin = await createAdmin(db, companyId, s.tag);
    const delivery = (item: { item: { id: string }; lot: { id: string } }, days: number) => db.delivery.create({ data: { companyId, id: randomUUID(),
      employeeId: s.worker.id, equipmentId: item.item.id, warehouseId: s.warehouse.id, lotId: item.lot.id, actorId: s.operator.id, quantity: 1,
      deliveredAt: plusDays(todayInBrazil(), -days) } });
    const [first, second] = await Promise.all([delivery(s.uniform, 3), delivery(s.scarce, 2)]);
    await db.equipment.update({ where: { companyId_id: { companyId, id: s.scarce.item.id } }, data: { category: "EPI", certificate: "12345" } });

    // Só o administrador publica o termo.
    await login(page, s.manager);
    expect((await page.request.get("/tsa/empresa")).status()).toBe(404);
    await logout(page);
    await login(page, admin);
    await page.goto("/tsa/empresa");
    const section = page.getByRole("region", { name: "Termo de recebimento" });
    await section.getByLabel("Texto do termo").fill(termText);
    await section.getByRole("button", { name: /Publicar/ }).click();
    await expect(page.getByRole("status").filter({ hasText: "Nova versão do termo publicada." })).toBeVisible();
    const term = await db.receiptTerm.findFirstOrThrow({ where: { companyId, retiredAt: null }, orderBy: { version: "desc" } });
    await logout(page);

    // O colaborador confirma as duas entregas num único aceite.
    await login(page, s.employeeAccount);
    await page.goto("/tsa/meus-epis");
    await page.getByRole("button", { name: "Confirmar todos (2)" }).click();
    const dialog = page.getByRole("dialog", { name: "Ficha de EPI e Termo de Compromisso" });
    await expect(dialog).toContainText(termText);
    await expect(dialog).toContainText(`Termo tsa-v${term.version}`);
    await expect(dialog.getByRole("row")).toHaveCount(3);
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "Assinar e confirmar recebimento" }).click();
    await expect.poll(() => db.deliveryReceipt.count({ where: { companyId, deliveryId: { in: [first.id, second.id] } } })).toBe(2);
    const receipts = await db.deliveryReceipt.findMany({ where: { companyId, deliveryId: { in: [first.id, second.id] } }, include: { acceptance: true } });
    expect(new Set(receipts.map(({ acceptanceId }) => acceptanceId)).size).toBe(1);
    const acceptance = receipts[0].acceptance!;
    expect(acceptance.code).toMatch(/^TSA-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
    expect(acceptance).toMatchObject({ termVersion: term.version, actorId: s.employeeAccount.id });
    expect(acceptance.userAgent).toBeTruthy();
    expect(acceptance.seal).toMatch(/^[0-9a-f]{64}$/);
    expect(acceptance.seal).not.toBe(acceptance.signatureHash);
    expect(JSON.parse(acceptance.signedContent).items).toHaveLength(2);

    // O comprovante confere o selo.
    await page.goto(`/aceites/tsa/${first.id}`);
    await expect(page.getByRole("status")).toHaveText("Aceite válido · conteúdo original preservado");
    await expect(page.getByText(acceptance.code)).toBeVisible();
    await logout(page);

    // Na ficha individual: QR code, data e hora e código curto.
    await login(page, admin);
    await page.goto(`/tsa/relatorios?tipo=ficha&colaborador=${s.worker.id}`);
    const mark = page.locator(".acceptance-mark").first();
    await expect(mark).toContainText("Aceito eletronicamente");
    await expect(mark).toContainText(acceptance.code);
    await expect(mark.getByRole("img", { name: `QR code do aceite ${acceptance.code}` })).toBeVisible();

    // Alteração direta no banco, mesmo recalculando o hash, é detectada pelo selo.
    const tampered = acceptance.signedContent.replace(s.worker.name, "Outra pessoa");
    await db.receiptAcceptance.update({ where: { companyId_id: { companyId, id: acceptance.id } },
      data: { signedContent: tampered, signatureHash: createHash("sha256").update(tampered).digest("hex") } });
    await page.goto(`/aceites/tsa/${first.id}`);
    await expect(page.getByRole("alert").filter({ hasText: "Aceite inválido ou alterado" })).toBeVisible();

    // Nova versão e desativação: aceites antigos não mudam.
    await page.goto("/tsa/empresa");
    await section.getByLabel("Texto do termo").fill(termText + " Versão revisada.");
    await section.getByRole("button", { name: "Publicar nova versão" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Nova versão do termo publicada." })).toBeVisible();
    await section.getByRole("button", { name: "Desativar termo" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Termo desativado." })).toBeVisible();
    expect(await db.receiptTerm.count({ where: { companyId, retiredAt: null } })).toBe(0);
    expect((await db.receiptAcceptance.findUniqueOrThrow({ where: { companyId_id: { companyId, id: acceptance.id } } })).termVersion).toBe(term.version);
  } finally {
    // O termo é da empresa inteira: não deixa termo vigente para os outros testes.
    await db.receiptTerm.updateMany({ where: { companyId, retiredAt: null }, data: { retiredAt: new Date() } });
    await db.$disconnect();
  }
});
