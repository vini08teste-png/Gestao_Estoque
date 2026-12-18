import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";

export const receiptTitle = "Ficha de EPI e Termo de Compromisso";
export const historicalReceiptLabel = "Aceito automaticamente";
export const receiptConsent = "Declaro que li e concordo com o Termo de Compromisso e confirmo o recebimento dos equipamentos relacionados.";

/** Termo vigente: a maior versão publicada e não retirada pelo administrador. Sem termo, a confirmação é simples. */
export async function activeReceiptTerm(client: Pick<Prisma.TransactionClient, "receiptTerm">, companyId: string) {
  const term = await client.receiptTerm.findFirst({ where: { companyId, retiredAt: null }, orderBy: { version: "desc" },
    select: { version: true, content: true, publishedAt: true } });
  return term && { number: term.version, version: `${companyId}-v${term.version}`, content: term.content, publishedAt: term.publishedAt.toISOString() };
}

export type ReceiptTerm = NonNullable<Awaited<ReturnType<typeof activeReceiptTerm>>>;

type ReceiptDelivery = {
  id: string;
  deliveredAt: Date;
  quantity: number;
  returnedQuantity: number;
  replacedWithoutReturn?: number;
  equipment: { id: string; name: string; certificate: string | null };
};

/** Conteúdo exibido ao colaborador e gravado no aceite. Uma única versão cobre todas as entregas confirmadas juntas. */
export function receiptPreview(companyId: string, term: ReceiptTerm, employee: { id: string; name: string; registration: string },
  deliveries: ReceiptDelivery[]) {
  return {
    companyId,
    employee: { id: employee.id, name: employee.name, registration: employee.registration },
    // Ordem fixa: a tela e o servidor precisam produzir exatamente o mesmo conteúdo.
    items: [...deliveries].sort((a, b) => a.deliveredAt.getTime() - b.deliveredAt.getTime() || a.id.localeCompare(b.id)).map((delivery) => ({ deliveryId: delivery.id, id: delivery.equipment.id, description: delivery.equipment.name,
      certificate: delivery.equipment.certificate,
      quantity: delivery.quantity - delivery.returnedQuantity - (delivery.replacedWithoutReturn ?? 0),
      deliveredAt: delivery.deliveredAt.toISOString().slice(0, 10) })),
    term: { version: term.version, content: term.content },
    consent: receiptConsent,
  };
}

export type SignedReceipt = ReturnType<typeof receiptPreview> & {
  actorId: string;
  confirmedAt: string;
  method: string;
  code: string;
  ipAddress: string | null;
  userAgent: string | null;
};

/**
 * Selo do servidor (HMAC-SHA256). Diferente do hash simples, não pode ser recalculado por quem só tem acesso ao banco.
 * A chave fica em RECEIPT_SEAL_SECRET; sem ela, o aceite eletrônico é recusado (exceto no ambiente local de testes).
 */
function sealKey() {
  const secret = process.env.RECEIPT_SEAL_SECRET;
  if (secret && secret.length >= 32) return secret;
  if (process.env.LOCAL_HTTP === "true") return "chave-local-de-teste-apenas-para-desenvolvimento";
  return null;
}
export const sealAvailable = () => sealKey() !== null;
export function receiptSeal(content: string) {
  const key = sealKey();
  if (!key) throw new Error("RECEIPT_SEAL_SECRET ausente.");
  return createHmac("sha256", key).update(content).digest("hex");
}
export function validSeal(content: string, seal: string) {
  const key = sealKey();
  if (!key || !/^[0-9a-f]{64}$/.test(seal)) return false;
  return timingSafeEqual(Buffer.from(createHmac("sha256", key).update(content).digest("hex")), Buffer.from(seal));
}

/** Código curto e legível, sem caracteres ambíguos (0/O, 1/I/L). */
const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export function acceptanceCode(companyId: string) {
  const bytes = randomBytes(8);
  const chars = [...bytes].map((byte) => alphabet[byte % alphabet.length]).join("");
  return `${companyId === "lynx" ? "LYX" : "TSA"}-${chars.slice(0, 4)}-${chars.slice(4)}`;
}

/** Entrega assinada eletronicamente (código antigo ou aceite do termo): fica preservada, sem editar nem apagar. */
export const signedReceipt = (receipt: { verificationCode?: string | null; acceptanceId?: string | null } | null | undefined) =>
  Boolean(receipt?.verificationCode || receipt?.acceptanceId);

export const receiptHash = (content: string) => createHash("sha256").update(content).digest("hex");
export const receiptSignaturePath = (companyId: string, deliveryId: string) =>
  `/aceites/${companyId}/${encodeURIComponent(deliveryId)}`;
