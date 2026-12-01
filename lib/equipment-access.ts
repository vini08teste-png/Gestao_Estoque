import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { canAdminister, type AccessScope } from "./auth";
import { db } from "./db";
import { employeesWhere, managedContracts, unitsWhere } from "./directory";
import { remainingItemQuantity } from "./equipment";

export const handlesStock = (scope: AccessScope) => canAdminister(scope) || scope.role === "MANAGER" ||
  scope.role === "WAREHOUSE" || (scope.role === "SUPERVISOR" && scope.employee?.active === true && managedContracts(scope).length > 0);
export const hasPersonalEquipment = (scope: AccessScope) => scope.employee?.active === true;
export const canSetStockMinimum = (scope: AccessScope) => canAdminister(scope) || scope.role === "MANAGER";
export const canCloseReceipt = canSetStockMinimum;
/** Mínimo por contrato: administrador na empresa, gestor nas unidades e R.O. nos contratos atribuídos. O operador consulta. */
export const canSetContractMinimum = (scope: AccessScope) => canSetStockMinimum(scope) || (scope.role === "SUPERVISOR" && handlesStock(scope));
export const canCheckEquipment = (scope: AccessScope) => canCloseReceipt(scope) || (scope.role === "SUPERVISOR" && handlesStock(scope));

export function ownEmployeeId(scope: AccessScope) {
  return hasPersonalEquipment(scope) ? scope.employee?.id ?? "" : "";
}

export function deliveryWhere(scope: AccessScope): Prisma.DeliveryWhereInput {
  const companyId = scope.companyId;
  if (scope.role === "EMPLOYEE") return personalDeliveryWhere(scope);
  const personalId = ownEmployeeId(scope);
  if (personalId) return { companyId, voidedAt: null, OR: [{ employeeId: personalId }, operationalDeliveryWhere(scope)] };
  return operationalDeliveryWhere(scope);
}

export function personalDeliveryWhere(scope: AccessScope) {
  return { companyId: scope.companyId, employeeId: ownEmployeeId(scope), voidedAt: null };
}

export function operationalDeliveryWhere(scope: AccessScope): Prisma.DeliveryWhereInput {
  const unit = unitsWhere(scope);
  if (scope.role === "SUPERVISOR") return {
    companyId: scope.companyId, voidedAt: null,
    OR: [
      { warehouseId: { in: managedContracts(scope) } },
      { historicalContractId: { in: managedContracts(scope) } },
    ],
  };
  return {
    companyId: scope.companyId,
    voidedAt: null,
    OR: [{ stock: { warehouse: { unit } } }, { historicalContract: { unit } },
      { warehouseId: null, historicalContractId: null, employee: { unit } }],
  };
}

export const deliveriesAwaitingReceipt = {
  warehouseId: { not: null }, receipt: null, receiptClosureReason: null, retirement: null, returnedQuantity: { lt: db.delivery.fields.quantity },
} satisfies Prisma.DeliveryWhereInput;

/** Entregas anteriores (fichas e entregas sem acompanhamento) que podem passar pela conferência inicial. */
export const conferenceSourceWhere = {
  trackedUsage: false, voidedAt: null, retirement: null, receiptClosureReason: null,
  returnedQuantity: { lt: db.delivery.fields.quantity }, OR: [{ warehouseId: null }, { receipt: { isNot: null } }],
} satisfies Prisma.DeliveryWhereInput;

export const deliveriesAwaitingConference = {
  ...conferenceSourceWhere, conferenceRevision: 0, employee: { active: true },
} satisfies Prisma.DeliveryWhereInput;

export async function conferenceQueue(scope: Prisma.DeliveryWhereInput) {
  const rows = await db.delivery.findMany({ where: { AND: [scope, deliveriesAwaitingConference] }, select: {
    deliveredAt: true, quantity: true, returnedQuantity: true, replacedWithoutReturn: true,
    employee: { select: { name: true, registration: true, unit: { select: { name: true } } } },
    equipment: { select: { name: true } }, stock: { select: { warehouse: { select: { unit: { select: { name: true } } } } } },
    historicalContract: { select: { unit: { select: { name: true } } } },
  } });
  return rows.filter((row) => remainingItemQuantity(row) > 0);
}

export async function pendingReceiptWhere(scope: Prisma.DeliveryWhereInput): Promise<Prisma.DeliveryWhereInput> {
  const adjusted = await db.delivery.findMany({
    where: { AND: [scope, deliveriesAwaitingReceipt, { replacedWithoutReturn: { gt: 0 } }] },
    select: { id: true, quantity: true, returnedQuantity: true, replacedWithoutReturn: true },
  });
  const finished = adjusted.filter((row) => !remainingItemQuantity(row)).map(({ id }) => id);
  return { AND: [scope, deliveriesAwaitingReceipt, ...(finished.length ? [{ id: { notIn: finished } }] : [])] };
}

export function deliveryCorrectionFields(delivery: {
  warehouseId: string | null; requestId: string | null; retirement: object | null; proof: object | null;
  conferenceRevision?: number; receiptClosureReason?: string | null; returnedQuantity: number; replacedWithoutReturn: number;
  _count: { replacementRequests: number };
}) {
  // Devoluções e substituições já apontam para esta entrega: trocar pessoa, item ou quantidade quebraria o vínculo.
  const linked = Boolean(delivery.requestId || delivery.retirement || delivery._count.replacementRequests || delivery.conferenceRevision ||
    delivery.receiptClosureReason || delivery.returnedQuantity || delivery.replacedWithoutReturn);
  return { quantity: !linked, assignment: !linked && !delivery.warehouseId && !delivery.proof };
}

export function requestWhere(scope: AccessScope): Prisma.EquipmentRequestWhereInput {
  const companyId = scope.companyId;
  if (scope.role === "EMPLOYEE") return { companyId, employeeId: scope.employee?.id ?? "" };
  return {
    companyId,
    unit: unitsWhere(scope),
    ...(scope.role === "SUPERVISOR" ? { OR: [
      ...managedContracts(scope).map((id) => ({ contractId: id, employee: {
        OR: [{ contractId: id }, { contractLinks: { some: { warehouseId: id } } }],
      } })),
      { contractId: null, employee: { ...employeesWhere(scope), contractId: { in: managedContracts(scope) }, contractLinks: { none: {} } } },
    ] } : {}),
  };
}
