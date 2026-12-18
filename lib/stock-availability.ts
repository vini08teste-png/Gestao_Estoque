import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { AccessScope } from "@/lib/auth";
import { db } from "@/lib/db";
import { contractStockWhere, unitsWhere } from "@/lib/directory";
import { requestWhere } from "@/lib/equipment-access";
import { missingText, todayInBrazil } from "@/lib/equipment";
import { withSize } from "@/lib/sizes";

/** Padrão de fábrica; cada empresa pode trocar em Empresa → Regras (Company.defaultStockMinimum). */
export const defaultStockMinimum = 5;
/** Chaves de saldo. size "" = total do item (todos os tamanhos); size "GG" = só aquele tamanho. */
export const stockKey = (unitId: string, equipmentId: string, size = "") => JSON.stringify([unitId, equipmentId, size]);
export const contractBalanceKey = (contractId: string, equipmentId: string, size = "") => JSON.stringify(["contract", contractId, equipmentId, size]);
/** Sem mínimo configurado: item sem tamanho usa o padrão; cada tamanho alerta só quando zera. */
export const defaultMinimumFor = (size: string, fallback: number = defaultStockMinimum) => size ? 0 : fallback;

export function availableLotWhere(today: Date): Prisma.EquipmentLotWhereInput {
  return { blocked: false, equipment: { active: true }, OR: [{ expiresAt: null }, { expiresAt: { gte: today } }] };
}

type StockBalance = {
  unit: string;
  equipment: string;
  quantity: number;
  largestWarehouse: number;
};

export function requestStockAvailability(balances: Map<string, StockBalance>,
  row: { unitId: string; contractId: string | null; equipmentId: string; quantity: number; size?: string }) {
  const size = row.size ?? "";
  const key = row.contractId ? contractBalanceKey(row.contractId, row.equipmentId, size) : stockKey(row.unitId, row.equipmentId, size);
  return requestAvailability(balances.get(key), row.quantity, Boolean(row.contractId), size);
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
      lot: { select: { expiresAt: true, blocked: true, size: true, equipment: { select: { id: true, name: true } } } },
    },
  });
  const balances = new Map<string, StockBalance>();
  const warehouseTotals = new Map<string, number>();
  for (const row of rows) {
    const { unit } = row.warehouse;
    const { equipment, blocked, expiresAt } = row.lot;
    // Cada posição conta no total do item ("") e, se tiver tamanho, no saldo daquele tamanho.
    for (const size of row.lot.size ? ["", row.lot.size] : [""]) {
      const key = stockKey(unit.id, equipment.id, size);
      const balance = balances.get(key) ?? { unit: unit.name, equipment: withSize(equipment.name, size), quantity: 0, largestWarehouse: 0 };
      const warehouseKey = JSON.stringify([row.warehouseId, equipment.id, size]);
      if (!blocked && (!expiresAt || expiresAt >= today)) {
        balance.quantity += row.quantity;
        const quantity = (warehouseTotals.get(warehouseKey) ?? 0) + row.quantity;
        warehouseTotals.set(warehouseKey, quantity);
        balance.largestWarehouse = Math.max(balance.largestWarehouse, quantity);
      }
      balances.set(key, balance);
      if (byContract) {
        const quantity = warehouseTotals.get(warehouseKey) ?? 0;
        balances.set(contractBalanceKey(row.warehouseId, equipment.id, size), { ...balance, quantity, largestWarehouse: quantity });
      }
    }
  }
  return balances;
}

export type MinimumSource = "contrato" | "unidade" | "padrao";
export const minimumSourceLabels: Record<MinimumSource, string> = {
  contrato: "mínimo do contrato",
  unidade: "mínimo geral do item na unidade",
  padrao: "padrão da empresa",
};

/** Mínimo efetivo: específico do contrato, depois o geral do item na unidade, depois o padrão do sistema. */
export function effectiveMinimum(contract: number | undefined, unit: number | undefined, size = "", fallback: number = defaultStockMinimum) {
  if (contract !== undefined) return { minimum: contract, source: "contrato" as const };
  if (unit !== undefined) return { minimum: unit, source: "unidade" as const };
  return { minimum: defaultMinimumFor(size, fallback), source: "padrao" as const };
}

/** Situação do saldo disponível frente ao mínimo efetivo. */
export const stockSituation = (available: number, minimum: number) => available === 0 ? "zerado" : available < minimum ? "baixo" : "normal";

type AlertItem = { name: string; certificate: string | null; sizeGrid: string };
/** Item com grade: o alerta é por tamanho. Mínimo sem tamanho de item com grade (ou o contrário) não se aplica. */
const sizeApplies = (item: AlertItem, size: string) => Boolean(item.sizeGrid) === Boolean(size);

/**
 * Alertas de estoque por contrato, item e tamanho. O saldo considera apenas lotes liberados e dentro da validade.
 * Item com tamanho: cada tamanho é avaliado sozinho (ter 3 PP não atende quem veste GG).
 * Cada combinação de contrato, item e tamanho gera no máximo um alerta.
 */
export async function stockAlerts(scope: AccessScope, unitId = "", contractId = "", all = false) {
  const today = todayInBrazil();
  const { companyId } = scope;
  const contracts = await db.warehouse.findMany({
    where: { companyId, ...contractStockWhere(scope), active: true, ...(contractId && { AND: [{ id: contractId }] }),
      unit: { ...unitsWhere(scope), active: true, ...(unitId && { AND: [{ id: unitId }] }) } },
    select: { id: true, unitId: true, name: true, contractNumber: true, unit: { select: { name: true } } },
  });
  if (!contracts.length) return [];
  const ids = contracts.map(({ id }) => id);
  const item = { select: { name: true, certificate: true, sizeGrid: true } } as const;
  const [stocks, unitSettings, contractSettings] = await Promise.all([
    db.stock.findMany({ where: { companyId, warehouseId: { in: ids }, lot: { equipment: { active: true } } },
      select: { warehouseId: true, quantity: true, lot: { select: { expiresAt: true, blocked: true, size: true, equipment: { select: { id: true, ...item.select } } } } } }),
    db.stockMinimum.findMany({ where: { companyId, unitId: { in: [...new Set(contracts.map(({ unitId }) => unitId))] }, equipment: { active: true } },
      select: { unitId: true, equipmentId: true, size: true, quantity: true, equipment: item } }),
    db.contractStockMinimum.findMany({ where: { companyId, warehouseId: { in: ids }, equipment: { active: true } },
      select: { warehouseId: true, equipmentId: true, size: true, quantity: true, equipment: item } }),
  ]);
  const byId = new Map(contracts.map((contract) => [contract.id, contract]));
  type Row = { warehouseId: string; unitId: string; equipmentId: string; equipment: string; name: string; size: string; certificate: string | null; quantity: number };
  const rows = new Map<string, Row>();
  const entry = (warehouseId: string, equipmentId: string, { name, certificate }: AlertItem, size: string, unitId = byId.get(warehouseId)!.unitId) => {
    const key = warehouseId ? contractBalanceKey(warehouseId, equipmentId, size) : stockKey(unitId, equipmentId, size);
    const row = rows.get(key) ?? { warehouseId, unitId, equipmentId, equipment: withSize(name, size), name, size, certificate, quantity: 0 };
    rows.set(key, row);
    return row;
  };
  for (const row of stocks) {
    const equipment = row.lot.equipment;
    const size = equipment.sizeGrid ? row.lot.size : "";
    // Saldo antigo sem tamanho de item que passou a ter grade: só aparece enquanto tiver saldo.
    if (equipment.sizeGrid && !size && row.quantity <= 0) continue;
    const balance = entry(row.warehouseId, equipment.id, equipment, size);
    if (!row.lot.blocked && (!row.lot.expiresAt || row.lot.expiresAt >= today)) balance.quantity += row.quantity;
  }
  for (const row of contractSettings) if (sizeApplies(row.equipment, row.size)) entry(row.warehouseId, row.equipmentId, row.equipment, row.size);
  // O mínimo geral só gera alerta nos contratos que têm ou já tiveram posição do item (ou mínimo próprio).
  // Sem nenhum contrato com o item, a unidade recebe um único alerta, em vez de um por contrato.
  // Contratos de cada unidade que têm o item (em qualquer tamanho): o mínimo da unidade por tamanho vale para cada um deles.
  const withItem = new Map<string, Set<string>>();
  for (const row of [...rows.values()]) {
    if (!row.warehouseId) continue;
    const key = stockKey(row.unitId, row.equipmentId);
    withItem.set(key, (withItem.get(key) ?? new Set()).add(row.warehouseId));
  }
  for (const row of unitSettings) {
    if (!sizeApplies(row.equipment, row.size)) continue;
    const holders = withItem.get(stockKey(row.unitId, row.equipmentId));
    if (holders) for (const warehouseId of holders) entry(warehouseId, row.equipmentId, row.equipment, row.size);
    else if (!contractId) entry("", row.equipmentId, row.equipment, row.size, row.unitId);
  }
  const unitNames = new Map(contracts.map((contract) => [contract.unitId, contract.unit.name]));
  const unitMinimum = new Map(unitSettings.map((row) => [stockKey(row.unitId, row.equipmentId, row.size), row.quantity]));
  const contractMinimum = new Map(contractSettings.map((row) => [contractBalanceKey(row.warehouseId, row.equipmentId, row.size), row.quantity]));
  return [...rows].map(([key, row]) => {
    const contract = byId.get(row.warehouseId);
    const { minimum, source } = effectiveMinimum(contractMinimum.get(key), unitMinimum.get(stockKey(row.unitId, row.equipmentId, row.size)), row.size,
      scope.company.defaultStockMinimum);
    return [key, { ...row, minimum, source, unit: contract ? `${contract.unit.name} · ${contract.contractNumber ?? `${contract.name} · Contrato não informado`}` :
      `${unitNames.get(row.unitId)} · Nenhum contrato com o item`,
      largestWarehouse: row.quantity }] as const;
  }).filter(([, row]) => all || stockSituation(row.quantity, row.minimum) !== "normal")
    .sort(([, a], [, b]) => a.quantity - b.quantity || a.equipment.localeCompare(b.equipment, "pt-BR") || a.unit.localeCompare(b.unit, "pt-BR"));
}

export async function stockDemand(scope: AccessScope, unitId = "") {
  const requests = await db.equipmentRequest.findMany({
    where: { AND: [requestWhere(scope), { unit: { active: true }, employee: { active: true },
      ...(unitId && { unitId }), status: "WAITING_DELIVERY", equipment: { active: true } }] },
    select: { unitId: true, contractId: true, size: true, contract: { select: { contractNumber: true } }, unit: { select: { name: true } },
      equipment: { select: { id: true, name: true, certificate: true } }, quantity: true },
  });
  if (!requests.length) return [];
  const totals = new Map<string, { unit: string; equipment: string; size: string; certificate: string | null; requested: number }>();
  for (const row of requests) {
    if (!row.equipment) continue;
    const key = row.contractId ? contractBalanceKey(row.contractId, row.equipment.id, row.size) : stockKey(row.unitId, row.equipment.id, row.size);
    const unit = row.contract?.contractNumber ? `${row.unit.name} · ${row.contract.contractNumber}` : row.unit.name;
    const total = totals.get(key) ?? { unit, equipment: withSize(row.equipment.name, row.size), size: row.size, certificate: row.equipment.certificate, requested: 0 };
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

export function requestAvailability(balance: StockBalance | undefined, requested: number, byContract = false, size = "") {
  const quantity = balance?.quantity ?? 0;
  const of = size ? ` do tamanho ${size}` : "";
  if ((balance?.largestWarehouse ?? 0) >= requested) return { ready: true, label: "Disponível em estoque", tone: "active",
    detail: `Saldo disponível${of} ${byContract ? "no contrato" : "na unidade"}: ${quantity} un.` };
  if (quantity >= requested) return { ready: false, label: "Saldo dividido entre contratos", tone: "deadline-warning",
    detail: "Transfira ou reponha o saldo para atender o pedido em um único contrato." };
  return {
    ready: false,
    label: quantity ? "Saldo insuficiente" : size ? `Sem o tamanho ${size}` : "Sem saldo disponível",
    tone: quantity ? "deadline-warning" : "deadline-danger",
    detail: `Saldo disponível${of}: ${quantity} un. ${missingText(requested - quantity)} Verifique reposição ou compra.`,
  };
}
