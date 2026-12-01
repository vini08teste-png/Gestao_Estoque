import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import type { AccessScope } from "./auth";
import { conferenceSourceWhere, operationalDeliveryWhere } from "./equipment-access";
import { conferenceEligible } from "./equipment";

export const conferenceRowSelect = {
  id: true, equipmentId: true, deliveredAt: true, createdAt: true, quantity: true, returnedQuantity: true, replacedWithoutReturn: true,
  conferenceRevision: true, conferenceMissing: true, conferenceAt: true, contractNumber: true,
  equipment: { select: { name: true } },
  stock: { select: { warehouse: { select: { name: true, contractNumber: true } } } },
  replacementRequests: { where: { status: { in: ["WAITING_CATALOG", "PENDING_APPROVAL", "WAITING_DELIVERY"] } }, select: { id: true }, take: 1 },
} satisfies Prisma.DeliverySelect;

type ConferenceRow = Prisma.DeliveryGetPayload<{ select: typeof conferenceRowSelect }>;

export function conferenceWhere(scope: AccessScope, employeeId: string, equipmentId?: string): Prisma.DeliveryWhereInput {
  return { AND: [operationalDeliveryWhere(scope), conferenceSourceWhere, { employeeId, ...(equipmentId && { equipmentId }) }] };
}

export const conferenceOrder = [{ deliveredAt: "asc" }, { createdAt: "asc" }, { id: "asc" }] satisfies Prisma.DeliveryOrderByWithRelationInput[];

/** Identifica o estado das entregas conferidas. Uma mudança em qualquer entrega invalida o formulário aberto. */
export function conferenceToken(rows: { id: string; conferenceRevision: number; eligible: number; conferenceMissing: number }[]) {
  return createHash("sha256").update(rows.map((row) =>
    [row.id, row.conferenceRevision, row.eligible, row.conferenceMissing].join(":")).join("|")).digest("hex").slice(0, 32);
}

export function conferenceGroups(rows: ConferenceRow[]) {
  const eligibleRows = rows.map((row) => ({ ...row, eligible: conferenceEligible(row) })).filter((row) => row.eligible > 0);
  return [...Map.groupBy(eligibleRows, (row) => row.equipmentId)].map(([equipmentId, entries]) => {
    const checked = entries.filter((row) => row.conferenceRevision > 0);
    const pending = entries.filter((row) => row.conferenceRevision === 0);
    const sum = (list: typeof entries, value: (row: (typeof entries)[number]) => number) => list.reduce((total, row) => total + value(row), 0);
    const lastCheck = checked.reduce<Date | null>((latest, row) => row.conferenceAt && (!latest || row.conferenceAt > latest) ? row.conferenceAt : latest, null);
    return {
      equipmentId, name: entries[0].equipment.name, rows: entries,
      registered: sum(entries, (row) => row.quantity),
      eligible: sum(entries, (row) => row.eligible),
      pending: sum(pending, (row) => row.eligible),
      located: sum(checked, (row) => row.eligible - row.conferenceMissing),
      notLocated: sum(checked, (row) => row.conferenceMissing),
      fullyChecked: pending.length === 0,
      openReplacement: entries.some((row) => row.replacementRequests.length > 0),
      lastCheck,
      token: conferenceToken(entries),
    };
  }).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}
