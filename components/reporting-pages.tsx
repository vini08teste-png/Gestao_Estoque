import Link from "next/link";
import { headers } from "next/headers";
import { QrCode } from "@/components/qr-code";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { saveAlertDays } from "@/app/organization-actions";
import { ActionForm } from "@/components/action-form";
import { Brand } from "@/components/brand";
import { Icon } from "@/components/icon";
import { DashboardUnitSelect, PrintReportActions, ReportTypeSelect } from "@/components/report-controls";
import { PageHeading } from "@/components/ui/page-heading";
import { canAdminister, type AccessScope } from "@/lib/auth";
import { db } from "@/lib/db";
import { contractStockWhere, employeesWhere, unitsWhere } from "@/lib/directory";
import { conferenceQueue, handlesStock, hasPersonalEquipment, pendingReceiptWhere } from "@/lib/equipment-access";
import { administrativelyClosedReceipt, formatDay, inputDay, plusDays, remainingItemQuantity, requestLabels, todayInBrazil } from "@/lib/equipment";
import { isCompany, personalEquipmentTitle, roles } from "@/lib/organization";
import { historicalReceiptLabel } from "@/lib/receipt-signature";
import { defaultStockMinimum, minimumSourceLabels, requestStockAvailability, stockAlerts, stockBalances, stockDemand } from "@/lib/stock-availability";
import { personalEquipmentSummary } from "@/lib/personal-equipment-summary";
import {
  alertKind, alertLabels, canViewReports, deadlineStatus, listDeadlines, openRequestStatuses,
  individualReport, individualReportLabel, individualReportRows, reportFilters, reportKind, reportLabels, reportRows,
  reportingEmployees, reportingUnits, unitDeliveryWhere, unitRequestWhere,
  type AlertKind, type Deadline, type Query,
} from "@/lib/reporting";

const params = (values: Record<string, string>) => "?" + new URLSearchParams(Object.entries(values).filter(([, value]) => value)).toString();

function UnitSelect({ units, selected }: { units: { id: string; name: string }[]; selected: string }) {
  return <label className="field">Unidade<select name="unidade" defaultValue={selected}>
    <option value="">Todas as unidades autorizadas</option>
    {units.map((unit) => <option value={unit.id} key={unit.id}>{unit.name}</option>)}
  </select></label>;
}

function AlertCards({ rows, root, selectedUnit }: {
  rows: Deadline[]; root: string; selectedUnit: string;
}) {
  const types = Object.keys(alertLabels) as AlertKind[];
  return <div className="stats">
    {types.map((type) => <Link key={type} className="stat" href={root + params({ tipo: type, unidade: selectedUnit })}>
      <span className="metric-label">{alertLabels[type]}</span>
      <strong className="metric-value">{rows.filter((row) => row.kind === type).length}</strong>
    </Link>)}
  </div>;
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

export async function Dashboard({ scope, unitId = "" }: { scope: AccessScope; unitId?: string }) {
  const personal = scope.role === "EMPLOYEE";
  const base = `/${scope.companyId}`;
  const today = todayInBrazil();
  const unitOptions = personal ? [] : await reportingUnits(scope);
  const unit = unitOptions.some(({ id }) => id === unitId) ? unitId : "";
  const deliveryScope = unitDeliveryWhere(scope, unit, personal);
  const openRequests = { ...unitRequestWhere(scope, unit, personal), status: { in: [...openRequestStatuses()] } };
  const unconfirmed = await pendingReceiptWhere(deliveryScope);
  const deliveryFields = {
    id: true, quantity: true, returnedQuantity: true, replacedWithoutReturn: true, deliveredAt: true, warehouseId: true, receiptClosureReason: true, receipt: { select: { historical: true } },
    employee: { select: { name: true } }, equipment: { select: { name: true } },
  } as const;
  const operationalQueue = scope.role === "SUPERVISOR" || scope.role === "WAREHOUSE";
  const [deadlines, shortages, demand, requests, receipts, deliveries, employees, latest, pendingRequests, pendingReceipts, summary, contracts, units, queue] = await Promise.all([
    listDeadlines(scope, { unit }),
    personal ? [] : stockAlerts(scope, unit),
    personal ? [] : stockDemand(scope, unit),
    db.equipmentRequest.groupBy({ by: ["status"], where: openRequests, _count: true }),
    db.delivery.count({ where: unconfirmed }),
    personal ? 0 : db.delivery.count({ where: { AND: [deliveryScope, { deliveredAt: { gte: plusDays(today, -29), lte: today } }] } }),
    scope.role !== "WAREHOUSE" && !personal ? db.employee.count({ where: { ...employeesWhere(scope), active: true, ...(unit && { unitId: unit }) } }) : 0,
    db.delivery.findMany({
      where: deliveryScope, select: deliveryFields, take: 4,
      orderBy: [{ deliveredAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    }),
    db.equipmentRequest.findMany({
      where: openRequests, take: 2, orderBy: [{ openedAt: "desc" }, { id: "desc" }],
      select: {
        id: true, quantity: true, status: true, requestedItem: true,
        employee: { select: { name: true } }, equipment: { select: { name: true } },
      },
    }),
    db.delivery.findMany({
      where: unconfirmed, select: deliveryFields, take: 2,
      orderBy: [{ deliveredAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    }),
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
  const reviewTotal = personal ? summary?.toReview ?? 0 : (await conferenceQueue(deliveryScope)).reduce((sum, row) => sum + remainingItemQuantity(row), 0);
  const cards = personal ? [
    ["Recebimentos a confirmar", receipts, receiptPath, "inventory_2"],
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
  const taskLinks = {
    ADMIN: [["Gerenciar acessos", "/usuarios"], ["Consultar estoque", "/estoque"]],
    MANAGER: [["Ver equipe", "/colaboradores"], ["Consultar estoque", "/estoque"]],
    SUPERVISOR: [approval ? ["Aprovar pedidos", "/solicitacoes?status=PENDING_APPROVAL"] : ["Ver fila de entregas", "/solicitacoes?status=WAITING_DELIVERY"],
      ["Ver minha equipe", "/colaboradores"], ["Ver itens faltantes", "/colaboradores?pendencia=faltantes"], ["Consultar estoque", "/estoque"]],
    WAREHOUSE: [["Ver fila de entregas", "/solicitacoes?status=WAITING_DELIVERY"], ["Registrar entrada", "/estoque?acao=entrada"]],
    EMPLOYEE: [["Solicitar item", "/minhas-solicitacoes?edit=novo"], [personalEquipmentTitle, "/meus-epis"]],
  }[scope.role];
  /** Leva o filtro de unidade da Visão geral para as telas que o aceitam. */
  const withUnit = (href: string) => {
    if (!unit || !/^\/[^/]+\/(alertas|relatorios|colaboradores|estoque|solicitacoes)(\?|#|$)/.test(href)) return href;
    const [path, hash = ""] = href.split("#");
    return `${path}${path.includes("?") ? "&" : "?"}unidade=${encodeURIComponent(unit)}${hash && `#${hash}`}`;
  };
  const requestPath = `${base}/${personal ? "minhas-solicitacoes" : "solicitacoes"}`;
  const historyPath = `${base}/${personal ? "meus-epis" : "entregas"}`;
  const detail = (person: string, quantity: number) => personal ? `Qtd. ${quantity}` : `${person} · Qtd. ${quantity}`;
  return <div className={`dashboard${personal ? " dashboard-personal" : ""}`}>
    <section className="hero">
      <div>
        <h1>{personal ? <><span className="dashboard-desktop">Visão geral</span><span className="dashboard-mobile">Olá, {scope.name.trim().split(/\s+/)[0]}!</span></> : "Visão geral"}</h1>
        <p><span className={personal ? "dashboard-desktop" : undefined}>Acompanhe as entregas, as solicitações e os prazos de EPI.</span>
          {personal && <span className="dashboard-mobile">Acompanhe seus equipamentos.</span>}</p>
        <p className={`hero-context${personal ? " dashboard-desktop" : ""}`}>{scope.company.name} · <strong>{roles[scope.role]}</strong></p>
      </div>
      {!personal && unitOptions.length > 0 && <form action={base} aria-label="Filtrar visão geral por unidade">
        <DashboardUnitSelect units={unitOptions} selected={unit} />
      </form>}
    </section>
    {personal && receipts > 0 && <section className="dashboard-mobile mobile-receipt" aria-labelledby="mobile-receipt-title">
      <h2 id="mobile-receipt-title"><Icon name="inventory_2" />Recebimento pendente</h2>
      <p>{receipts === 1 ? "Você tem 1 entrega para confirmar." : `Você tem ${receipts} entregas para confirmar.`}</p>
      <Link className="button primary" href={receiptPath}>Conferir recebimento</Link>
    </section>}
    {personal && <div className="operation-actions personal-home-actions dashboard-desktop">
      {taskLinks.map(([label, path], index) => <Link className={`button${index === 0 ? " primary" : ""}`} href={base + path} key={path}>{label}</Link>)}
    </div>}
    {!personal && <StockPriority rows={shortages} href={withUnit(`${base}/alertas?tipo=estoque`)} />}
    <section className="dashboard-overview" aria-labelledby="dashboard-summary">
      <div className="section-row">
        <h2 id="dashboard-summary">{personal ? "Meu resumo" : "Resumo da operação"}</h2>
        {!personal && <Link className="text-action" href={`${base}/relatorios`}>Abrir relatórios</Link>}
      </div>
      <div className={`stats task-stats ${personal ? "personal-alerts" : ""}`}>{[...cards, ...(!personal ? [demandCard] : []),
        ...(reviewTotal ? [["Unidades a conferir", reviewTotal, personal ? `${base}/meus-epis#itens-a-conferir` : team ? `${base}/colaboradores?pendencia=conferencia` : reportLink("pendencias"), "shield"] as const] : [])].map(([label, value, href, icon], index) => <Link className={`stat task-stat${personal && index === 0 && receipts > 0 ? " dashboard-desktop" : ""}`} key={label} href={withUnit(href)}>
        <span className="task-stat-icons"><span><Icon name={icon} /></span><Icon name="expand_more" /></span>
        <strong className="metric-value">{value}</strong><span className="metric-label">{label}</span>
      </Link>)}</div>
      <div className="dashboard-summary-grid">
        <section className="panel dashboard-summary-panel">
          <header className="panel-heading"><h3>Pendências</h3>
            <Link className="text-action" href={personal ? requestPath : reportLink("pendencias")}>
              {personal ? "Meus pedidos" : "Ver relatório"}
            </Link>
          </header>
          {pendingRequests.length || pendingReceipts.length ? <ul className="dashboard-summary-list">
            {pendingRequests.map((row) => <li key={`request-${row.id}`}>
              <Link href={requestPath + params({ status: row.status })}>
                <span><strong>{row.equipment?.name ?? row.requestedItem}</strong><small>{detail(row.employee.name, row.quantity)}</small></span>
                <span className="badge">{requestLabels[row.status]}</span>
              </Link>
            </li>)}
            {pendingReceipts.map((row) => <li key={`receipt-${row.id}`}>
              <Link href={personal ? `${base}/meus-epis#entrega-${row.id}` : receiptPath}>
                <span><strong>{row.equipment.name}</strong><small>{detail(row.employee.name, remainingItemQuantity(row))}</small></span>
                <span className="badge deadline-warning">Aguardando confirmação</span>
              </Link>
            </li>)}
          </ul> : <p className="empty">Nenhuma pendência no seu escopo.</p>}
        </section>
        <section className="panel dashboard-summary-panel">
          <header className="panel-heading"><h3>Histórico</h3>
            <Link className="text-action" href={historyPath}>{personal ? personalEquipmentTitle : "Ver histórico"}</Link>
          </header>
          {latest.length ? <ul className="dashboard-summary-list">
            {latest.map((row) => <li key={row.id}>
              <div>
                <span><strong>{row.equipment.name}</strong><small>{detail(row.employee.name, row.quantity)} · {formatDay(row.deliveredAt)}</small></span>
                {row.receiptClosureReason ? <span className="badge">{administrativelyClosedReceipt}</span> : row.returnedQuantity === row.quantity ? <span className="badge">Devolvido para descarte</span> :
                  <span className={`badge ${row.receipt ? "active" : row.warehouseId ? "deadline-warning" : ""}`}>
                    {row.receipt?.historical ? historicalReceiptLabel : row.receipt ? "Confirmado" :
                      row.warehouseId ? "Aguardando confirmação" : "Entrega anterior"}
                  </span>}
              </div>
            </li>)}
          </ul> : <p className="empty">Nenhuma entrega registrada.</p>}
        </section>
      </div>
    </section>
    {personal && <Link className="dashboard-mobile button primary mobile-request" href={`${base}/minhas-solicitacoes?edit=novo`}>Solicitar EPI</Link>}
    {personal && <section className="dashboard-mobile mobile-equipment" aria-labelledby="mobile-equipment-title">
      <h2 id="mobile-equipment-title">Meus equipamentos</h2>
      {summary?.items.length ? <ul>{summary.items.slice(0, 3).map((item) => <li key={item.id}>
        <Link className="panel mobile-equipment-row" href={`${base}/meus-epis#entrega-${item.id}`}>
          <span className="mobile-equipment-icon"><Icon name="shield" /></span>
          <span><strong>{item.name}</strong><small>{item.quantity} {item.quantity === 1 ? "unidade" : "unidades"} · Em uso</small></span>
          <span className="mobile-equipment-arrow"><Icon name="expand_more" /></span>
        </Link>
      </li>)}</ul> : <p className="panel empty">Nenhum equipamento em uso no momento.</p>}
      {summary && summary.items.length > 3 && <Link className="text-action" href={`${base}/meus-epis#itens-em-uso`}>Ver todos os equipamentos</Link>}
    </section>}
    {!personal && <section className="panel quick-tasks" aria-label="Tarefas de trabalho">
      <div>
        <h2>{personal ? "Minha área" : "Tarefas de trabalho"}</h2>
        <div className="operation-actions">
          {taskLinks.map(([label, path], index) => <Link className={`button${index === 0 ? " primary" : ""}`} href={base + path} key={path}>{label}</Link>)}
        </div>
      </div>
      {!personal && hasPersonalEquipment(scope) && <div className="quick-tasks-personal">
        <h2>Minha área</h2>
        <div className="operation-actions">
          <Link className="button" href={`${base}/meus-epis`}>{personalEquipmentTitle}</Link>
          <Link className="button" href={`${base}/minhas-solicitacoes?edit=novo`}>Solicitar item</Link>
        </div>
      </div>}
    </section>}
    {!personal && <><div className="section-row">
      <div><h2>Alertas de validade</h2>
        <p>Prazos vencidos e próximos {scope.company.alertDays.at(-1)} dias</p></div>
      <Link className="text-action" href={`${base}/alertas`}>Ver alertas</Link>
    </div>
    <AlertCards rows={deadlines} root={`${base}/alertas`} selectedUnit="" /></>}
  </div>;
}

const alertCategories = {
  todos: "Todos os alertas",
  estoque: "Estoque baixo ou zerado",
  demanda: "Saldo para pedidos",
  ...alertLabels,
};

type AlertCategory = keyof typeof alertCategories;
type AlertRecord = {
  id: string;
  equipment: string;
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
      status: `Faltam ${row.missing} un.`, tone: "danger",
      detail: `${row.requested} pedidas · ${row.available} disponíveis`, action: orderAction,
    })),
    ca: [],
    lote: [],
  };
  for (const row of deadlines) {
    const { label, tone } = deadlineStatus(row, today, thresholds);
    records[row.kind].push({
      ...row, id: `${row.kind}-${row.id}`, status: label, tone,
      detail: <><time dateTime={inputDay(row.due)}>{formatDay(row.due)}</time>
        <small>{row.kind === "ca" ? `CA ${row.reference}` : `Validade do produto · ${row.reference ? `Contrato ${row.reference}` : "Contrato não informado"}`}</small></>,
      action: { href: reportPath, label: "Ver vencimentos" },
    });
  }
  const all = [...records.estoque, ...records.demanda, ...records.ca, ...records.lote];
  const visible = category === "todos" ? all : records[category];
  const counts = { todos: all, ...records };
  const columns = ["Situação", "Equipamento", category === "estoque" ? "Unidade e contrato" : "Unidade", category === "estoque" ? "Saldo / mínimo" : "Saldo / prazo", "Ação"];
  const stockTone = records.estoque.some(({ tone }) => tone === "danger") ? "danger" : "warning";
  const descriptions = {
    todos: "Registros identificados",
    estoque: records.estoque.length ? "Requer atenção" : "Nenhum saldo crítico",
    demanda: "Itens com saldo insuficiente",
    ca: "Na janela consultada",
    lote: "Na janela consultada",
  };
  const reviewCount = error ? 0 : (await conferenceQueue(unitDeliveryWhere(scope, unit))).length;
  return <>
    <PageHeading title="Alertas" description="Estoque e validades"
      action={!error && <Link className="button" href={reportPath}>Relatório de vencimentos</Link>} />
    {reviewCount > 0 && <p className="feedback info operation-feedback">{reviewCount} entrega(s) anterior(es) a conferir. <Link className="text-action"
      href={`/${scope.companyId}/relatorios${params({ tipo: "pendencias", unidade: unit })}`}>Consultar pendências</Link></p>}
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
                row.unit || "—",
                row.detail,
                row.action ? <Link href={row.action.href} className="text-action">{row.action.label}</Link> : "—",
              ];
              return <tr role="row" key={row.id}>{cells.map((cell, index) => <td role="cell" key={columns[index]}>
                <span className="records-mobile-label" aria-hidden="true">{columns[index]}</span><div>{cell}</div>
              </td>)}</tr>;
            })}</tbody>
          </table>
        </div> : <p className="empty">{category === "todos" ? "Nenhum alerta identificado nas unidades consultadas." : "Nenhum alerta identificado nesta categoria."}</p>}
        <footer>Estoque mínimo por contrato: específico do contrato, senão o geral do item na unidade, senão o padrão de {defaultStockMinimum} unidades. A ausência de alertas de validade, por si só, não comprova regularidade.</footer>
      </section>
    </>}

    {canAdminister(scope) && <details className="panel editor deadline-settings">
      <summary>Configurar prazos de alerta</summary>
      <ActionForm action={saveAlertDays.bind(null, scope.companyId)} continueLabel="Salvar e continuar">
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
  return <div className="table-scroll" role="region" tabIndex={0} aria-label={`Tabela de ${label}`}>
    <table className="report-table" aria-label={label}>
      <thead><tr>{data.columns.map((column) => {
        const lines = reportColumnLines[column];
        return <th key={column} scope="col" data-column={column}>
          {lines ? <>{lines[0]} <br />{lines[1]}</> : column}
        </th>;
      })}</tr></thead>
      <tbody>{(sheet ? data.rows : data.rows.slice(0, 200)).map((row, index) => <tr key={index}>{row.map((cell, position) => {
        const column = data.columns[position];
        return <td key={column} data-column={column} className={reportCompactColumns.has(column) ? "report-compact-value" : undefined}>
          {typeof cell === "object" ? "href" in cell ? cell.code ? <Link className="acceptance-mark" href={cell.href}>
            {origin && <QrCode value={origin + cell.href} label={`QR code do aceite ${cell.code}`} />}
            <span><strong>Aceito eletronicamente</strong><span>{cell.acceptedAt}</span><span>Código: <strong>{cell.code}</strong></span></span>
          </Link> : <Link className="text-action receipt-code" href={cell.href}>{cell.label}</Link> :
            <><strong>{cell.name}</strong><small>Matrícula {cell.registration}</small></> :
            cell === "" && !sheet ? "—" : cell}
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
  const [units, employees] = await Promise.all([reportingUnits(scope), individual ? reportingEmployees(scope) : []]);
  const filters = reportFilters(query, units);
  const { unit, begin, end } = filters;
  const selectedEmployee = typeof query.colaborador === "string" ? query.colaborador : "";
  const people = employees.filter((employee) => !unit || employee.unitId === unit);
  const employee = people.find(({ id }) => id === selectedEmployee);
  const error = filters.error ?? (individual && selectedEmployee && !employees.some(({ id }) => id === selectedEmployee) ?
    "O colaborador não está disponível no seu escopo." : undefined);
  const base = `/${scope.companyId}/relatorios`;
  const download = `/exportar/${scope.companyId}` + params({
    tipo: kind, unidade: unit, inicio: begin ? inputDay(begin) : "", fim: end ? inputDay(end) : "",
  });
  const data = error || individual ? null : await reportRows(scope, kind, filters);
  const sheet = !error && individual && employee ? await individualReportRows(scope, filters, employee.id) : null;
  const period = begin && end ? `${formatDay(begin)} a ${formatDay(end)}` :
    begin ? `A partir de ${formatDay(begin)}` : end ? `Até ${formatDay(end)}` : "Todos os registros";
  return <>
    <PageHeading title="Relatórios" action={data ? <a className="button primary" href={download}>Exportar CSV</a> :
      sheet && <PrintReportActions />} />
    <form action={base} className="filters report-filters">
      <ReportTypeSelect key={individual ? individualReport : kind} selected={individual ? individualReport : kind}
        options={[...Object.entries(reportLabels), [individualReport, individualReportLabel]]} individual={individualReport} />
      <UnitSelect units={units} selected={unit} />
      <label className="field">Data inicial<input name="inicio" type="date" defaultValue={begin && inputDay(begin)} /></label>
      <label className="field">Data final<input name="fim" type="date" defaultValue={end && inputDay(end)} /></label>
      {individual && <label className="field">Colaborador<select key={employee?.id ?? unit} name="colaborador" defaultValue={employee?.id ?? ""}>
        <option value="">Selecione um colaborador</option>
        {people.map((person) => <option key={person.id} value={person.id}>{person.name} · {person.registration}</option>)}
      </select></label>}
      <button className="button" type="submit">{individual ? "Gerar ficha" : "Aplicar filtros"}</button>
    </form>
    {error && <p className="feedback error" role="alert">{error}</p>}
    {!individual && kind === "pendencias" && <p className="report-hint">Solicitações em aberto, recebimentos a confirmar e entregas anteriores a conferir.</p>}
    {!individual && kind === "vencimentos" && <p className="report-hint">Sem data final, o relatório usa a janela de alerta da empresa.</p>}
    {data && <section className="panel" aria-label={reportLabels[kind]}>
      <p className="report-count">{data.rows.length} {data.rows.length === 1 ? "registro" : "registros"}
        {data.rows.length > 200 && " · A tela exibe os primeiros 200. O CSV inclui todos os resultados."}</p>
      <ReportTable data={data} label={reportLabels[kind]} />
    </section>}
    {individual && !error && !employee && <p className="empty panel">Selecione um colaborador e clique em Gerar ficha.</p>}
    {sheet && employee && <section className="panel epi-print-sheet" aria-labelledby="epi-sheet-heading">
      <header className="epi-sheet-heading">
        {isCompany(scope.companyId) && <Brand company={scope.companyId} variant="color" />}
        <div><h2 id="epi-sheet-heading">Ficha individual de controle de EPIs</h2><p>{scope.company.name}</p></div>
      </header>
      <dl className="epi-sheet-data">
        {[
          ["Colaborador", employee.name], ["Matrícula", employee.registration], ["Função", employee.jobTitle],
          ["Admissão", employee.admissionDate ? formatDay(employee.admissionDate) : "Não informada"],
          ["Unidade", employee.unit.name], ["Período", period],
        ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <ReportTable data={sheet} label={individualReportLabel} sheet origin={origin} />
      <p className="epi-print-help">Na janela de impressão, selecione <strong>Salvar como PDF</strong> para exportar.</p>
    </section>}
  </>;
}
