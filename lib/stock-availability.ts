import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { AccessScope } from "@/lib/auth";
import { db } from "@/lib/db";
import { contractStockWhere, unitsWhere } from "@/lib/directory";
import { requestWhere } from "@/lib/equipment-access";
import { todayInBrazil } from "@/lib/equipment";

export const defaultStockMinimum = 5;
export const stockKey = (unitId: string, equipmentId: string) => JSON.stringify([unitId, equipmentId]);
export const contractBalanceKey = (contractId: string, equipmentId: string) => JSON.stringify(["contract", contractId, equipmentId]);

export function availableLotWhere(today: Date): Prisma.EquipmentLotWhereInput {
  return { blocked: false, equipment: { active: true }, OR: [{ expiresAt: null }, { expiresAt: { gte: today } }] };
}

type StockBalance = {
  unit: string;
  equipment: string;
  quantity: number;
  largestWarehouse: number;
};

export function requestStockAvailability(balances: Map<string, StockBalance>, row: { unitId: string; contractId: string | null; equipmentId: string; quantity: number }) {
  const key = row.contractId ? contractBalanceKey(row.contractId, row.equipmentId) : stockKey(row.unitId, row.equipmentId);
  return requestAvailability(balances.get(key), row.quantity, Boolean(row.contractId));
}

export async function stockBalances(scope: AccessScope, unitIds: string[] = [], equipmentIds: string[] = [], personal = false, byContract = false) {
  const today = todayInBrazil();
  const unitAccess = personal ? { id: { in: unitIds.length ? unitIds : [scope.employee?.unitId ?? ""] } } : unitsWhere(scope);
  const rows = await db.stock.findMany({
    where: {
      companyId: scope.companyId,
      warehouse: { ...(!personal && contractStockWhere(scope)), active: true, unit: { ...unitAccess, active: true, ...(unitIds.length && { AND: [{ id: { in: unitIds } }] }) } },
      lot: { equipment: { active: true }, ...(equipmentIds.length && { equipmentId: { in: equipmentIds } }) },
    },
    select: {
      quantity: true,
      warehouseId: true,
      warehouse: { select: { unit: { select: { id: true, name: true } } } },
      lot: { select: { expiresAt: true, blocked: true, equipment: { select: { id: true, name: true } } } },
    },
  });
  const balances = new Map<string, StockBalance>();
  const warehouseTotals = new Map<string, number>();
  for (const row of rows) {
    const { unit } = row.warehouse;
    const { equipment, blocked, expiresAt } = row.lot;
    const key = stockKey(unit.id, equipment.id);
    const balance = balances.get(key) ?? { unit: unit.name, equipment: equipment.name, quantity: 0, largestWarehouse: 0 };
    if (!blocked && (!expiresAt || expiresAt >= today)) {
      balance.quantity += row.quantity;
      const warehouseKey = JSON.stringify([row.warehouseId, equipment.id]);
      const quantity = (warehouseTotals.get(warehouseKey) ?? 0) + row.quantity;
      warehouseTotals.set(warehouseKey, quantity);
      balance.largestWarehouse = Math.max(balance.largestWarehouse, quantity);
    }
    balances.set(key, balance);
    if (byContract) {
      const quantity = warehouseTotals.get(JSON.stringify([row.warehouseId, equipment.id])) ?? 0;
      balances.set(contractBalanceKey(row.warehouseId, equipment.id), { ...balance, quantity, largestWarehouse: quantity });
    }
  }
  return balances;
}

export type MinimumSource = "contrato" | "unidade" | "padrao";
export const minimumSourceLabels: Record<MinimumSource, string> = {
  contrato: "mínimo do contrato",
  unidade: "mínimo geral do item na unidade",
  padrao: `padrão de ${defaultStockMinimum} un.`,
};

/** Mínimo efetivo: específico do contrato, depois o geral do item na unidade, depois o padrão do sistema. */
export function effectiveMinimum(contract: number | undefined, unit: number | undefined) {
  if (contract !== undefined) return { minimum: contract, source: "contrato" as const };
  if (unit !== undefined) return { minimum: unit, source: "unidade" as const };
  return { minimum: defaultStockMinimum, source: "padrao" as const };
}

/** Situação do saldo disponível frente ao mínimo efetivo. */
export const stockSituation = (available: number, minimum: number) => available === 0 ? "zerado" : available < minimum ? "baixo" : "normal";

/**
 * Alertas de estoque por contrato e item. O saldo considera apenas lotes liberados e dentro da validade.
 * Cada combinação de contrato e item gera no máximo um alerta.
 */
export async function stockAlerts(scope: AccessScope, unitId = "", contractId = "") {
  const today = todayInBrazil();
  const { companyId } = scope;
  const contracts = await db.warehouse.findMany({
    where: { companyId, ...contractStockWhere(scope), active: true, ...(contractId && { AND: [{ id: contractId }] }),
      unit: { ...unitsWhere(scope), active: true, ...(unitId && { AND: [{ id: unitId }] }) } },
    select: { id: true, unitId: true, name: true, contractNumber: true, unit: { select: { name: true } } },
  });
  if (!contracts.length) return [];
  const ids = contracts.map(({ id }) => id);
  const [stocks, unitSettings, contractSettings] = await Promise.all([
    db.stock.findMany({ where: { companyId, warehouseId: { in: ids }, lot: { equipment: { active: true } } },
      select: { warehouseId: true, quantity: true, lot: { select: { expiresAt: true, blocked: true, equipment: { select: { id: true, name: true, certificate: true } } } } } }),
    db.stockMinimum.findMany({ where: { companyId, unitId: { in: [...new Set(contracts.map(({ unitId }) => unitId))] }, equipment: { active: true } },
      select: { unitId: true, equipmentId: true, quantity: true, equipment: { select: { name: true, certificate: true } } } }),
    db.contractStockMinimum.findMany({ where: { companyId, warehouseId: { in: ids }, equipment: { active: true } },
      select: { warehouseId: true, equipmentId: true, quantity: true, equipment: { select: { name: true, certificate: true } } } }),
  ]);
  const byId = new Map(contracts.map((contract) => [contract.id, contract]));
  const rows = new Map<string, { warehouseId: string; unitId: string; equipmentId: string; equipment: string; certificate: string | null; quantity: number }>();
  const entry = (warehouseId: string, equipmentId: string, { name: equipment, certificate }: { name: string; certificate: string | null }, unitId = byId.get(warehouseId)!.unitId) => {
    const key = warehouseId ? contractBalanceKey(warehouseId, equipmentId) : stockKey(unitId, equipmentId);
    const row = rows.get(key) ?? { warehouseId, unitId, equipmentId, equipment, certificate, quantity: 0 };
    rows.set(key, row);
    return row;
  };
  for (const row of stocks) {
    const balance = entry(row.warehouseId, row.lot.equipment.id, row.lot.equipment);
    if (!row.lot.blocked && (!row.lot.expiresAt || row.lot.expiresAt >= today)) balance.quantity += row.quantity;
  }
  for (const row of contractSettings) entry(row.warehouseId, row.equipmentId, row.equipment);
  // O mínimo geral só gera alerta nos contratos que têm ou já tiveram posição do item (ou mínimo próprio).
  // Sem nenhum contrato com o item, a unidade recebe um único alerta, em vez de um por contrato.
  const withItem = new Set([...rows.values()].map((row) => stockKey(row.unitId, row.equipmentId)));
  for (const row of unitSettings) {
    if (!contractId && !withItem.has(stockKey(row.unitId, row.equipmentId))) entry("", row.equipmentId, row.equipment, row.unitId);
  }
  const unitNames = new Map(contracts.map((contract) => [contract.unitId, contract.unit.name]));
  const unitMinimum = new Map(unitSettings.map((row) => [stockKey(row.unitId, row.equipmentId), row.quantity]));
  const contractMinimum = new Map(contractSettings.map((row) => [contractBalanceKey(row.warehouseId, row.equipmentId), row.quantity]));
  return [...rows].map(([key, row]) => {
    const contract = byId.get(row.warehouseId);
    const { minimum, source } = effectiveMinimum(contractMinimum.get(key), unitMinimum.get(stockKey(row.unitId, row.equipmentId)));
    return [key, { ...row, minimum, source, unit: contract ? `${contract.unit.name} · ${contract.contractNumber ?? `${contract.name} · Contrato não informado`}` :
      `${unitNames.get(row.unitId)} · Nenhum contrato com o item`,
      largestWarehouse: row.quantity }] as const;
  }).filter(([, row]) => stockSituation(row.quantity, row.minimum) !== "normal")
    .sort(([, a], [, b]) => a.quantity - b.quantity || a.equipment.localeCompare(b.equipment, "pt-BR") || a.unit.localeCompare(b.unit, "pt-BR"));
}

export async function stockDemand(scope: AccessScope, unitId = "") {
  const requests = await db.equipmentRequest.findMany({
    where: { AND: [requestWhere(scope), { unit: { active: true }, employee: { active: true },
      ...(unitId && { unitId }), status: "WAITING_DELIVERY", equipment: { active: true } }] },
    select: { unitId: true, contractId: true, contract: { select: { contractNumber: true } }, unit: { select: { name: true } },
      equipment: { select: { id: true, name: true, certificate: true } }, quantity: true },
  });
  if (!requests.length) return [];
  const totals = new Map<string, { unit: string; equipment: string; certificate: string | null; requested: number }>();
  for (const row of requests) {
    if (!row.equipment) continue;
    const key = row.contractId ? contractBalanceKey(row.contractId, row.equipment.id) : stockKey(row.unitId, row.equipment.id);
    const unit = row.contract?.contractNumber ? `${row.unit.name} · ${row.contract.contractNumber}` : row.unit.name;
    const total = totals.get(key) ?? { unit, equipment: row.equipment.name, certificate: row.equipment.certificate, requested: 0 };
    total.requested += row.quantity;
    totals.set(key, total);
  }
  const stock = await stockBalances(scope, [...new Set(requests.map(({ unitId }) => unitId))],
    [...new Set(requests.flatMap(({ equipment }) => equipment ? [equipment.id] : []))], false, true);
  return [...totals].map(([id, row]) => {
    const available = stock.get(id)?.quantity ?? 0;
    return { id, ...row, available, missing: Math.max(0, row.requested - available) };
  }).sort((a, b) => b.missing - a.missing || a.unit.localeCompare(b.unit, "pt-BR") ||
    a.equipment.localeCompare(b.equipment, "pt-BR"));
}

export function requestAvailability(balance: StockBalance | undefined, requested: number, byContract = false) {
  const quantity = balance?.quantity ?? 0;
  if ((balance?.largestWarehouse ?? 0) >= requested) return { ready: true, label: "Disponível em estoque", tone: "active",
    detail: `Saldo disponível ${byContract ? "no contrato" : "na unidade"}: ${quantity} un.` };
  if (quantity >= requested) return { ready: false, label: "Saldo dividido entre contratos", tone: "deadline-warning",
    detail: "Transfira ou reponha o saldo para atender o pedido em um único contrato." };
  return {
    ready: false,
    label: quantity ? "Saldo insuficiente" : "Sem saldo disponível",
    tone: quantity ? "deadline-warning" : "deadline-danger",
    detail: `Saldo disponível: ${quantity} un. Faltam ${requested - quantity} un. Verifique reposição ou compra.`,
  };
}
