import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";

/** Grupos de solicitações abertas que exigem tratamento administrativo, sem cancelamento automático. */
export const treatmentGroups = {
  inativos: {
    label: "Colaboradores inativos",
    description: "Solicitações abertas de colaboradores desativados antes do cancelamento automático no desligamento.",
    reason: "Cancelado administrativamente: colaborador inativo.",
    batch: true,
  },
  "sem-contrato": {
    label: "Sem contrato",
    description: "Solicitações anteriores à obrigatoriedade de contrato. Continuam válidas e podem ser atendidas; se preferir, encaminhe cada uma a um contrato do colaborador.",
    reason: "",
    batch: false,
  },
} as const;
export type TreatmentGroup = keyof typeof treatmentGroups;
export const isTreatmentGroup = (value: unknown): value is TreatmentGroup =>
  typeof value === "string" && Object.hasOwn(treatmentGroups, value);

export const openStatuses = ["WAITING_CATALOG", "PENDING_APPROVAL", "WAITING_DELIVERY"] as const;

export function treatmentWhere(group: TreatmentGroup): Prisma.EquipmentRequestWhereInput {
  return { status: { in: [...openStatuses] }, ...(group === "inativos" ? { employee: { active: false } } : { contractId: null }) };
}

/** Assinatura da lista exibida: a confirmação só vale para os mesmos registros, na mesma situação. */
export const treatmentToken = (rows: { id: string; status: string }[]) =>
  createHash("sha256").update(rows.map(({ id, status }) => `${id}:${status}`).sort().join("|")).digest("hex");
