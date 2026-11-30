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
  EXPIRED: "Fora da validade",
  DAMAGED: "Dano ou desgaste",
  OTHER: "Outro motivo",
};

type ItemQuantity = { quantity: number; returnedQuantity: number; replacedWithoutReturn?: number; conferenceMissing?: number };

export function itemsInUse<T extends ItemQuantity & { retirement: object | null }>(deliveries: T[]) {
  return deliveries.filter((row) => !row.retirement && remainingItemQuantity(row) > 0);
}

export function remainingItemQuantity(row: ItemQuantity) {
  return Math.max(0, row.quantity - row.returnedQuantity - (row.replacedWithoutReturn ?? 0) - (row.conferenceMissing ?? 0));
}

export const tracksUsage = (row: { trackedUsage: boolean; conferenceRevision: number }) => row.trackedUsage || row.conferenceRevision > 0;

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
