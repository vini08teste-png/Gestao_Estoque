import Link from "next/link";
import { headers } from "next/headers";
import { QrCode } from "@/components/qr-code";
import { notFound } from "next/navigation";
import { Fragment, type ReactNode } from "react";
import { saveAlertDays } from "@/app/organization-actions";
import { ActionForm } from "@/components/action-form";
import { Brand } from "@/components/brand";
import { Icon } from "@/components/icon";
import { ContractSelect as ContractSearch } from "@/components/contract-select";
import { DashboardUnitSelect, PrintLink, PrintReportActions, ReportFilterForm } from "@/components/report-controls";
import { PageHeading } from "@/components/ui/page-heading";
import { canAdminister, type AccessScope } from "@/lib/auth";
import { db } from "@/lib/db";
import { contractStockWhere, employeesWhere, unitsWhere } from "@/lib/directory";
import { handlesStock, ownEmployeeId, pendingReceiptWhere, personalDeliveryWhere } from "@/lib/equipment-access";
import { caText, formatDay, inputDay, inUseQuantity, itemsInUse, missingText, plusDays, todayInBrazil } from "@/lib/equipment";
import { contractNumberLabel, isCompany, personalEquipmentTitle, roles } from "@/lib/organization";
import { minimumSourceLabels, requestStockAvailability, stockAlerts, stockBalances, stockDemand } from "@/lib/stock-availability";
import { personalEquipmentSummary } from "@/lib/personal-equipment-summary";
import {
  alertKind, alertLabels, canViewReports, deadlineStatus, listDeadlines, openRequestStatuses,
  defaultPeriod, individualReport, individualReportLabel, individualReportRows, periodRange, reportFilters, reportKind, reportLabels, reportPeriods, reportRows, screenReport,
  reportingContracts, reportingEmployees, reportingUnits, unitDeliveryWhere, unitRequestWhere,
  type Deadline, type Query,
} from "@/lib/reporting";

const params = (values: Record<string, string>) => "?" + new URLSearchParams(Object.entries(values).filter(([, value]) => value)).toString();

function UnitSelect({ units, selected }: { units: { id: string; name: string }[]; selected: string }) {
  return <label className="field">Unidade<select name="unidade" defaultValue={selected}>
    <option value="">Todas as unidades autorizadas</option>
    {units.map((unit) => <option value={unit.id} key={unit.id}>{unit.name}</option>)}
  </select></label>;
}

type ContractOption = { id: string; contractNumber: string | null; active: boolean; unit: { name: string } };

function ContractSelect({ contracts, selected }: { contracts: ContractOption[]; selected: string }) {
  return <label className="field">{contractNumberLabel}<select name="contrato" defaultValue={selected}>
    <option value="">Todos os contratos</option>
    {contracts.map((contract) => <option value={contract.id} key={contract.id}>
      {contract.contractNumber} · {contract.unit.name}{contract.active ? "" : " (encerrado)"}</option>)}
  </select></label>;
}

type StockShortages = Awaited<ReturnType<typeof stockAlerts>>;

function StockShortageSummary({ rows }: { rows: StockShortages }) {
  const empty = rows.filter(([, row]) => row.quantity === 0).length;
  const low = rows.length - empty;
  return <div className="stock-shortage-counts">
    {empty > 0 && <span className="badge deadline-danger">{empty} {empty === 1 ? "item zerado" : "itens zerados"}</span>}
    {low > 0 && <span className="badge deadline-warning">{low} com saldo baixo</span>}
  </div>;
}

function StockPriority({ rows, href }: { rows: StockShortages; href: string }) {
  if (!rows.length) return null;
  return <section className={`panel stock-priority${rows.some(([, row]) => row.quantity === 0) ? " stock-priority-zero" : ""}`}
    aria-labelledby="stock-priority-heading">
    <Icon name="inventory_2" />
    <div><h2 id="stock-priority-heading">Estoque baixo ou zerado</h2><StockShortageSummary rows={rows} /></div>
    <Link className="button" href={href} aria-label="Ver itens com estoque baixo ou zerado">Ver itens</Link>
  </section>;
}

/** Faixa de urgência para CA vencido ou perto de vencer, no mesmo visual do estoque baixo ou zerado. */
function CaPriority({ rows, today, thresholds, href }: { rows: Deadline[]; today: Date; thresholds: number[]; href: string }) {
  const status = rows.filter((row) => row.kind === "ca").map((row) => deadlineStatus(row, today, thresholds));
  const expired = status.filter(({ label }) => label === "Vencido").length;
  const soon = status.filter(({ label, tone }) => label !== "Vencido" && (tone === "danger" || tone === "warning")).length;
  if (!expired && !soon) return null;
  return <section className={`panel stock-priority${expired ? " stock-priority-zero" : ""}`} aria-labelledby="ca-priority-heading">
    <Icon name="shield" />
    <div><h2 id="ca-priority-heading">{expired ? "Urgente: CA fora da validade" : "CA perto de vencer"}</h2>
      <div className="stock-shortage-counts">
        {expired > 0 && <span className="badge deadline-danger">{expired} {expired === 1 ? "EPI com CA vencido" : "EPIs com CA vencido"}</span>}
        {soon > 0 && <span className="badge deadline-warning">{soon} {soon === 1 ? "vence" : "vencem"} em até {thresholds[0]} dias</span>}
      </div>
    </div>
    <Link className="button" href={href} aria-label="Ver itens com CA vencido ou perto de vencer">Ver itens</Link>
  </section>;
}

/** O que é do próprio usuário (gestor, R.O. ou administrador que também recebe EPI), separado da equipe. */
async function ownEquipment(scope: AccessScope, employeeId: string) {
  const [receipts, requests, summary] = await Promise.all([
    pendingReceiptWhere(personalDeliveryWhere(scope)).then((where) => db.delivery.count({ where })),
    db.equipmentRequest.count({ where: { companyId: scope.companyId, employeeId, status: { in: [...openRequestStatuses()] } } }),
    personalEquipmentSummary(scope),
  ]);
  return { receipts, requests, summary };
}

export async function Dashboard({ scope, unitId = "" }: { scope: AccessScope; unitId?: string }) {
  const personal = scope.role === "EMPLOYEE";
  const base = `/${scope.companyId}`;
  const today = todayInBrazil();
  // Quem também recebe EPI vê os seus itens à parte, no topo; os números da equipe deixam de contar os dele.
  const ownId = !personal && scope.role !== "WAREHOUSE" ? ownEmployeeId(scope) : "";
  const notOwn = ownId ? { employeeId: { not: ownId } } : {};
  const minePromise = ownId ? ownEquipment(scope, ownId) : null;
  const unitOptions = personal ? [] : await reportingUnits(scope);
  const unit = unitOptions.some(({ id }) => id === unitId) ? unitId : "";
  const deliveryScope = { AND: [unitDeliveryWhere(scope, unit, personal), notOwn] };
  const openRequests = { ...unitRequestWhere(scope, unit, personal), status: { in: [...openRequestStatuses()] }, ...notOwn };
  const unconfirmed = await pendingReceiptWhere(deliveryScope);
  const operationalQueue = scope.role === "SUPERVISOR" || scope.role === "WAREHOUSE";
  const [deadlines, shortages, demand, requests, receipts, deliveries, employees, summary, contracts, units, queue] = await Promise.all([
    listDeadlines(scope, { unit }),
    personal ? [] : stockAlerts(scope, unit),
    personal ? [] : stockDemand(scope, unit),
    db.equipmentRequest.groupBy({ by: ["status"], where: openRequests, _count: true }),
    db.delivery.count({ where: unconfirmed }),
    personal ? 0 : db.delivery.count({ where: { AND: [deliveryScope, { deliveredAt: { gte: plusDays(today, -29), lte: today } }] } }),
    scope.role !== "WAREHOUSE" && !personal ? db.employee.count({ where: { ...employeesWhere(scope), active: true, ...(unit && { unitId: unit }), ...(ownId && { id: { not: ownId } }) } }) : 0,
    personal ? personalEquipmentSummary(scope) : null,
    ["ADMIN", "MANAGER"].includes(scope.role) && handlesStock(scope) ? db.warehouse.count({ where: { companyId: scope.companyId, ...contractStockWhere(scope), active: true, unit: { ...unitsWhere(scope), active: true, ...(unit && { id: unit }) } } }) : 0,
    scope.role === "ADMIN" && handlesStock(scope) ? db.unit.count({ where: { ...unitsWhere(scope), active: true } }) : 0,
    operationalQueue ? db.equipmentRequest.findMany({ where: { ...openRequests, status: "WAITING_DELIVERY", equipmentId: { not: null } },
      select: { unitId: true, contractId: true, equipmentId: true, quantity: true } }) : [],
  ]);
  const balances = queue.length ? await stockBalances(scope, [...new Set(queue.map(({ unitId }) => unitId))],
    [...new Set(queue.flatMap(({ equipmentId }) => equipmentId ? [equipmentId] : []))], false, true) : new Map();
  const ready = queue.filter((row) => row.equipmentId && requestStockAvailability(balances, { ...row, equipmentId: row.equipmentId }).ready).length;
  const pending = requests.reduce((total, row) => total + row._count, 0);
  const count = (status: typeof requests[number]["status"]) => requests.find((row) => row.status === status)?._count ?? 0;
  const reportLink = (kind: "entregas" | "pendencias") => `${base}/relatorios` + params({
    tipo: kind, ...(kind === "entregas" && { inicio: inputDay(plusDays(today, -29)), fim: inputDay(today) }),
  });
  const team = scope.role === "SUPERVISOR" || scope.role === "MANAGER";
  const approval = scope.company.requestApprovalEnabled;
  const demandCard = ["Itens com falta para pedidos", demand.filter(({ missing }) => missing > 0).length,
    `${base}/alertas?tipo=demanda`, "list_alt"] as const;
  const receiptPath = personal ? `${base}/meus-epis${receipts ? "#itens-a-confirmar" : ""}` :
    team ? `${base}/colaboradores?pendencia=confirmacao` : reportLink("pendencias");
  const mine = await minePromise;
  const myCards = mine ? [
    ["Recebimentos a confirmar", mine.receipts, `${base}/meus-epis${mine.receipts ? "#itens-a-confirmar" : ""}`, "inventory_2"],
    ["Unidades de itens em uso", mine.summary?.inUse ?? 0, `${base}/meus-epis#itens-em-uso`, "shield"],
    ["Meus pedidos em aberto", mine.requests, `${base}/minhas-solicitacoes?status=aberto`, "receipt_long"],
    ...(mine.summary?.applicable ? [["Itens esperados em falta", mine.summary.missing.length, `${base}/meus-epis#itens-esperados`, "list_alt"] as const] : []),
  ] as const : [];
  const summaryTitle = personal ? "Meu resumo" : scope.role === "MANAGER" || scope.role === "SUPERVISOR" ? "Da sua equipe" :
    scope.role === "ADMIN" ? "Da operação" : "Resumo da operação";
  const cards = personal ? [
    // Com recebimento pendente, a faixa "Recebimento pendente" já mostra o número e leva à confirmação.
    ...(receipts ? [] : [["Recebimentos a confirmar", receipts, receiptPath, "inventory_2"] as const]),
    ["Unidades de itens em uso", summary?.inUse ?? 0, `${base}/meus-epis#itens-em-uso`, "shield"],
    ["Meus pedidos em aberto", pending, `${base}/minhas-solicitacoes?status=aberto`, "receipt_long"],
    ...(summary?.applicable ? [["Itens esperados em falta", summary.missing.length, `${base}/meus-epis#itens-esperados`, "list_alt"] as const] : []),
  ] as const : scope.role === "SUPERVISOR" ? [
    ...(approval ? [["Pedidos aguardando sua decisão", count("PENDING_APPROVAL"), `${base}/solicitacoes?status=PENDING_APPROVAL`, "rule"] as const] : []),
    ["Pedidos prontos para entrega", ready, `${base}/solicitacoes?fila=prontos`, "receipt_long"],
    ["Colaboradores da equipe", employees, `${base}/colaboradores?status=ativo`, "groups"],
    ["Recebimentos a confirmar", receipts, receiptPath, "inventory_2"],
  ] as const : scope.role === "WAREHOUSE" ? [
    ["Pedidos prontos para entrega", ready, `${base}/solicitacoes?fila=prontos`, "receipt_long"],
    ["Pedidos sem saldo suficiente", queue.length - ready, `${base}/solicitacoes?fila=falta-estoque`, "inventory_2"],
    ["Itens a identificar", count("WAITING_CATALOG"), `${base}/solicitacoes?status=WAITING_CATALOG`, "category"],
    ["Entregas em 30 dias", deliveries, reportLink("entregas"), "history"],
  ] as const : [
    ["Recebimentos a confirmar", receipts, receiptPath, "inventory_2"],
    ["Solicitações em aberto", pending, `${base}/solicitacoes?status=aberto`, "receipt_long"],
    ["Colaboradores ativos", employees, `${base}/colaboradores?status=ativo`, "groups"],
    ...(handlesStock(scope) ? [["Contratos ativos", contracts, `${base}/contratos`, "domain"] as const] : []),
    ...(scope.role === "ADMIN" && handlesStock(scope) ? [["Unidades ativas", units, `${base}/unidades`, "corporate_fare"] as const] : []),
  ] as const;
  // Todos são recebidos pelo primeiro nome ("Olá, Maria!"), no computador e no celular; o administrador mantém "Visão geral".
  const firstName = scope.name.trim().split(/\s+/)[0] ?? "";
  // Nomes vêm muitas vezes em maiúsculas (JOÃO → João); siglas com ponto, como R.O., ficam como estão.
  const displayName = firstName.includes(".") ? firstName :
    firstName.charAt(0).toLocaleUpperCase("pt-BR") + firstName.slice(1).toLocaleLowerCase("pt-BR");
  const greeting = scope.role === "ADMIN" ? "Visão geral" : displayName ? `Olá, ${displayName}!` : "Olá!";
  /** Leva o filtro de unidade da Visão geral para as telas que o aceitam. */
  const withUnit = (href: string) => {
    if (!unit || !/^\/[^/]+\/(alertas|relatorios|colaboradores|estoque|solicitacoes)(\?|#|$)/.test(href)) return href;
    const [path, hash = ""] = href.split("#");
    return `${path}${path.includes("?") ? "&" : "?"}unidade=${encodeURIComponent(unit)}${hash && `#${hash}`}`;
  };
  return <div className={`dashboard${personal ? " dashboard-personal" : ""}`}>
    <section className="hero">
      <div>
        <h1>{greeting}</h1>
        <p>{personal ? "Acompanhe seus equipamentos." : "Acompanhe as entregas, as solicitações e os prazos de EPI."}</p>
        <p className={`hero-context${personal ? " dashboard-desktop" : ""}`}>{scope.company.name} · <strong>{roles[scope.role]}</strong></p>
      </div>
      {!personal && unitOptions.length > 0 && <form action={base} aria-label="Filtrar visão geral por unidade">
        <DashboardUnitSelect units={unitOptions} selected={unit} />
      </form>}
    </section>
    {/* Colaborador: a mesma tela no computador e no celular — o que pede ação primeiro, sem repetir outras telas. */}
    {personal && receipts > 0 && <section className="personal-receipt" aria-labelledby="personal-receipt-title">
      <Icon name="inventory_2" />
      <div><h2 id="personal-receipt-title">Recebimento pendente</h2>
        <p>{receipts === 1 ? "Você tem 1 entrega para confirmar." : `Você tem ${receipts} entregas para confirmar.`}</p></div>
      <Link className="button primary" href={receiptPath}>Confirmar recebimento</Link>
    </section>}
    {personal && <Link className="button primary personal-request" href={`${base}/minhas-solicitacoes?edit=novo`}>Solicitar EPI</Link>}
    {mine && <section className="dashboard-overview" aria-labelledby="dashboard-mine">
      <div className="section-row">
        <div><h2 id="dashboard-mine">{personalEquipmentTitle}</h2>
          <p>Só o que é seu: os EPIs que você recebeu e os pedidos que você fez.</p></div>
        <div className="operation-actions">
          <Link className="text-action" href={`${base}/minhas-solicitacoes?edit=novo`}>Solicitar item</Link>
          <Link className="text-action" href={`${base}/meus-epis`}>Abrir {personalEquipmentTitle}</Link>
        </div>
      </div>
      <div className="stats task-stats personal-alerts">{myCards.map(([label, value, href, icon]) => <Link className="stat task-stat" key={label} href={href}>
        <span className="task-stat-icons"><span><Icon name={icon} /></span><Icon name="expand_more" /></span>
        <strong className="metric-value">{value}</strong><span className="metric-label">{label}</span>
      </Link>)}</div>
    </section>}
    <section className="dashboard-overview" aria-labelledby="dashboard-summary">
      <div className="section-row">
        <div><h2 id="dashboard-summary">{summaryTitle}</h2>
          {mine && <p>{scope.role === "ADMIN" ? "Números da operação" : "Colaboradores que você acompanha"}, sem contar os seus EPIs.</p>}</div>
        {!personal && <Link className="text-action" href={`${base}/relatorios`}>Abrir relatórios</Link>}
      </div>
      {!personal && <CaPriority rows={deadlines} today={today} thresholds={scope.company.alertDays} href={withUnit(`${base}/alertas?tipo=ca`)} />}
      {!personal && <StockPriority rows={shortages} href={withUnit(`${base}/alertas?tipo=estoque`)} />}
      <div className={`stats task-stats ${personal ? "personal-alerts" : ""}`}>{[...cards, ...(!personal ? [demandCard] : [])].map(([label, value, href, icon]) => <Link className="stat task-stat" key={label} href={withUnit(href)}>
        <span className="task-stat-icons"><span><Icon name={icon} /></span><Icon name="expand_more" /></span>
        <strong className="metric-value">{value}</strong><span className="metric-label">{label}</span>
      </Link>)}</div>
    </section>
    {personal && <section className="home-equipment" aria-labelledby="home-equipment-title">
      <h2 id="home-equipment-title">Meus equipamentos</h2>
      {summary?.items.length ? <ul>{summary.items.slice(0, 3).map((item) => <li key={item.id}>
        <Link className="panel home-equipment-row" href={`${base}/meus-epis#entrega-${item.id}`}>
          <span className="home-equipment-icon"><Icon name="shield" /></span>
          <span><strong>{item.name}</strong><small>CA {caText(item.certificate)} · {item.quantity} {item.quantity === 1 ? "unidade" : "unidades"} · Em uso</small></span>
          <span className="home-equipment-arrow"><Icon name="expand_more" /></span>
        </Link>
      </li>)}</ul> : <p className="panel empty">Nenhum equipamento em uso no momento.</p>}
      {summary && summary.items.length > 3 && <Link className="text-action" href={`${base}/meus-epis#itens-em-uso`}>Ver todos os equipamentos</Link>}
    </section>}
  </div>;
}

const alertCategories = {
  todos: "Todos os alertas",
  estoque: "Estoque baixo ou zerado",
  demanda: "Saldo para pedidos",
  ...alertLabels,
};

type AlertCategory = keyof typeof alertCategories;
const holderColumns = ["Colaborador", "Lotação", "Em uso", "Recebido em", "Situação", "Ação"];
type AlertRecord = {
  id: string;
  equipment: string;
  certificate: string | null;
  unit: string;
  status: string;
  tone: string;
  detail: ReactNode;
  action?: { href: string; label: string };
};

export async function Alerts({ scope, query }: { scope: AccessScope; query: Query }) {
  if (!canViewReports(scope)) notFound();
  const base = `/${scope.companyId}`;
  const root = `${base}/alertas`;
  const units = await reportingUnits(scope);
  const { unit, error } = reportFilters({ unidade: query.unidade }, units);
  const category = query.tipo === "estoque" || query.tipo === "demanda" ? query.tipo : alertKind(query) ?? "todos";
  const thresholds = scope.company.alertDays;
  const today = todayInBrazil();
  const [deadlines, shortages, demand] = await Promise.all([
    error ? [] : listDeadlines(scope, { unit }),
    error ? [] : stockAlerts(scope, unit),
    error ? [] : stockDemand(scope, unit),
  ]);
  const categoryLink = (type: AlertCategory) => root + params({ tipo: type === "todos" ? "" : type, unidade: unit });
  const reportPath = `${base}/relatorios` + params({ tipo: "vencimentos", unidade: unit });
  const stockAction = handlesStock(scope) ? { href: `${base}/estoque`, label: "Consultar estoque" } : undefined;
  const orderAction = { href: `${base}/solicitacoes?fila=falta-estoque`, label: "Ver pedidos com falta de estoque" };
  const records: Record<Exclude<AlertCategory, "todos">, AlertRecord[]> = {
    estoque: shortages.map(([id, row]) => ({
      id: `estoque-${id}`, ...row,
      status: row.quantity === 0 ? "Estoque zerado" : "Estoque baixo",
      tone: row.quantity === 0 ? "danger" : "warning",
      detail: <><span className="table-value">{row.quantity} / {row.minimum} un.</span>
        <progress className="alert-stock-level" value={row.quantity} max={Math.max(row.minimum, 1)} aria-hidden="true" />
        <small>{minimumSourceLabels[row.source]}</small>
      </>,
      action: stockAction && { ...stockAction, href: `${base}/estoque?${row.warehouseId ? `contrato=${encodeURIComponent(row.warehouseId)}` : `unidade=${encodeURIComponent(row.unitId)}`}` },
    })),
    demanda: demand.filter(({ missing }) => missing > 0).map((row) => ({
      ...row, id: `demanda-${row.id}`,
      status: missingText(row.missing), tone: "danger",
      detail: `${row.requested} ${row.requested === 1 ? "pedida" : "pedidas"} · ${row.available} ${row.available === 1 ? "disponível" : "disponíveis"}`, action: orderAction,
    })),
    ca: [],
    lote: [],
  };
  // Quem está com cada item de CA vencido ou a vencer: entregas com unidades ainda em uso, nas unidades consultadas.
  const caIds = deadlines.filter(({ kind }) => kind === "ca").map(({ id }) => id);
  const holders = caIds.length ? itemsInUse(await db.delivery.findMany({
    where: { equipmentId: { in: caIds }, AND: [unitDeliveryWhere(scope, unit)] },
    select: {
      id: true, equipmentId: true, quantity: true, returnedQuantity: true, replacedWithoutReturn: true, conferenceMissing: true,
      retiredQuantity: true, deliveredAt: true, size: true, contractNumber: true,
      employee: { select: { name: true, registration: true, active: true, unit: { select: { name: true } } } },
      stock: { select: { warehouse: { select: { contractNumber: true, active: true, unit: { select: { name: true } } } } } },
      historicalContract: { select: { contractNumber: true, active: true, unit: { select: { name: true } } } },
    },
    orderBy: [{ employee: { name: "asc" } }, { deliveredAt: "desc" }],
  })) : [];
  // Lotação: a unidade onde o colaborador está lotado (não a unidade de onde o item saiu).
  const holderUnit = (row: (typeof holders)[number]) => row.employee.unit.name;
  const holdersOf = (id: string) => holders.filter(({ equipmentId }) => equipmentId === id);
  const peopleCount = (rows: typeof holders) => new Set(rows.map(({ employee }) => employee.registration)).size;
  const peopleText = (count: number) => count === 1 ? "1 colaborador" : `${count} colaboradores`;
  const holderLink = (id: string) => root + params({ tipo: category === "todos" ? "" : category, unidade: unit, item: id }) + "#quem-tem";
  for (const row of deadlines) {
    const { label, tone } = deadlineStatus(row, today, thresholds);
    const withItem = row.kind === "ca" ? holdersOf(row.id) : [];
    const people = peopleCount(withItem);
    const unitsInUse = [...new Set(withItem.map(holderUnit))];
    records[row.kind].push({
      ...row, id: `${row.kind}-${row.id}`, status: label, tone,
      ...(row.kind === "ca" && { unit: unitsInUse.length > 2 ? `${unitsInUse.length} unidades` : unitsInUse.join(", ") }),
      detail: <><time dateTime={inputDay(row.due)}>{formatDay(row.due)}</time>
        <small>{row.kind === "ca" ? "Validade do CA" : `Validade do produto · ${row.reference ? `Contrato ${row.reference}` : "Contrato não informado"}`}</small>
        {row.kind === "ca" && <small>{people ? `Em uso por ${peopleText(people)}` : "Ninguém está com este item"}</small>}</>,
      // Validade do produto: sem atalho por linha, todas levariam ao mesmo relatório do botão "Relatório de vencimentos" no topo.
      ...(people > 0 && { action: { href: holderLink(row.id), label: `Ver quem tem (${people})` } }),
    });
  }
  const selected = typeof query.item === "string" ? deadlines.find((row) => row.kind === "ca" && row.id === query.item) : undefined;
  const selectedHolders = selected ? holdersOf(selected.id) : [];
  // Uma linha por colaborador (ele pode ter recebido o item em várias entregas).
  const holderPeople = [...Map.groupBy(selectedHolders, ({ employee }) => employee.registration).values()];
  const selectedExpired = Boolean(selected && selected.due < today);
  const closeHolders = root + params({ tipo: category === "todos" ? "" : category, unidade: unit });
  const all = [...records.estoque, ...records.demanda, ...records.ca, ...records.lote];
  const visible = category === "todos" ? all : records[category];
  const counts = { todos: all, ...records };
  // A coluna "Ação" só aparece quando alguma linha tem para onde ir (validades usam o botão do topo).
  const withAction = visible.some(({ action }) => action);
  const columns = ["Situação", "Equipamento", "CA", category === "estoque" ? "Unidade e contrato" : category === "ca" ? "Lotação" : "Unidade", category === "estoque" ? "Saldo / mínimo" : "Saldo / prazo",
    ...(withAction ? ["Ação"] : [])];
  const stockTone = records.estoque.some(({ tone }) => tone === "danger") ? "danger" : "warning";
  const descriptions = {
    todos: "Registros identificados",
    estoque: records.estoque.length ? "Requer atenção" : "Nenhum saldo crítico",
    demanda: "Itens com saldo insuficiente",
    ca: "Na janela consultada",
    lote: "Na janela consultada",
  };
  return <>
    <PageHeading title="Alertas" description="Estoque e validades"
      action={!error && <Link className="button" href={reportPath}>Relatório de vencimentos</Link>} />
    <form action={root} className="filters">
      {category !== "todos" && <input type="hidden" name="tipo" value={category} />}
      <UnitSelect units={units} selected={unit} />
      <button className="button" type="submit">Filtrar</button>
    </form>
    {error ? <p className="feedback error" role="alert">{error}</p> : <>
      <nav className="alert-categories" aria-label="Categorias de alertas">
        {(Object.keys(alertCategories) as AlertCategory[]).map((type) =>
          <Link className={`stat alert-category${type === "estoque" && shortages.length ? ` alert-category-${stockTone}` : ""}`}
            href={categoryLink(type)} aria-current={type === category ? "page" : undefined} prefetch={false} scroll={false} key={type}>
            <span>{alertCategories[type]}</span>
            <strong className="metric-value">{counts[type].length}</strong>
            <small>{descriptions[type]}</small>
          </Link>)}
      </nav>
      <section className="panel alert-results" aria-labelledby="identified-alerts">
        <header className="panel-heading"><h2 id="identified-alerts">Alertas identificados</h2>
          <small>{visible.length} {visible.length === 1 ? "registro" : "registros"}</small>
        </header>
        {visible.length ? <div className="table-scroll records-mobile-cards" role="region" aria-label="Lista de alertas" tabIndex={0}>
          <table role="table">
            <thead role="rowgroup"><tr role="row">{columns.map((label) => <th scope="col" role="columnheader" key={label}>{label}</th>)}</tr></thead>
            <tbody role="rowgroup">{visible.map((row) => {
              const cells = [
                <span className={`badge deadline-${row.tone || "normal"}`}>{row.status}</span>,
                <strong>{row.equipment}</strong>,
                caText(row.certificate),
                row.unit || "—",
                row.detail,
                ...(withAction ? [row.action ? <Link href={row.action.href} className="text-action">{row.action.label}</Link> : "—"] : []),
              ];
              return <tr role="row" key={row.id}>{cells.map((cell, index) => <td role="cell" key={columns[index]}>
                <span className="records-mobile-label" aria-hidden="true">{columns[index]}</span><div>{cell}</div>
              </td>)}</tr>;
            })}</tbody>
          </table>
        </div> : <p className="empty">{category === "todos" ? "Nenhum alerta identificado nas unidades consultadas." : "Nenhum alerta identificado nesta categoria."}</p>}
        <footer>Estoque mínimo por contrato: específico do contrato, senão o geral do item na unidade, senão o padrão de {scope.company.defaultStockMinimum} unidades. A ausência de alertas de validade, por si só, não comprova regularidade.</footer>
      </section>
      {selected && <section className="panel holders" id="quem-tem" aria-labelledby="quem-tem-titulo">
        <header className="panel-heading">
          <h2 id="quem-tem-titulo">Quem está com {selected.equipment}</h2>
          <Link className="text-action" href={closeHolders} scroll={false}>Fechar</Link>
        </header>
        <div className="holders-summary">
          <p><strong>CA {selected.certificate} {selectedExpired ? "venceu" : "vence"} em {formatDay(selected.due)}.</strong>{" "}
            {peopleText(peopleCount(selectedHolders))} com o item em uso{unit ? " nesta unidade" : ""}.</p>
        </div>
        {selectedHolders.length ? <div className="table-scroll records-mobile-cards" role="region" aria-label={`Colaboradores com ${selected.equipment}`} tabIndex={0}>
          <table role="table">
            <thead role="rowgroup"><tr role="row">{holderColumns.map((label) => <th scope="col" role="columnheader" key={label}>{label}</th>)}</tr></thead>
            <tbody role="rowgroup">{holderPeople.map((rows) => {
              const [first] = rows;
              const contracts = [...new Set(rows.map((row) => row.contractNumber ?? (row.stock?.warehouse ?? row.historicalContract)?.contractNumber ?? "Contrato não informado"))];
              const sizes = [...new Set(rows.map(({ size }) => size).filter(Boolean))];
              const dates = rows.map(({ deliveredAt }) => deliveredAt).sort((a, b) => a.getTime() - b.getTime());
              // deliveredAt e o prazo do CA já são datas (meia-noite UTC): comparar direto, sem converter fuso.
              const late = rows.filter((row) => row.deliveredAt > selected.due).length;
              const single = rows.length === 1 && (first.stock?.warehouse ?? first.historicalContract)?.active !== false;
              const cells = [
                <><strong>{first.employee.name}</strong><small>Matrícula {first.employee.registration}{!first.employee.active && " · Inativo"}</small></>,
                <>{holderUnit(first)}<small>{contracts.join(", ")}</small></>,
                <>{rows.reduce((sum, row) => sum + inUseQuantity(row), 0)} un.{sizes.length > 0 && <small>Tam. {sizes.join(", ")}</small>}</>,
                rows.length === 1 ? formatDay(first.deliveredAt) :
                  <>{formatDay(dates[0])} a {formatDay(dates.at(-1)!)}<small>{rows.length} entregas</small></>,
                late ? <span className="badge deadline-danger">{rows.length === 1 ? "Recebeu com o CA vencido" :
                  `${late} de ${rows.length} entregas com o CA vencido`}</span> : <span className="badge">Recebeu com o CA válido</span>,
                <span className="operation-actions">
                  <Link className="text-action" href={`${base}/entregas?q=${encodeURIComponent(first.employee.registration)}`}>Ver entregas</Link>
                  {handlesStock(scope) && single && <Link className="text-action"
                    href={`${base}/entregas?devolver=${encodeURIComponent(first.id)}&voltar=${encodeURIComponent(holderLink(selected.id))}`}>Registrar devolução</Link>}
                </span>,
              ];
              return <tr role="row" key={first.employee.registration}>{cells.map((cell, index) => <td role="cell" key={holderColumns[index]}>
                <span className="records-mobile-label" aria-hidden="true">{holderColumns[index]}</span><div>{cell}</div>
              </td>)}</tr>;
            })}</tbody>
          </table>
        </div> : <p className="empty">Ninguém está com este item nas unidades consultadas.</p>}
        <div className="holders-guide">
          <h3>O que fazer</h3>
          {selectedExpired ? <ol>
            <li><strong>Recebeu antes do vencimento:</strong> em regra, pode continuar usando enquanto o item estiver em bom estado e dentro da vida útil.
              Depois do vencimento não se compra lote novo; o sistema bloqueia novos pedidos e entradas e avisa em cada entrega.</li>
            <li><strong>Recebeu depois do vencimento</strong> (em vermelho na lista): substitua por um item com CA válido o quanto antes.</li>
            <li><strong>Desgaste, dano ou fim da vida útil:</strong> a troca já deve ser feita com um item de CA válido. O colaborador pode pedir pelo
              “Retirar de uso” ou “Precisa de troca” em Meus EPIs.</li>
            <li><strong>O fabricante renovou o CA?</strong> Atualize a validade no cadastro do item. O alerta some e pedidos e entradas voltam a ser liberados.</li>
          </ol> : <ol>
            <li>Até o vencimento, nada muda para quem já está com o item.</li>
            <li>Peça ao fornecedor o CA renovado ou escolha um item substituto antes da data. Depois dela, o sistema bloqueia novos pedidos e entradas e avisa em cada entrega.</li>
            <li>Quando o CA for renovado, atualize a validade no cadastro do item.</li>
          </ol>}
          <p className="holders-note">Confirme o procedimento com o técnico de segurança do trabalho da empresa.
            {canAdminister(scope) && <> <Link className="text-action" href={`${base}/epis?edit=${encodeURIComponent(selected.id)}`}>Abrir o cadastro do item</Link></>}</p>
        </div>
      </section>}
    </>}

    {canAdminister(scope) && <details className="panel editor deadline-settings">
      <summary>Configurar prazos de alerta</summary>
      <ActionForm action={saveAlertDays.bind(null, scope.companyId)}>
        <p>Escolha três prazos em dias, em ordem crescente, para os alertas de validade do CA e do produto.</p>
        <div className="form-grid">
          {([["short", "Prazo curto"], ["medium", "Prazo intermediário"], ["long", "Prazo mais longo"]] as const).map(([name, label], index) =>
            <label className="field" key={name}>{label}<input name={name} type="number" min={1} max={365} defaultValue={thresholds[index]} required /></label>)}
        </div>
      </ActionForm>
    </details>}
  </>;
}

const reportColumnLines: Record<string, [string, string]> = {
  "Unidade de medida": ["Unidade", "de medida"],
  "Número do contrato": ["Número", "do contrato"],
  "Data de entrega": ["Data de", "entrega"],
  "Data de devolução": ["Data de", "devolução"],
  "Rubrica do empregado": ["Rubrica do", "empregado"],
  "Rubrica de devolução": ["Rubrica de", "devolução"],
};
const reportCompactColumns = new Set([
  "Quantidade", "Unidade de medida", "Nº do CA", "Número do contrato", "Data", "Prazo", "Data de entrega", "Data de devolução",
]);

function ReportTable({ data, label, sheet = false, origin = "" }: {
  data: Awaited<ReturnType<typeof reportRows>>; label: string; sheet?: boolean; origin?: string;
}) {
  if (!data.rows.length) return <p className="empty">Nenhum registro para estes filtros.</p>;
  // Na tela, cada linha vira um cartão no celular; a ficha impressa continua em tabela.
  const cards = !sheet;
  return <div className={`table-scroll${cards ? " records-mobile-cards" : ""}`} role="region" tabIndex={0} aria-label={`Tabela de ${label}`}>
    <table className="report-table" aria-label={label} role={cards ? "table" : undefined}>
      <thead><tr>{data.columns.map((column) => {
        const lines = reportColumnLines[column];
        return <th key={column} scope="col" data-column={column}>
          {lines ? <>{lines[0]} <br />{lines[1]}</> : column}
        </th>;
      })}</tr></thead>
      <tbody>{(sheet ? data.rows : data.rows.slice(0, 200)).map((row, index) => <tr key={index}>{row.map((cell, position) => {
        const column = data.columns[position];
        return <td key={column} data-column={column} className={reportCompactColumns.has(column) ? "report-compact-value" : undefined}>
          {(() => { const content = typeof cell === "object" ? "href" in cell ? cell.code ? <Link className="acceptance-mark" href={cell.href}>
            {origin && <QrCode value={origin + cell.href} label={`QR code do aceite ${cell.code}`} />}
            <span><strong>Aceito eletronicamente</strong><span>{cell.acceptedAt}</span><span>Código: <strong>{cell.code}</strong></span></span>
          </Link> : <Link className="text-action receipt-code" href={cell.href}>{cell.label}</Link> :
            <><strong>{cell.name}</strong><small>Matrícula {cell.registration}</small></> :
            cell === "" && !sheet ? "—" : cell;
            return cards ? <div>{content}</div> : content; })()}
        </td>;
      })}</tr>)}</tbody>
    </table>
  </div>;
}

export async function Reports({ scope, query }: { scope: AccessScope; query: Query }) {
  if (!canViewReports(scope)) notFound();
  const individual = query.tipo === individualReport;
  const kind = reportKind(query);
  // Endereço absoluto do QR code do aceite na ficha impressa.
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host");
  const origin = host ? `${requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("127.0.0.1") || host.startsWith("localhost") ? "http" : "https")}://${host}` : "";
  const [units, contracts, employees] = await Promise.all([reportingUnits(scope), reportingContracts(scope), individual ? reportingEmployees(scope) : []]);
  // Entregas e pendências usam os atalhos de período; vencimentos, a janela de alerta; "em falta" não tem período; a ficha, datas livres.
  const usesPeriod = !individual && (kind === "entregas" || kind === "pendencias");
  const range = usesPeriod ? periodRange(query, defaultPeriod(kind)) : null;
  const effective = range ? { ...query, inicio: range.inicio || undefined, fim: range.fim || undefined } : query;
  const filters = reportFilters(effective, units, contracts);
  const { unit, contract, begin, end } = filters;
  const grouped = query.agrupar === undefined || (Array.isArray(query.agrupar) ? query.agrupar.includes("1") : query.agrupar !== "0");
  const selectedEmployee = typeof query.colaborador === "string" ? query.colaborador : "";
  const people = employees.filter((employee) => !unit || employee.unitId === unit);
  const employee = people.find(({ id }) => id === selectedEmployee);
  const error = filters.error ?? (individual && selectedEmployee && !employees.some(({ id }) => id === selectedEmployee) ?
    "O colaborador não está disponível no seu escopo." : undefined);
  const base = `/${scope.companyId}/relatorios`;
  // O período só passa entre abas que usam período (Entregas e Pendências); Vencimentos e Em falta não mostram datas.
  const keep = { contrato: contract?.id ?? "", unidade: unit, periodo: !range || range.period === defaultPeriod(kind) ? "" : range.period,
    inicio: range?.period === "datas" ? range.inicio : "", fim: range?.period === "datas" ? range.fim : "", agrupar: grouped ? "" : "0" };
  const tabHref = (type: string) => base + params({ ...keep, tipo: type === "entregas" ? "" : type,
    ...(type !== "entregas" && type !== "pendencias" && { periodo: "", inicio: "", fim: "" }) });
  const download = `/exportar/${scope.companyId}` + params({
    tipo: kind, unidade: unit, contrato: contract?.id ?? "", inicio: begin ? inputDay(begin) : "", fim: end ? inputDay(end) : "",
  });
  const data = error || individual ? null : await screenReport(scope, kind, filters);
  const sheet = !error && individual && employee ? await individualReportRows(scope, filters, employee.id) : null;
  const period = begin && end ? `${formatDay(begin)} a ${formatDay(end)}` :
    begin ? `A partir de ${formatDay(begin)}` : end ? `Até ${formatDay(end)}` : "Todos os registros";
  const unitName = unit ? units.find(({ id }) => id === unit)?.name : "";
  const looseGroup = (group: string) => ["Sem contrato", "Nenhum contrato", "CA do item"].some((label) => group.startsWith(label));
  const groups = data ? [...new Set(data.rows.map((row) => row.group))]
    .sort((a, b) => Number(looseGroup(a)) - Number(looseGroup(b)) || a.localeCompare(b, "pt-BR", { numeric: true })) : [];
  const tabs: [string, string][] = [...Object.entries(reportLabels), [individualReport, "Ficha individual"]];
  return <>
    <header className="report-head">
      <h1>Relatórios</h1>
      <p>O que aconteceu em cada contrato, no período escolhido.</p>
    </header>
    <nav className="report-tabs" aria-label="Relatório">
      {tabs.map(([type, label]) => <Link key={type} href={tabHref(type)} aria-current={(individual ? individualReport : kind) === type ? "page" : undefined}>{label}</Link>)}
    </nav>
    {individual ? <form action={base} className="report-bar report-bar-filters">
      <input type="hidden" name="tipo" value={individualReport} />
      <label className="field">Colaborador<select key={employee?.id ?? unit} name="colaborador" defaultValue={employee?.id ?? ""}>
        <option value="">Selecione um colaborador</option>
        {people.map((person) => <option key={person.id} value={person.id}>{person.name} · {person.registration}</option>)}
      </select></label>
      <label className="field">Data inicial<input name="inicio" type="date" defaultValue={begin && inputDay(begin)} /></label>
      <label className="field">Data final<input name="fim" type="date" defaultValue={end && inputDay(end)} /></label>
      <div className="filter-actions"><button className="button" type="submit">Gerar ficha</button>{sheet && <PrintReportActions />}</div>
    </form> : <div className="report-bar">
      <ReportFilterForm action={base}>
        {kind !== "entregas" && <input type="hidden" name="tipo" value={kind} />}
        {unit && <input type="hidden" name="unidade" value={unit} />}
        <ContractSearch name="contrato" label={contractNumberLabel} hideLabel submitOnChoose selected={contract?.id ?? ""} placeholder="Todos os contratos"
          options={contracts.filter((option) => !unit || option.unitId === unit).map((option) =>
            [option.id, `${option.contractNumber} · ${option.unit.name}${option.active ? "" : " (encerrado)"}`] as [string, string])} />
        {range && <label><span className="sr-only">Período</span><select name="periodo" defaultValue={range.period} aria-label="Período">
          {Object.entries(reportPeriods).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>}
        {range?.period === "datas" && <>
          <label><span className="sr-only">Data inicial</span><input name="inicio" type="date" aria-label="Data inicial" defaultValue={range.inicio} /></label>
          <label><span className="sr-only">Data final</span><input name="fim" type="date" aria-label="Data final" defaultValue={range.fim} /></label>
          <button className="button" type="submit">Aplicar</button>
        </>}
        {/* Desmarcada, só o "0" é enviado; marcada, vão "0" e "1" e o relatório agrupa. */}
        <input type="hidden" name="agrupar" value="0" />
        <label className="report-toggle"><input type="checkbox" name="agrupar" value="1" defaultChecked={grouped} />Agrupar por contrato</label>
        <noscript><button className="button" type="submit">Filtrar</button></noscript>
      </ReportFilterForm>
      {data && <div className="report-links"><a className="text-action" href={download}>Exportar CSV</a><PrintLink /></div>}
    </div>}
    {unitName && !individual && <p className="report-note">Unidade: {unitName} · <Link className="text-action" href={base + params({ ...keep, unidade: "", tipo: kind === "entregas" ? "" : kind })}>ver todas</Link></p>}
    {error && <p className="feedback error" role="alert">{error}</p>}
    {data && <>
      <p className="report-totals">{data.totals.map(([value, label], index) => <span key={label}>{index > 0 && " · "}<strong>{value}</strong> {label}</span>)}</p>
      <section className="report-sheet" aria-label={reportLabels[kind]}>
        {data.rows.length ? <table className="report-table" aria-label={reportLabels[kind]}>
          <thead><tr>{data.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
          <tbody>{(grouped ? groups : [""]).map((group) => <Fragment key={group || "todos"}>
            {grouped && <tr className="report-group"><th colSpan={data.columns.length} scope="rowgroup">{group}
              <span>{data.rows.find((row) => row.group === group)?.unit}</span></th></tr>}
            {data.rows.filter((row) => !grouped || row.group === group).map((row, index) => <tr key={index}>
              {row.cells.map((cell, position) => {
                const { text, note } = typeof cell === "string" ? { text: cell, note: undefined } : cell;
                const last = position === row.cells.length - 1;
                return <td key={position} data-column={data.columns[position]}>
                  {last && row.pending ? <span className="report-pending">{text}</span> : text}
                  {note && <small className="report-cell-note">{note}</small>}</td>;
              })}
            </tr>)}
          </Fragment>)}</tbody>
        </table> : <p className="empty">Nada neste período.</p>}
      </section>
    </>}
    {individual && !error && !employee && <p className="empty panel">Selecione um colaborador e clique em Gerar ficha.</p>}
    {sheet && employee && <section className="panel epi-print-sheet" aria-labelledby="epi-sheet-heading">
      <header className="epi-sheet-heading">
        {isCompany(scope.companyId) && <Brand company={scope.companyId} variant="color" />}
        <div><h2 id="epi-sheet-heading">Ficha individual de controle de EPIs</h2><p>{scope.company.name}</p></div>
      </header>
      <dl className="epi-sheet-data">
        {[
          ["Colaborador", employee.name], ["Matrícula", employee.registration], ["Função", employee.jobTitle],
          ["Unidade", employee.unit.name], ["Período", period],
        ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <ReportTable data={sheet} label={individualReportLabel} sheet origin={origin} />
      <p className="epi-print-help">Na janela de impressão, selecione <strong>Salvar como PDF</strong> para exportar.</p>
    </section>}
  </>;
}
