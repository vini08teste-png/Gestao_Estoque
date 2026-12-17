import "server-only";
import type { AccessScope } from "./auth";
import { db } from "./db";
import { contractScoped, contractStockWhere, employeeContractsWhere, unitsWhere } from "./directory";
import { pendingReceiptWhere, personalDeliveryWhere } from "./equipment-access";
import { openRequestStatuses, unitRequestWhere } from "./reporting";

export async function workspaceLocation(scope: AccessScope, unitId = "", contractId = "") {
  const companyId = scope.companyId;
  const personal = scope.role === "EMPLOYEE" && scope.employee;
  const unitScope = unitsWhere(scope);
  const contracts = personal ? employeeContractsWhere(personal) : { ...contractStockWhere(scope), unit: unitScope };
  const selectedContract = contractId ? await db.warehouse.findFirst({
    where: { companyId, AND: [contracts, { id: contractId, ...(unitId && { unitId }) }] },
    select: { contractNumber: true, unit: { select: { name: true } } },
  }) : null;
  if (selectedContract) return [selectedContract.unit.name, selectedContract.contractNumber && `Contrato ${selectedContract.contractNumber}`].filter(Boolean).join(" · ");

  const selectedUnit = unitId ? await db.unit.findFirst({ where: { AND: [unitScope, { id: unitId }] }, select: { name: true } }) : null;
  if (selectedUnit) return selectedUnit.name;
  if (scope.allUnits && !contractScoped(scope) && !personal) return "Todas as unidades";

  if (contractScoped(scope) || personal) {
    const assigned = await db.warehouse.findMany({
      where: { companyId, AND: [contracts, { active: true, unit: { active: true } }] },
      select: { contractNumber: true, unit: { select: { id: true, name: true } } },
    });
    if (assigned.length) {
      const units = new Map(assigned.map(({ unit }) => [unit.id, unit.name]));
      const unit = units.size === 1 ? units.values().next().value : `${units.size} unidades`;
      const contract = assigned.length === 1 ? assigned[0].contractNumber && `Contrato ${assigned[0].contractNumber}` : `${assigned.length} contratos`;
      return [unit, contract].filter(Boolean).join(" · ");
    }
  }

  const units = await db.unit.findMany({ where: { AND: [unitScope, { active: true }] }, select: { name: true } });
  return units.length === 1 ? units[0].name : units.length > 1 ? `${units.length} unidades` : "";
}

export function workspaceOpenRequests(scope: AccessScope, personal: boolean) {
  return db.equipmentRequest.count({ where: { ...unitRequestWhere(scope, "", personal), status: { in: [...openRequestStatuses()] } } });
}

export async function workspacePendingReceipts(scope: AccessScope) {
  return db.delivery.count({ where: await pendingReceiptWhere(personalDeliveryWhere(scope)) });
}
