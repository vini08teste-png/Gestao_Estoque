import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { canAdminister, type AccessScope } from "./auth";

// Só o administrador cria colaborador (gestor e R.O. não criam).
export const canAddEmployees = (scope: AccessScope) => canAdminister(scope);

export const canGrantSupervisorAccess = (scope: AccessScope) => scope.role === "MANAGER" || canAdminister(scope);

export const employeeRemovalSelect = {
  id: true,
  name: true,
  registration: true,
  active: true,
  scope: { select: { userId: true, active: true } },
  _count: { select: { deliveries: true, requests: true, team: true } },
} satisfies Prisma.EmployeeSelect;

export function employeeHasDependencies(employee: Prisma.EmployeeGetPayload<{ select: typeof employeeRemovalSelect }>) {
  const { deliveries, requests, team } = employee._count;
  return Boolean(employee.scope || deliveries || requests || team);
}

/** Gestor por contratos: o administrador marcou contratos específicos (mesmo em unidades diferentes) em vez de unidades inteiras. */
export const managesByContract = (scope: AccessScope) => scope.role === "MANAGER" && !scope.allUnits && scope.contracts.length > 0;

/** Quem enxerga por contrato, e não por unidade: o R.O. (contratos sob sua responsabilidade) e o gestor por contratos. */
export const contractScoped = (scope: AccessScope) => scope.role === "SUPERVISOR" || managesByContract(scope);

// Atenção: devolve um filtro por id. Para buscar um contrato específico, combine com AND ([{ id }, contractStockWhere(scope)]); espalhar junto de `id` sobrescreve um dos dois.
export function contractStockWhere(scope: AccessScope): Prisma.WarehouseWhereInput {
  return contractScoped(scope) ? { id: { in: managedContracts(scope) } } : {};
}

export function managedContracts(scope: AccessScope): string[] {
  if (managesByContract(scope)) return scope.contracts.map(({ warehouseId }) => warehouseId);
  if (scope.role !== "SUPERVISOR" || !scope.employee) return [];
  return scope.employee.contractLinks.filter(({ manages }) => manages).map(({ warehouseId }) => warehouseId);
}

export const contractIdentity = { id: true, unitId: true, contractNumber: true, unit: { select: { name: true } } } as const;
export const employeeContractLinksSelect = { warehouseId: true, manages: true, warehouse: { select: contractIdentity } } as const;

export function employeeContractsWhere(employee: { id: string; contractId: string | null }): Prisma.WarehouseWhereInput {
  return { OR: [{ id: employee.contractId ?? "" }, { employeeLinks: { some: { employeeId: employee.id } } }] };
}

export function unitsWhere(scope: AccessScope): Prisma.UnitWhereInput {
  const companyId = scope.companyId;
  if (scope.role === "EMPLOYEE") {
    return { companyId, id: scope.employee?.unitId ?? "" };
  }
  if (contractScoped(scope)) return { companyId, warehouses: { some: contractStockWhere(scope) } };
  if (scope.allUnits) return { companyId };
  return { companyId, id: { in: scope.units.map(({ unitId }) => unitId) } };
}

export function employeesWhere(scope: AccessScope): Prisma.EmployeeWhereInput {
  const companyId = scope.companyId;
  if (scope.role === "EMPLOYEE") return { companyId, id: scope.employee?.id ?? "" };
  if (contractScoped(scope)) {
    const ids = managedContracts(scope);
    return { companyId, OR: [{ contractId: { in: ids } }, { contractLinks: { some: { warehouseId: { in: ids } } } }] };
  }
  if (scope.allUnits) return { companyId };
  const unitIds = scope.units.map(({ unitId }) => unitId);
  return { companyId, OR: [{ unitId: { in: unitIds } }, { contractLinks: { some: { warehouse: { unitId: { in: unitIds } } } } }] };
}
