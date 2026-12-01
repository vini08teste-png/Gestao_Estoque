import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import type { AccessScope } from "./auth";
import { deliveriesAwaitingConference, operationalDeliveryWhere } from "./equipment-access";
import { conferenceEligible } from "./equipment";

/*
 * CONFERÊNCIA RÁPIDA (TEMPORÁRIA). Para remover: apagar este arquivo, components/bulk-conference.tsx,
 * a ação confirmAllConferences em app/equipment-actions.ts e a linha <BulkConference> em Colaboradores.
 */

const select = {
  id: true, employeeId: true, equipmentId: true, quantity: true, returnedQuantity: true, replacedWithoutReturn: true,
  conferenceRevision: true, conferenceMissing: true,
  replacementRequests: { where: { status: { in: ["WAITING_CATALOG", "PENDING_APPROVAL", "WAITING_DELIVERY"] } }, select: { id: true }, take: 1 },
} satisfies Prisma.DeliverySelect;

/** Entregas anteriores ainda não conferidas, sem troca em aberto, com unidades a conferir. */
export async function pendingConferences(client: Pick<Prisma.TransactionClient, "delivery">, scope: AccessScope) {
  const rows = await client.delivery.findMany({ where: { AND: [operationalDeliveryWhere(scope), deliveriesAwaitingConference] }, select,
    orderBy: [{ employeeId: "asc" }, { equipmentId: "asc" }, { deliveredAt: "asc" }, { id: "asc" }] });
  return rows.map((row) => ({ ...row, eligible: conferenceEligible(row) }))
    .filter((row) => row.eligible > 0 && row.replacementRequests.length === 0);
}

export const pendingConferenceToken = (rows: { id: string; conferenceRevision: number; eligible: number }[]) =>
  createHash("sha256").update(rows.map(({ id, conferenceRevision, eligible }) => `${id}:${conferenceRevision}:${eligible}`).join("|")).digest("hex");
