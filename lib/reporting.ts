import "server-only";
import { measureUnitLabel } from "./measure-units";
import type { Prisma } from "@/generated/prisma/client";
import type { AccessScope } from "@/lib/auth";
import { db } from "@/lib/db";
import { contractStockWhere, employeesWhere, unitsWhere } from "@/lib/directory";
import { operationalDeliveryWhere, ownEmployeeId, pendingReceiptWhere, personalDeliveryWhere, requestWhere } from "@/lib/equipment-access";
import { administrativelyClosedReceipt, brazilDay, caText, formatDay, itemsInUse, plusDays, refusedReceiptLabel, requestLabels, returnedLabel, todayInBrazil } from "@/lib/equipment";
import { contractNumberLabel } from "@/lib/organization";
import { historicalReceiptLabel, receiptSignaturePath } from "@/lib/receipt-signature";
import { withSize } from "@/lib/sizes";
import { stockAlerts, stockDemand } from "@/lib/stock-availability";

export const alertLabels = {
  ca: "Validade do CA",
  lote: "Validade do produto",
};

export const reportLabels = {
  entregas: "Entregas",
  pendencias: "Pendências",
  vencimentos: "Vencimentos",
  compras: "Em falta",
};
export const individualReport = "ficha";
export const individualReportLabel = "Ficha individual de EPI";

export type AlertKind = keyof typeof alertLabels;
export type ReportKind = keyof typeof reportLabels;
export type Query = Record<string, string | string[] | undefined>;
type ReportPerson = { name: string; registration: string };
type Cell = string | number | ReportPerson | { href: string; label: string; code?: string; acceptedAt?: string };
type Table = { columns: string[]; rows: Cell[][] };

export type Deadline = {
  id: string;
  kind: AlertKind;
  equipment: string;
  certificate: string | null;
  reference: string;
  unit: string;
  due: Date;
};

export function openRequestStatuses() {
  return ["WAITING_CATALOG", "PENDING_APPROVAL", "WAITING_DELIVERY"] as const;
}

export const canViewReports = (scope: AccessScope) => scope.role !== "EMPLOYEE";

export const reportingUnits = (scope: AccessScope) => db.unit.findMany({
  where: unitsWhere(scope),
  orderBy: { name: "asc" },
  select: { id: true, name: true },
});

/** Contratos (com número) que a pessoa pode ver, para o filtro dos relatórios. */
export const reportingContracts = (scope: AccessScope) => db.warehouse.findMany({
  where: { companyId: scope.companyId, ...contractStockWhere(scope), unit: unitsWhere(scope), contractNumber: { not: null } },
  select: { id: true, contractNumber: true, unitId: true, active: true, unit: { select: { name: true } } },
  orderBy: [{ contractNumber: "asc" }, { id: "asc" }],
});
type ReportContract = { id: string; contractNumber: string | null; unitId: string };

export const reportingEmployees = (scope: AccessScope) => db.employee.findMany({
  where: employeesWhere(scope),
  select: { id: true, name: true, registration: true, jobTitle: true, unitId: true, unit: { select: { name: true } } },
  orderBy: [{ name: "asc" }, { registration: "asc" }],
});

export const deliveryReportColumns = [
  "Quantidade", "Unidade de medida", "Especificação do EPI", "Nº do CA", contractNumberLabel, "Data de entrega", "Data de devolução",
] as const;

export function alertKind(query: Query): AlertKind | undefined {
  return typeof query.tipo === "string" && Object.hasOwn(alertLabels, query.tipo) ? query.tipo as AlertKind : undefined;
}

export function reportKind(query: Query): ReportKind {
  return typeof query.tipo === "string" && Object.hasOwn(reportLabels, query.tipo) ? query.tipo as ReportKind : "entregas";
}

function parseDate(raw: Query[string]) {
  if (typeof raw !== "string" || raw.startsWith("0000") || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
  const date = new Date(raw + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw ? date : undefined;
}

export function reportFilters(query: Query, units: { id: string }[], contracts: ReportContract[] = []) {
  const unit = typeof query.unidade === "string" ? query.unidade : "";
  const contractId = typeof query.contrato === "string" ? query.contrato : "";
  const chosen = contracts.find(({ id }) => id === contractId);
  const contract = chosen ? { id: chosen.id, number: chosen.contractNumber ?? "" } : undefined;
  const begin = parseDate(query.inicio);
  const end = parseDate(query.fim);
  let error: string | undefined;
  if (unit && !units.some(({ id }) => id === unit)) error = "A unidade não está disponível no seu escopo.";
  else if (contractId && !chosen) error = "O contrato não está disponível no seu escopo.";
  else if (chosen && unit && chosen.unitId !== unit) error = "O contrato escolhido não pertence à unidade selecionada.";
  else if ((query.inicio && !begin) || (query.fim && !end)) error = "Informe datas válidas.";
  else if (begin && end && begin > end) error = "A data inicial deve ser anterior ou igual à data final.";
  return { unit, contract, begin, end, error };
}

/** Entregas de um contrato: pelo estoque do contrato, pelo contrato do registro anterior ou, sem vínculo, pelo número informado. */
function contractDeliveryWhere({ id, number }: { id: string; number: string }): Prisma.DeliveryWhereInput {
  return { OR: [
    { warehouseId: id }, { historicalContractId: id },
    ...(number ? [{ warehouseId: null, historicalContractId: null, contractNumber: number }] : []),
  ] };
}

type Filters = ReturnType<typeof reportFilters>;
const daysTo = (date: Date, today: Date) => Math.round((date.getTime() - today.getTime()) / 86_400_000);

export function deadlineStatus(row: Deadline, today: Date, thresholds: number[]) {
  const days = daysTo(row.due, today);
  if (days < 0) return { label: "Vencido", tone: "danger" };
  if (days === 0) return { label: "Hoje", tone: "danger" };
  const bucket = thresholds.find((threshold) => days <= threshold);
  return {
    label: days === 1 ? "Em 1 dia" : `Em ${days} dias`,
    tone: bucket === thresholds[0] ? "warning" : bucket === thresholds[1] ? "info" : "",
  };
}

export function unitDeliveryWhere(scope: AccessScope, unit = "", personal = false): Prisma.DeliveryWhereInput {
  if (personal || scope.role === "EMPLOYEE") return personalDeliveryWhere(scope);
  const access = operationalDeliveryWhere(scope);
  return unit ? { AND: [access, { OR: [{ stock: { warehouse: { unitId: unit } } }, { historicalContract: { unitId: unit } },
    { warehouseId: null, historicalContractId: null, employee: { unitId: unit } }] }] } : access;
}

export function unitRequestWhere(scope: AccessScope, unit = "", personal = false): Prisma.EquipmentRequestWhereInput {
  if (personal || scope.role === "EMPLOYEE") return { companyId: scope.companyId, employeeId: ownEmployeeId(scope) };
  return { ...requestWhere(scope), ...(unit && { unitId: unit }) };
}

export async function listDeadlines(scope: AccessScope, {
  unit = "", contract = "", kind, cutoff = plusDays(todayInBrazil(), scope.company.alertDays.at(-1) ?? 30),
}: { unit?: string; contract?: string; kind?: AlertKind; cutoff?: Date } = {}): Promise<Deadline[]> {
  const companyId = scope.companyId;
  if (!canViewReports(scope)) return [];
  const need = (type: AlertKind) => !kind || kind === type;
  const location = { ...unitsWhere(scope), ...(unit && { AND: [{ id: unit }] }) };
  // O filtro de contrato entra em AND para não substituir a restrição de contratos do R.O.
  const place: Prisma.WarehouseWhereInput = { ...contractStockWhere(scope), unit: location, ...(contract && { AND: [{ id: contract }] }) };
  const scoped = Boolean(unit || contract || !scope.allUnits);
  // CA também importa quando a equipe está usando o item, mesmo sem saldo dele no contrato (ex.: ficha antiga).
  const inUse = need("ca") && scoped ? [...new Set(itemsInUse(await db.delivery.findMany({
    where: { AND: [unitDeliveryWhere(scope, unit), ...(contract ? [{ OR: [{ warehouseId: contract }, { historicalContractId: contract }] }] : []),
      { voidedAt: null, equipment: { companyId, category: "EPI", active: true, caExpiresAt: { lte: cutoff } } }] },
    select: { equipmentId: true, quantity: true, returnedQuantity: true, replacedWithoutReturn: true, conferenceMissing: true, retiredQuantity: true },
  })).map(({ equipmentId }) => equipmentId))] : [];
  const [certificates, lots] = await Promise.all([
    need("ca") ? db.equipment.findMany({
      where: {
        companyId, category: "EPI", active: true, caExpiresAt: { lte: cutoff },
        ...(scoped && { OR: [{ lots: { some: { stocks: { some: { warehouse: place } } } } }, { id: { in: inUse } }] }),
      },
      select: { id: true, name: true, certificate: true, caExpiresAt: true },
    }) : [],
    need("lote") ? db.stock.findMany({
      where: { companyId, quantity: { gt: 0 }, warehouse: place, lot: { expiresAt: { lte: cutoff }, equipment: { active: true } } },
      select: {
        warehouseId: true, lotId: true,
        warehouse: { select: { contractNumber: true, unit: { select: { name: true } } } },
        lot: { select: { expiresAt: true, size: true, equipment: { select: { name: true, certificate: true } } } },
      },
    }) : [],
  ]);
  const result: Deadline[] = [
    ...certificates.flatMap((row) => row.caExpiresAt && row.certificate ? [{
      id: row.id, kind: "ca" as const, equipment: row.name, certificate: row.certificate, reference: row.certificate, unit: "", due: row.caExpiresAt,
    }] : []),
    ...lots.flatMap((row) => row.lot.expiresAt ? [{
      id: row.warehouseId + "/" + row.lotId, kind: "lote" as const, equipment: withSize(row.lot.equipment.name, row.lot.size), certificate: row.lot.equipment.certificate,
      reference: row.warehouse.contractNumber ?? "", unit: row.warehouse.unit.name, due: row.lot.expiresAt,
    }] : []),
  ];
  return result.sort((a, b) => a.due.getTime() - b.due.getTime() || a.equipment.localeCompare(b.equipment, "pt-BR"));
}

async function deliveredItems(scope: AccessScope, filters: Filters, kind: ReportKind | typeof individualReport, employeeId?: string) {
  const access = unitDeliveryWhere(scope, filters.unit);
  const period = { deliveredAt: { gte: filters.begin, lte: filters.end } };
  const deliveryScope = { AND: [access, period] };
  return db.delivery.findMany({
    where: { AND: [
      kind === "pendencias" ? await pendingReceiptWhere(deliveryScope) : deliveryScope,
      ...(kind === individualReport ? [{ employeeId, equipment: { category: "EPI" as const } }] : []),
      ...(filters.contract ? [contractDeliveryWhere(filters.contract)] : []),
    ] },
    select: {
      id: true, deliveredAt: true, quantity: true, returnedQuantity: true, contractNumber: true, size: true,
      receiptClosureReason: true,
      employee: { select: { name: true, registration: true, unit: { select: { name: true } } } },
      equipment: { select: { name: true, certificate: true, measureUnit: true } },
      stock: { select: { warehouse: { select: { contractNumber: true, unit: { select: { name: true } } } } } },
      historicalContract: { select: { unit: { select: { name: true } } } },
      receipt: { select: { historical: true, verificationCode: true, confirmedAt: true, acceptance: { select: { code: true, confirmedAt: true } } } },
      returns: { select: { returnedAt: true, condition: true }, orderBy: { returnedAt: "asc" } },
      independentReturns: { select: { returnedAt: true, quantity: true, condition: true }, orderBy: { returnedAt: "asc" } },
      // "Não confirmar" grava uma retirada antes de qualquer confirmação: a entrega deixa de estar aguardando.
      retirements: { select: { id: true }, take: 1 },
    },
    orderBy: [{ deliveredAt: "desc" }, { id: "desc" }],
  });
}

function deliveryCells(row: Awaited<ReturnType<typeof deliveredItems>>[number]) {
  const dates = [...new Set([...row.returns, ...row.independentReturns].sort((a, b) => a.returnedAt.getTime() - b.returnedAt.getTime())
    .map(({ returnedAt }) => formatDay(returnedAt)))];
  const contractNumber = row.contractNumber ?? row.stock?.warehouse.contractNumber ?? "";
  return [row.quantity, measureUnitLabel(row.equipment.measureUnit), withSize(row.equipment.name, row.size), row.equipment.certificate ?? "", contractNumber, formatDay(row.deliveredAt), dates.join("\n")] as const;
}

const dateTimeBrazil = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

export async function individualReportRows(scope: AccessScope, filters: Filters, employeeId: string): Promise<Table> {
  const [quantity, measure, item, ca, contract, delivery, returned] = deliveryReportColumns;
  const columns = [quantity, measure, item, ca, contract, delivery, "Rubrica do empregado", returned, "Rubrica de devolução", "Recebimento"];
  const rows = await deliveredItems(scope, filters, individualReport, employeeId);
  return { columns, rows: rows.map((row) => {
    const [quantity, measure, item, ca, contract, delivery, returned] = deliveryCells(row);
    // Aceite eletrônico com termo: código curto, data e hora e QR code para o comprovante (que exige login).
    const acceptance = row.receipt?.acceptance;
    const signature = acceptance ? {
      href: receiptSignaturePath(scope.companyId, row.id), code: acceptance.code, acceptedAt: dateTimeBrazil.format(acceptance.confirmedAt),
      label: `Aceito eletronicamente em ${dateTimeBrazil.format(acceptance.confirmedAt)} · Código ${acceptance.code}`,
    } : row.receipt?.verificationCode ? {
      href: receiptSignaturePath(scope.companyId, row.id), label: `Assinatura eletrônica · ${row.receipt.verificationCode}`,
    } : "";
    const receipt = row.receipt ? row.receipt.historical ? "Registro anterior" : formatDay(brazilDay(row.receipt.confirmedAt)) :
      row.receiptClosureReason ? administrativelyClosedReceipt : !row.stock ? "" : row.retirements.length ? refusedReceiptLabel : "Aguardando confirmação";
    return [quantity, measure, item, ca, contract, delivery, signature, returned, "", receipt];
  }) };
}

export async function reportRows(scope: AccessScope, kind: ReportKind, filters: Filters): Promise<Table> {
  const { unit, contract, begin, end } = filters;
  const company = scope.company.name;
  const inPeriod = (date: Date) => (!begin || date >= begin) && (!end || date <= end);

  if (kind === "vencimentos") {
    const rows = await listDeadlines(scope, { unit, contract: contract?.id, cutoff: end });
    const today = todayInBrazil();
    return {
      columns: ["Empresa", "Tipo de alerta", "Item", "CA", "Contrato", "Unidade", "Prazo", "Situação"],
      rows: rows.filter((row) => inPeriod(row.due)).map((row) => [
        company, alertLabels[row.kind], row.equipment, caText(row.certificate), row.kind === "lote" ? row.reference || "Não informado" : "—", row.unit, formatDay(row.due),
        deadlineStatus(row, today, scope.company.alertDays).label,
      ]),
    };
  }

  if (kind === "compras") return purchaseRows(scope, filters);

  const deliveries = await deliveredItems(scope, filters, kind);
  if (kind === "entregas") return {
    columns: ["Colaborador", ...deliveryReportColumns, "Empresa", "Unidade", "Recebimento"],
    rows: deliveries.map((row) => [
      row.employee, ...deliveryCells(row), company, row.stock?.warehouse.unit.name ?? row.historicalContract?.unit.name ?? row.employee.unit.name,
      deliveryStatus(row),
    ]),
  };

  const requests = await db.equipmentRequest.findMany({
    where: { ...unitRequestWhere(scope, unit), ...(contract && { contractId: contract.id }), status: { in: [...openRequestStatuses()] } },
    select: { openedAt: true, requestedItem: true, status: true, quantity: true, size: true,
      unit: { select: { name: true } }, employee: { select: { name: true, registration: true } }, equipment: { select: { name: true, certificate: true } } },
    orderBy: [{ openedAt: "desc" }, { id: "desc" }],
  });
  const pending = [
    ...requests.map((row) => ({
      date: brazilDay(row.openedAt), type: "Solicitação", unit: row.unit.name, employee: row.employee,
      equipment: withSize(row.equipment?.name ?? row.requestedItem ?? "", row.size), certificate: row.equipment?.certificate, quantity: row.quantity, status: requestLabels[row.status],
    })),
    ...deliveries.map((row) => ({
      date: row.deliveredAt, type: "Recebimento", unit: row.stock?.warehouse.unit.name ?? row.historicalContract?.unit.name ?? row.employee.unit.name, employee: row.employee,
      equipment: withSize(row.equipment.name, row.size), certificate: row.equipment.certificate, quantity: row.quantity, status: "Aguardando confirmação",
    })),
  ];
  return {
    columns: ["Empresa", "Unidade", "Tipo", "Colaborador", "Item", "CA", "Quantidade", "Data", "Situação"],
    rows: pending.filter((row) => inPeriod(row.date)).sort((a, b) => b.date.getTime() - a.date.getTime()).map((row) => [
      company, row.unit, row.type, row.employee, row.equipment, caText(row.certificate), row.quantity, formatDay(row.date), row.status,
    ]),
  };
}

/**
 * Em falta, por contrato, item e tamanho: soma o que está pedido (aguardando entrega) com o que falta para o mínimo.
 * Comprar = pedidos + mínimo − disponível. Ter 3 PP não cobre um pedido de GG: cada tamanho é uma linha.
 */
async function purchaseList(scope: AccessScope, { unit, contract }: Filters) {
  // Todas as posições (não só as abaixo do mínimo): um pedido pode consumir o saldo e levar o item para baixo do mínimo.
  const [alerts, demand] = await Promise.all([stockAlerts(scope, unit, contract?.id ?? "", true), stockDemand(scope, unit)]);
  type Row = { unit: string; equipment: string; certificate: string | null; available: number; requested: number; minimum: number | null };
  const rows = new Map<string, Row>();
  for (const [key, row] of alerts) {
    rows.set(key, { unit: row.unit, equipment: row.equipment, certificate: row.certificate, available: row.quantity, requested: 0, minimum: row.minimum });
  }
  for (const row of demand) {
    const [tag, contractId] = JSON.parse(row.id) as string[];
    if (contract && (tag !== "contract" || contractId !== contract.id)) continue;
    const current = rows.get(row.id);
    if (current) current.requested += row.requested;
    else rows.set(row.id, { unit: row.unit, equipment: row.equipment, certificate: row.certificate, available: row.available, requested: row.requested, minimum: null });
  }
  return [...rows.values()].map((row) => {
    const buy = Math.max(0, row.requested + (row.minimum ?? 0) - row.available);
    const reason = row.requested > row.available ? "Pedidos sem saldo" : row.minimum !== null && row.available < row.minimum ? "Abaixo do mínimo" :
      row.available === 0 ? "Sem estoque (sem mínimo definido)" : row.requested ? "Pedidos deixam abaixo do mínimo" : "Pedidos aguardando";
    return { ...row, buy, reason };
  }).filter((row) => row.buy > 0 || row.available === 0)
    .sort((a, b) => a.unit.localeCompare(b.unit, "pt-BR") || a.equipment.localeCompare(b.equipment, "pt-BR"));
}

async function purchaseRows(scope: AccessScope, filters: Filters): Promise<Table> {
  const list = await purchaseList(scope, filters);
  return {
    columns: ["Unidade · contrato", "Item", "Comprar", "Motivo", "Disponível", "Pedidos aguardando", "Mínimo", "CA"],
    rows: list.map((row) => [row.unit, row.equipment, row.buy || "Avaliar", row.reason, row.available, row.requested,
      row.minimum === null ? "—" : row.minimum, caText(row.certificate)]),
  };
}

/** Linha da tela de Relatórios: o grupo é o contrato; cada relatório tem suas colunas, sempre com o CA. A exportação continua completa. */
export type ScreenCell = string | { text: string; note?: string };
export type ScreenRow = { group: string; unit: string; cells: ScreenCell[]; pending: boolean };
export type ScreenReport = { columns: string[]; rows: ScreenRow[]; totals: [number, string][] };

type DeliveredItem = Awaited<ReturnType<typeof deliveredItems>>[number];
/** Situação da entrega, a mesma na tela e no CSV. */
function deliveryStatus(row: DeliveredItem) {
  if (row.receiptClosureReason) return administrativelyClosedReceipt;
  if (row.returnedQuantity === row.quantity) return returnedLabel([...row.returns, ...row.independentReturns]);
  if (row.receipt) return row.receipt.historical ? historicalReceiptLabel : "Confirmado";
  if (!row.stock) return "Entrega anterior";
  return row.retirements.length ? refusedReceiptLabel : "Aguardando confirmação";
}
const quantityText = (quantity: number, unit: string | null | undefined) => `${quantity} ${measureUnitLabel(unit).toLocaleLowerCase("pt-BR")}`;
const person = (employee: { name: string; registration?: string | null }): ScreenCell =>
  ({ text: employee.name, note: employee.registration ? `Mat. ${employee.registration}` : undefined });
const deliveryGroup = (row: DeliveredItem) => ({ group: row.contractNumber ?? row.stock?.warehouse.contractNumber ?? "Sem contrato",
  unit: row.stock?.warehouse.unit.name ?? row.historicalContract?.unit.name ?? row.employee.unit.name });
const sinceText = (days: number) => days <= 0 ? "Hoje" : days === 1 ? "1 dia" : `${days} dias`;
const plural = (count: number, one: string, many: string) => [count, count === 1 ? one : many] as [number, string];

export async function screenReport(scope: AccessScope, kind: ReportKind, filters: Filters): Promise<ScreenReport> {
  const { unit, contract, begin, end } = filters;
  const today = todayInBrazil();
  const inPeriod = (date: Date) => (!begin || date >= begin) && (!end || date <= end);
  if (kind === "entregas") {
    const rows = (await deliveredItems(scope, filters, kind)).map((row) => {
      const status = deliveryStatus(row);
      const code = row.receipt?.acceptance?.code ?? row.receipt?.verificationCode;
      const confirmed = row.receipt && !row.receipt.historical ? [formatDay(brazilDay(row.receipt.confirmedAt)), code && `cód. ${code}`].filter(Boolean).join(" · ") : undefined;
      const returned = [...new Set([...row.returns, ...row.independentReturns].map(({ returnedAt }) => formatDay(returnedAt)))];
      return { ...deliveryGroup(row), pending: status === "Aguardando confirmação", cells: [
        person(row.employee), withSize(row.equipment.name, row.size), caText(row.equipment.certificate), quantityText(row.quantity, row.equipment.measureUnit),
        formatDay(row.deliveredAt),
        returned.length ? { text: returned.join(", "), note: row.returnedQuantity < row.quantity ? `${row.returnedQuantity} de ${row.quantity}` : undefined } : "—",
        { text: status, note: confirmed },
      ] };
    });
    return { columns: ["Colaborador", "Item", "CA", "Qtd.", "Entregue em", "Devolução", "Recebimento"], rows, totals: [
      plural(rows.length, "entrega", "entregas"), // Pessoas, não nomes: dois "CARLOS SILVA" com matrículas diferentes contam como dois.
      plural(new Set(rows.map((row) => { const cell = row.cells[0] as { text: string; note?: string }; return `${cell.text}|${cell.note ?? ""}`; })).size, "colaborador", "colaboradores"),
      plural(rows.filter((row) => row.pending).length, "aguardando confirmação", "aguardando confirmação")] };
  }
  if (kind === "pendencias") {
    const [requests, receipts] = await Promise.all([
      db.equipmentRequest.findMany({
        where: { ...unitRequestWhere(scope, unit), ...(contract && { contractId: contract.id }), status: { in: [...openRequestStatuses()] } },
        select: { openedAt: true, requestedItem: true, status: true, quantity: true, size: true, unit: { select: { name: true } },
          contract: { select: { contractNumber: true } }, employee: { select: { name: true, registration: true } },
          equipment: { select: { name: true, certificate: true, measureUnit: true } } },
      }),
      deliveredItems(scope, filters, "pendencias"),
    ]);
    const opened = requests.filter((row) => inPeriod(brazilDay(row.openedAt)));
    const rows = [
      ...opened.map((row) => { const since = brazilDay(row.openedAt); return { date: since, row: {
        group: row.contract?.contractNumber ?? "Sem contrato", unit: row.unit.name, pending: row.status === "WAITING_DELIVERY",
        cells: [person(row.employee), withSize(row.equipment?.name ?? row.requestedItem ?? "", row.size), caText(row.equipment?.certificate),
          quantityText(row.quantity, row.equipment?.measureUnit), formatDay(since), sinceText(daysTo(today, since)),
          { text: requestLabels[row.status], note: "Pedido" }] } }; }),
      ...receipts.map((row) => ({ date: row.deliveredAt, row: { ...deliveryGroup(row), pending: true,
        cells: [person(row.employee), withSize(row.equipment.name, row.size), caText(row.equipment.certificate),
          quantityText(row.quantity, row.equipment.measureUnit), formatDay(row.deliveredAt), sinceText(daysTo(today, row.deliveredAt)),
          { text: "Aguardando confirmação", note: "Entregue, falta o colaborador confirmar" }] } })),
    ].sort((a, b) => a.date.getTime() - b.date.getTime()).map(({ row }) => row);
    return { columns: ["Colaborador", "Item", "CA", "Qtd.", "Desde", "Em aberto", "Situação"], rows, totals: [
      plural(opened.length, "pedido em aberto", "pedidos em aberto"), plural(receipts.length, "confirmação pendente", "confirmações pendentes")] };
  }
  if (kind === "vencimentos") {
    const rows = (await listDeadlines(scope, { unit, contract: contract?.id, cutoff: end })).filter((row) => inPeriod(row.due)).map((row) => {
      const status = deadlineStatus(row, today, scope.company.alertDays);
      return { group: row.kind === "lote" ? row.reference || "Sem contrato" : "CA do item (todos os contratos)", unit: row.unit,
        pending: status.tone === "danger", cells: [row.equipment, caText(row.certificate),
          row.kind === "lote" ? "Validade do produto (lote em estoque)" : "Validade do CA", formatDay(row.due), status.label] };
    });
    return { columns: ["Item", "CA", "O que vence", "Vence em", "Situação"], rows, totals: [
      plural(rows.length, "vencimento", "vencimentos"), plural(rows.filter((row) => row.pending).length, "vencido ou vence hoje", "vencidos ou vencem hoje")] };
  }
  const rows = (await purchaseList(scope, filters)).map((row) => {
    const [unitName, ...rest] = row.unit.split(" · ");
    return { group: rest.join(" · ") || "Sem contrato", unit: unitName, pending: row.reason === "Pedidos sem saldo",
      cells: [row.equipment, caText(row.certificate), String(row.available), row.minimum == null ? "—" : String(row.minimum), String(row.requested),
        row.buy ? String(row.buy) : "Avaliar", row.reason] };
  });
  return { columns: ["Item", "CA", "Em estoque", "Mínimo", "Pedidos", "Falta", "Motivo"], rows, totals: [
    plural(rows.length, "item em falta", "itens em falta"), plural(rows.reduce((sum, row) => sum + (Number(row.cells[5]) || 0), 0), "unidade a repor", "unidades a repor")] };
}

/** Período por atalho: este mês, mês passado, últimos 90 dias, todo o período ou datas escolhidas. */
export const reportPeriods = { mes: "Este mês", anterior: "Mês passado", "90": "Últimos 90 dias", todos: "Todo o período", datas: "Escolher datas…" } as const;
export type ReportPeriod = keyof typeof reportPeriods;
/** Pendências são um acúmulo: por padrão mostram tudo; entregas, o mês atual. */
export const defaultPeriod = (kind: ReportKind): ReportPeriod => kind === "pendencias" ? "todos" : "mes";
export function periodRange(query: Query, fallback: ReportPeriod = "mes"): { period: ReportPeriod; inicio: string; fim: string } {
  const raw = typeof query.periodo === "string" ? query.periodo : "";
  const chosen = typeof query.inicio === "string" || typeof query.fim === "string";
  const period: ReportPeriod = Object.hasOwn(reportPeriods, raw) ? raw as ReportPeriod : chosen ? "datas" : fallback;
  const today = todayInBrazil();
  const day = (date: Date) => date.toISOString().slice(0, 10);
  const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  if (period === "mes") return { period, inicio: day(first), fim: day(today) };
  if (period === "anterior") return { period, inicio: day(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1))), fim: day(plusDays(first, -1)) };
  if (period === "90") return { period, inicio: day(plusDays(today, -89)), fim: day(today) };
  if (period === "todos") return { period, inicio: "", fim: "" };
  return { period, inicio: typeof query.inicio === "string" ? query.inicio : "", fim: typeof query.fim === "string" ? query.fim : "" };
}

function csvCell(value: Cell) {
  const text = typeof value === "object" ? ("href" in value ? value.label : `${value.name} · ${value.registration}`) : String(value);
  const protectedText = typeof value !== "number" && (/^[\t\r\n]/.test(text) || /^[=+@-]/.test(text.trimStart())) ? "'" + text : text;
  return '"' + protectedText.replace(/"/g, '""') + '"';
}

export function encodeCsv(table: Table) {
  return "\uFEFF" + [table.columns, ...table.rows].map((row) => row.map(csvCell).join(";")).join("\r\n") + "\r\n";
}
