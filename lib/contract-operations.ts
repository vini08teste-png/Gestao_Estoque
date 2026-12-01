import "server-only";
import { canAdminister, type AccessScope } from "./auth";
import { contractStockWhere, unitsWhere } from "./directory";
import type { Prisma } from "@/generated/prisma/client";

export const canCloseContract = (scope: AccessScope) => canAdminister(scope) || scope.role === "MANAGER";
export const canTransferStock = (scope: AccessScope) => canCloseContract(scope) || (scope.role === "SUPERVISOR" && !!scope.employee?.active);
export const operatingContracts = (scope: AccessScope): Prisma.WarehouseWhereInput =>
  ({ companyId: scope.companyId, ...contractStockWhere(scope), active: true, unit: { ...unitsWhere(scope), active: true } });

export async function contractPending(tx: Prisma.TransactionClient, companyId: string, id: string, unitId: string) {
  const [stock, requests, receipts, people, transfers] = await Promise.all([
    tx.stock.aggregate({ where: { companyId, warehouseId: id }, _sum: { quantity: true } }),
    tx.equipmentRequest.count({ where: { companyId, OR: [{ contractId: id }, { contractId: null, unitId, employee: { OR: [
      { contractId: id }, { contractLinks: { some: { warehouseId: id } } }, { contractId: null, contractLinks: { none: {} } },
    ] } }],
      status: { in: ["WAITING_CATALOG", "PENDING_APPROVAL", "WAITING_DELIVERY"] } } }),
    tx.delivery.findMany({ where: { companyId, warehouseId: id, voidedAt: null, receipt: null, receiptClosureReason: null, retirement: null },
      select: { quantity: true, returnedQuantity: true, replacedWithoutReturn: true } }),
    tx.employee.count({ where: { companyId, active: true,
      OR: [{ contractId: id }, { contractLinks: { some: { warehouseId: id } } }] } }),
    tx.stockTransfer.count({ where: { companyId, executedAt: null, cancelledAt: null, OR: [{ originId: id }, { destinationId: id }] } }),
  ]);
  return { stock: stock._sum.quantity ?? 0, requests, receipts: receipts.filter((row) =>
    row.quantity > row.returnedQuantity + row.replacedWithoutReturn).length, people, transfers };
}
