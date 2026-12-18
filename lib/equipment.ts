import type { RequestStatus, RetirementReason } from "@/generated/prisma/enums";

export const requestLabels: Record<RequestStatus, string> = {
  WAITING_CATALOG: "Aguardando identificação do item",
  PENDING_APPROVAL: "Pendente de aprovação",
  WAITING_DELIVERY: "Aguardando entrega",
  COMPLETED: "Concluída",
  REJECTED: "Rejeitada",
  CANCELLED: "Cancelada",
};

export const retirementLabels: Record<RetirementReason, string> = {
  NOT_RECEIVED: "Não recebi / item errado",
  EXPIRED: "Fora da validade",
  DAMAGED: "Dano ou desgaste",
  OTHER: "Outro motivo",
};
/** Motivos do "Retirar de uso" (item já recebido). */
export const usageRetirementReasons = (["EXPIRED", "DAMAGED", "OTHER"] as const).map((id) => ({ id, name: retirementLabels[id] }));
/** Motivos do "Não confirmar" (item aguardando confirmação de recebimento). */
export const refusalReasons = (["NOT_RECEIVED", "DAMAGED", "EXPIRED", "OTHER"] as const).map((id) => ({ id, name: retirementLabels[id] }));

/** Coluna "CA" das listas de itens: uniforme e item sem CA aparecem com "—". */
/** Endereço da foto do item; leva parte do hash para o navegador poder guardar a imagem até ela mudar. */
export const itemPhotoUrl = (companyId: string, item: { id: string; photo: { sha256: string } | null }) =>
  item.photo ? `/fotos-de-itens/${companyId}/${encodeURIComponent(item.id)}?v=${item.photo.sha256.slice(0, 12)}` : undefined;
/** "Falta 1 un." / "Faltam 2 un." */
export const missingText = (quantity: number) => `${quantity === 1 ? "Falta" : "Faltam"} ${quantity} un.`;
export const caText = (certificate: string | null | undefined) => certificate?.trim() || "—";

/** Opção extra no "Retirar de uso" do item em uso: não retira, abre o pedido de troca (o item segue em uso até a substituição). */
export const replacementReason = { id: "TROCA", name: "Precisa de troca" } as const;

type ItemQuantity = { quantity: number; returnedQuantity: number; replacedWithoutReturn?: number; conferenceMissing?: number };

/** Entregas com alguma unidade em uso (as unidades retiradas de uso não contam). */
export function itemsInUse<T extends ItemQuantity & { retiredQuantity: number }>(deliveries: T[]) {
  return deliveries.filter((row) => inUseQuantity(row) > 0);
}

/** Unidades em uso: o que ainda está com o colaborador, menos o que ele retirou de uso e aguarda devolução ou troca. */
export function inUseQuantity(row: ItemQuantity & { retiredQuantity: number }) {
  return Math.max(0, remainingItemQuantity(row) - row.retiredQuantity);
}

/**
 * Quantas unidades retiradas de uso saem com uma devolução ou substituição. O material apto (volta ao estoque) só pode vir
 * das unidades em uso; o descarte e a troca sem devolução consomem primeiro as unidades retiradas.
 */
export function retiredConsumed(row: { retiredQuantity: number }, quantity: number, reusable: boolean) {
  return reusable ? 0 : Math.min(row.retiredQuantity, quantity);
}

/**
 * Unidades ainda com o colaborador. "conferenceMissing" vem da antiga conferência de entregas anteriores, que saiu do
 * sistema: as unidades marcadas como não localizadas continuam descontadas, porque o banco exige esse saldo nas devoluções.
 */
export function remainingItemQuantity(row: ItemQuantity) {
  return Math.max(0, row.quantity - row.returnedQuantity - (row.replacedWithoutReturn ?? 0) - (row.conferenceMissing ?? 0));
}

export const receiptClosureReasons = { desligamento: "Desligamento", "sem-contato": "Impossibilidade de contato", outro: "Outro" };
export const administrativelyClosedReceipt = "Encerrado administrativamente — recebimento não confirmado";

const dayFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" });
export const formatDay = (date: Date) => dayFormat.format(date);
export const inputDay = (date: Date) => date.toISOString().slice(0, 10);
const brazilFormat = new Intl.DateTimeFormat("fr-CA", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});
export const brazilDay = (date: Date) => new Date(brazilFormat.format(date) + "T00:00:00Z");
export const todayInBrazil = () => brazilDay(new Date());
/**
 * CA vencido: a validade do CA já passou (uniforme não tem CA). O colaborador não pode pedir o item;
 * na entrega só há aviso, porque o estoque comprado enquanto o CA valia ainda pode ser entregue.
 */
export const caExpired = (item: { caExpiresAt: Date | null }, today: Date = todayInBrazil()) => Boolean(item.caExpiresAt && item.caExpiresAt < today);
export const caExpiredMessage = "Este item está com o CA vencido e não pode ser pedido. Avise o responsável pelos EPIs.";
export const caExpiredEntryMessage = (expiredOn: Date) =>
  `Este item está com o CA vencido desde ${formatDay(expiredOn)}. A NR-6 não permite comprar lote novo com CA vencido. Se o CA foi renovado, atualize a validade no Cadastro de itens.`;
/** Pedido do colaborador: até 10 unidades por pedido. Acima disso, o responsável registra a entrega diretamente. */
export const requestMaxQuantity = 10;
/** Entrega com baixa de estoque: data de até 30 dias atrás. Registros mais antigos vão em "Registrar entregas anteriores". */
export const deliveryMaxPastDays = 30;
/** Devolução total, igual em telas, relatórios e CSV: se alguma parte voltou apta, "ao estoque"; senão, "para descarte". */
export const returnedLabel = (returns: { condition: string }[]) =>
  returns.some(({ condition }) => condition === "apto") ? "Devolvido ao estoque" : "Devolvido para descarte";
export const refusedReceiptLabel = "Recebimento não confirmado";
/** "Não recebi / item errado" antes de qualquer confirmação: o material nunca foi usado e pode voltar ao estoque como apto. */
export const notReceived = (row: { receipt: unknown; retirements: { reason: string }[] }) =>
  !row.receipt && row.retirements.some(({ reason }) => reason === "NOT_RECEIVED");

export function plusDays(date: Date, days: number) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}
export const jobTitleKey = (value: string) => value.trim().normalize("NFC").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ");

export function expectedByRole<T extends { equipmentId: string; quantity: number; jobTitle: string }>(rules: T[], jobTitle: string) {
  const result = new Map<string, T>();
  const job = jobTitleKey(jobTitle);
  for (const rule of rules) {
    if ((!rule.jobTitle || rule.jobTitle === job) && rule.quantity > (result.get(rule.equipmentId)?.quantity ?? 0)) {
      result.set(rule.equipmentId, rule);
    }
  }
  return [...result.values()];
}
