import "server-only";
import type { AccessScope } from "./auth";
import { db } from "./db";
import { employeeContractsWhere } from "./directory";
import { personalDeliveryWhere } from "./equipment-access";
import { expectedByRole, inUseQuantity, itemsInUse } from "./equipment";
import { withSize } from "./sizes";

export async function personalEquipmentSummary(scope: AccessScope) {
  if (!scope.employee) return null;
  const companyId = scope.companyId;
  const [employee, contracts, deliveries] = await Promise.all([
    db.employee.findUnique({ where: { companyId_id: { companyId, id: scope.employee.id } }, select: { jobTitle: true, unitId: true } }),
    db.warehouse.findMany({ where: { companyId, ...employeeContractsWhere(scope.employee), active: true, unit: { active: true } }, select: { unitId: true } }),
    db.delivery.findMany({ where: personalDeliveryWhere(scope), select: {
      equipmentId: true, quantity: true, returnedQuantity: true, replacedWithoutReturn: true, conferenceMissing: true, receiptClosureReason: true,
      id: true, equipment: { select: { name: true, certificate: true } }, warehouseId: true,
      receipt: { select: { deliveryId: true } }, retiredQuantity: true, size: true,
    }, orderBy: [{ deliveredAt: "desc" }, { id: "desc" }] }),
  ]);
  if (!employee) return null;
  const units = contracts.length ? [...new Set(contracts.map(({ unitId }) => unitId))] : [employee.unitId];
  const rules = await db.expectedItem.findMany({ where: { companyId, equipment: { active: true },
    OR: [{ unitId: null }, { unitId: { in: units } }] },
    select: { equipmentId: true, jobTitle: true, quantity: true, equipment: { select: { name: true, certificate: true } } }, orderBy: { equipment: { name: "asc" } } });
  const used = new Map<string, number>();
  const equipmentInUse = new Map<string, { id: string; name: string; certificate: string | null }>();
  const pending = new Map<string, number>();
  // Em uso: tudo o que foi entregue e recebido, inclusive as entregas anteriores registradas por ficha.
  for (const row of itemsInUse(deliveries)) {
    if (row.receiptClosureReason) continue;
    const balance = !row.receipt && row.warehouseId ? pending : used;
    balance.set(row.equipmentId, (balance.get(row.equipmentId) ?? 0) + inUseQuantity(row));
    if (balance === used && !equipmentInUse.has(row.equipmentId)) equipmentInUse.set(row.equipmentId, { id: row.id, name: withSize(row.equipment.name, row.size), certificate: row.equipment.certificate });
  }
  const applicable = expectedByRole(rules, employee.jobTitle);
  // Faltante: o que a regra espera e não está coberto por itens em uso ou recebimentos a confirmar.
  const missing = applicable.map((rule) => ({ ...rule,
    missing: Math.max(0, rule.quantity - (used.get(rule.equipmentId) ?? 0) - (pending.get(rule.equipmentId) ?? 0)) }))
    .filter((rule) => rule.missing > 0);
  const items = [...equipmentInUse].map(([equipmentId, item]) => ({ ...item, quantity: used.get(equipmentId) ?? 0 }));
  return { inUse: [...used.values()].reduce((sum, value) => sum + value, 0), items, missing, configured: rules.length > 0, applicable: applicable.length > 0 };
}
