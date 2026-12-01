import "server-only";
import type { AccessScope } from "./auth";
import { db } from "./db";
import { employeeContractsWhere } from "./directory";
import { personalDeliveryWhere } from "./equipment-access";
import { expectedByRole, itemsInUse, remainingItemQuantity, tracksUsage } from "./equipment";

export async function personalEquipmentSummary(scope: AccessScope) {
  if (!scope.employee) return null;
  const companyId = scope.companyId;
  const [employee, contracts, deliveries] = await Promise.all([
    db.employee.findUnique({ where: { companyId_id: { companyId, id: scope.employee.id } }, select: { jobTitle: true, unitId: true } }),
    db.warehouse.findMany({ where: { companyId, ...employeeContractsWhere(scope.employee), active: true, unit: { active: true } }, select: { unitId: true } }),
    db.delivery.findMany({ where: { ...personalDeliveryWhere(scope), retirement: null }, select: {
      equipmentId: true, quantity: true, returnedQuantity: true, replacedWithoutReturn: true, trackedUsage: true,
      conferenceRevision: true, conferenceMissing: true, receiptClosureReason: true,
      id: true, equipment: { select: { name: true } }, warehouseId: true,
      receipt: { select: { deliveryId: true } }, retirement: { select: { deliveryId: true } },
    }, orderBy: [{ deliveredAt: "desc" }, { id: "desc" }] }),
  ]);
  if (!employee) return null;
  const units = contracts.length ? [...new Set(contracts.map(({ unitId }) => unitId))] : [employee.unitId];
  const rules = await db.expectedItem.findMany({ where: { companyId, equipment: { active: true },
    OR: [{ unitId: null }, { unitId: { in: units } }] },
    select: { equipmentId: true, jobTitle: true, quantity: true, equipment: { select: { name: true } } }, orderBy: { equipment: { name: "asc" } } });
  const used = new Map<string, number>();
  const equipmentInUse = new Map<string, { id: string; name: string }>();
  const pending = new Map<string, number>();
  const review = new Map<string, number>();
  for (const row of itemsInUse(deliveries)) {
    if (row.receiptClosureReason) continue;
    const balance = !row.receipt && row.warehouseId ? pending : tracksUsage(row) ? used : review;
    if (balance) balance.set(row.equipmentId, (balance.get(row.equipmentId) ?? 0) + remainingItemQuantity(row));
    if (balance === used && !equipmentInUse.has(row.equipmentId)) equipmentInUse.set(row.equipmentId, { id: row.id, name: row.equipment.name });
  }
  const applicable = expectedByRole(rules, employee.jobTitle);
  // Em uso: acompanhado pelo sistema. A conferir: registros anteriores ainda não validados.
  // Faltante: o que a regra espera e não está coberto por itens em uso, recebimentos a confirmar ou registros a conferir.
  const coverage = applicable.map((rule) => {
    const covered = (used.get(rule.equipmentId) ?? 0) + (pending.get(rule.equipmentId) ?? 0);
    const toReview = Math.min(review.get(rule.equipmentId) ?? 0, Math.max(0, rule.quantity - covered));
    return { ...rule, toReview, missing: Math.max(0, rule.quantity - covered - toReview) };
  });
  const missing = coverage.filter((rule) => rule.missing > 0);
  const awaitingReview = coverage.filter((rule) => rule.toReview > 0);
  const items = [...equipmentInUse].map(([equipmentId, item]) => ({ ...item, quantity: used.get(equipmentId) ?? 0 }));
  return { inUse: [...used.values()].reduce((sum, value) => sum + value, 0), toReview: [...review.values()].reduce((sum, value) => sum + value, 0), items, missing, awaitingReview, configured: rules.length > 0, applicable: applicable.length > 0 };
}
