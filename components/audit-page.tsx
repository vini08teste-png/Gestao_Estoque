import Link from "next/link";
import { notFound } from "next/navigation";
import { Records } from "@/components/equipment-pages";
import { PageHeading } from "@/components/ui/page-heading";
import { canAdminister, type AccessScope } from "@/lib/auth";
import { db } from "@/lib/db";
import { inputDay, requestLabels } from "@/lib/equipment";
import { roles } from "@/lib/organization";
import type { Query } from "@/lib/reporting";

/** Auditoria (só administrador): quem fez o quê e quando, a partir dos registros que o sistema já guarda. */
type Group = "entregas" | "pedidos" | "estoque" | "cadastros";
const groupLabels: Record<Group, string> = {
  entregas: "Entregas e devoluções",
  pedidos: "Pedidos",
  estoque: "Estoque e contratos",
  cadastros: "Cadastros e acessos",
};

const actions: Record<string, readonly [string, Group]> = {
  DELIVERED: ["Entrega registrada", "entregas"],
  PAPER_RECORDED: ["Entrega anterior registrada (ficha)", "entregas"],
  DELIVERY_EDITED: ["Entrega corrigida", "entregas"],
  DELIVERY_VOIDED: ["Entrega apagada", "entregas"],
  DELIVERY_CONTRACT_ASSIGNED: ["Contrato vinculado à entrega", "entregas"],
  RECEIPT_CONFIRMED: ["Recebimento confirmado", "entregas"],
  RECEIPT_CLOSED_ADMINISTRATIVELY: ["Recebimento encerrado pela administração", "entregas"],
  ITEM_RETIRED: ["Item retirado de uso", "entregas"],
  RETURNED_TO_STOCK: ["Devolução ao estoque", "entregas"],
  RETURNED_FOR_DISPOSAL: ["Devolução para descarte", "entregas"],
  INDEPENDENT_RETURN_RECORDED: ["Devolução registrada", "entregas"],
  REPLACED_WITHOUT_RETURN: ["Troca sem devolução", "entregas"],
  ...Object.fromEntries(Object.entries(requestLabels).map(([status, label]) => [status, [`Pedido: ${label.toLocaleLowerCase("pt-BR")}`, "pedidos"] as const])),
  ITEM_IDENTIFIED: ["Item do pedido identificado", "pedidos"],
  CONTRACT_TRANSFERRED: ["Pedido encaminhado para outro contrato", "pedidos"],
  STOCK_ENTRY: ["Entrada de estoque", "estoque"],
  STOCK_ADJUSTED: ["Ajuste de estoque", "estoque"],
  STOCK_POSITION_CLEARED: ["Saldo zerado", "estoque"],
  STOCK_TRANSFER_REQUESTED: ["Transferência solicitada", "estoque"],
  STOCK_TRANSFERRED: ["Transferência concluída", "estoque"],
  STOCK_TRANSFER_CANCELLED: ["Transferência cancelada", "estoque"],
  STOCK_MINIMUM_CHANGED: ["Estoque mínimo alterado", "estoque"],
  CONTRACT_CLOSED: ["Contrato encerrado", "estoque"],
  CONTRACT_REOPENED: ["Contrato reaberto", "estoque"],
  EQUIPMENT_CREATED: ["Item cadastrado", "cadastros"],
  EQUIPMENT_UPDATED: ["Item alterado", "cadastros"],
  EMPLOYEE_CREATED: ["Colaborador cadastrado", "cadastros"],
  EMPLOYEE_LOCATION_CHANGED: ["Unidade ou contrato do colaborador alterado", "cadastros"],
  EMPLOYEE_CONTRACT_CHANGED: ["Vínculo de contrato alterado", "cadastros"],
  EMPLOYEE_DEACTIVATED: ["Colaborador desligado", "cadastros"],
  EMPLOYEE_REACTIVATED: ["Colaborador reativado", "cadastros"],
  UNIT_CREATED: ["Unidade cadastrada", "cadastros"],
  USER_PASSWORD_RESET: ["Senha temporária definida", "cadastros"],
  UNIT_UPDATED: ["Unidade alterada", "cadastros"],
  CONTRACT_CREATED: ["Contrato cadastrado", "cadastros"],
  EMPLOYEE_REMOVED: ["Colaborador apagado", "cadastros"],
  ACCESS_CHANGED: ["Acesso alterado", "cadastros"],
  ACCESS_REMOVED: ["Acesso removido", "cadastros"],
  OPERATIONAL_RESPONSIBILITY_CHANGED: ["Responsabilidade de R.O. alterada", "cadastros"],
  RECEIPT_TERM_PUBLISHED: ["Termo de recebimento publicado", "cadastros"],
  REQUEST_APPROVAL_CHANGED: ["Aprovação de pedidos ligada/desligada", "pedidos"],
  EMPLOYEE_SIZES_CHANGED: ["Medidas do colaborador atualizadas", "cadastros"],
  RECEIPT_TERM_RETIRED: ["Termo de recebimento retirado", "cadastros"],
  SETTINGS_CHANGED: ["Configuração alterada", "cadastros"],
};

const pageSize = 200;
const maxRows = 2000;
const dateTime = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "medium" });
// Brasília não tem horário de verão: o dia vai das 03:00 UTC às 03:00 UTC do dia seguinte.
const brazilOffset = 3 * 3_600_000;

function parseDay(raw: Query[string]) {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
  const date = new Date(raw + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw ? date : undefined;
}

const looksLikeId = (value: string) => /^[a-z0-9-]{20,40}$/i.test(value) && !/\s/.test(value);

function noteDetails(note: string | null, names: Map<string, string>) {
  if (!note) return "";
  let parsed: unknown;
  try { parsed = JSON.parse(note); } catch { parsed = note; }
  if (typeof parsed === "number") return String(parsed);
  if (typeof parsed === "string") return looksLikeId(parsed) ? names.get(parsed) ?? "" : parsed.slice(0, 300);
  if (!parsed || typeof parsed !== "object") return "";
  const value = parsed as Record<string, unknown>;
  const role = (raw: unknown) => typeof raw === "string" && Object.hasOwn(roles, raw) ? roles[raw as keyof typeof roles] : undefined;
  const parts: string[] = [];
  if (typeof value.name === "string") parts.push(value.name);
  if (typeof value.email === "string") parts.push(value.email);
  if (value.active === false) parts.push("Inativo");
  if (typeof value.sizeGrid === "string") parts.push(`Tamanhos: ${value.sizeGrid}`);
  // Antes/depois como objetos (acessos, unidades, colaboradores): mostra só o que mudou.
  if (value.after && typeof value.after === "object" && (value.before === null || typeof value.before === "object")) {
    const before = (value.before ?? {}) as Record<string, unknown>, after = value.after as Record<string, unknown>;
    const yes = (raw: unknown) => raw === true ? "sim" : raw === false ? "não" : raw === null || raw === undefined ? "—" : String(raw);
    const labels: Record<string, [string, (raw: unknown) => string]> = {
      role: ["Perfil", (raw) => role(raw) ?? yes(raw)], active: ["Ativo", yes], accessActive: ["Acesso ativo", yes], name: ["Nome", yes], allUnits: ["Todas as unidades", yes],
    };
    for (const [key, [label, show]] of Object.entries(labels)) {
      if (key in after && before[key] !== after[key]) parts.push(`${label}: ${show(before[key])} → ${show(after[key])}`);
    }
  }
  if (typeof value.registration === "string") parts.push(`Matrícula ${value.registration}`);
  if (typeof value.certificate === "string" && value.certificate) parts.push(`CA ${value.certificate}`);
  if (typeof value.equipmentId === "string" && names.has(value.equipmentId)) parts.push(names.get(value.equipmentId)!);
  if (typeof value.before === "number" && typeof value.after === "number") parts.push(`De ${value.before} para ${value.after}`);
  if (typeof value.after === "string" && role(value.after)) parts.push(role(value.before) ? `Perfil: ${role(value.before)} → ${role(value.after)}` : `Perfil: ${role(value.after)}`);
  if (typeof value.quantity === "number") parts.push(`Qtd. ${value.quantity}`);
  if (typeof value.version === "number") parts.push(`Versão ${value.version}`);
  if (typeof value.reason === "string" && value.reason) parts.push(`Motivo: ${value.reason.slice(0, 200)}`);
  if (Array.isArray(value.changes)) parts.push(...value.changes.filter((change): change is string => typeof change === "string").map((change) => change.slice(0, 200)));
  return parts.join(" · ");
}

export async function AuditLog({ scope, query }: { scope: AccessScope; query: Query }) {
  if (!canAdminister(scope)) notFound();
  const { companyId } = scope;
  const base = `/${companyId}/auditoria`;
  const begin = parseDay(query.inicio);
  const end = parseDay(query.fim);
  const actorId = typeof query.usuario === "string" ? query.usuario.slice(0, 64) : "";
  const group = typeof query.tipo === "string" && Object.hasOwn(groupLabels, query.tipo) ? query.tipo as Group : undefined;
  const limit = Math.min(maxRows, Math.max(pageSize, Math.floor(Number(query.limite) / pageSize) * pageSize || pageSize));
  const error = (query.inicio && !begin) || (query.fim && !end) ? "Informe datas válidas." :
    begin && end && begin > end ? "A data inicial deve ser anterior ou igual à data final." : undefined;

  const people = await db.userScope.findMany({ where: { companyId }, select: { userId: true, name: true, user: { select: { email: true } } },
    orderBy: { name: "asc" } });
  const when = { ...(begin && { gte: new Date(begin.getTime() + brazilOffset) }), ...(end && { lt: new Date(end.getTime() + 86_400_000 + brazilOffset) }) };
  const kinds = group ? Object.entries(actions).filter(([, [, owner]]) => owner === group).map(([kind]) => kind) : undefined;
  const actor = { select: { email: true, scopes: { where: { companyId }, select: { name: true } } } } as const;

  const [events, entries] = error ? [[], []] : await Promise.all([
    db.equipmentEvent.findMany({
      where: { companyId, ...(actorId && { actorId }), ...((begin || end) && { occurredAt: when }), ...(kinds && { kind: { in: kinds } }) },
      select: { id: true, kind: true, subjectId: true, note: true, occurredAt: true, actor },
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }], take: limit,
    }),
    // Entrada de estoque não gera evento próprio: vem da movimentação de crédito sem entrega, transferência ou devolução.
    !group || group === "estoque" ? db.stockMovement.findMany({
      where: { companyId, delta: { gt: 0 }, adjustment: false, deliveryId: null, transferId: null, returnId: null, tradeReturnId: null,
        ...(actorId && { actorId }), ...((begin || end) && { occurredAt: when }) },
      select: { id: true, delta: true, occurredAt: true, actor,
        stock: { select: { lot: { select: { code: true, equipment: { select: { name: true } } } },
          warehouse: { select: { contractNumber: true, name: true, unit: { select: { name: true } } } } } } },
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }], take: limit,
    }) : [],
  ]);

  // Nome legível do registro afetado (entrega, pedido, colaborador, item, contrato...).
  const ids = [...new Set([
    ...events.map(({ subjectId }) => subjectId),
    ...events.flatMap(({ note }) => {
      if (!note) return [];
      if (looksLikeId(note)) return [note];
      try { const parsed = JSON.parse(note); return parsed && typeof parsed.equipmentId === "string" ? [parsed.equipmentId] : []; } catch { return []; }
    }),
  ])];
  const names = new Map<string, string>();
  if (ids.length) {
    const [deliveries, requests, employees, equipment, contracts, units, transfers, accesses] = await Promise.all([
      db.delivery.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, quantity: true, equipment: { select: { name: true } }, employee: { select: { name: true } } } }),
      db.equipmentRequest.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, requestedItem: true, equipment: { select: { name: true } }, employee: { select: { name: true } } } }),
      db.employee.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true, registration: true } }),
      db.equipment.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true } }),
      db.warehouse.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true, contractNumber: true, unit: { select: { name: true } } } }),
      db.unit.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true } }),
      db.stockTransfer.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, quantity: true, equipment: { select: { name: true } } } }),
      db.userScope.findMany({ where: { companyId, userId: { in: ids } }, select: { userId: true, name: true } }),
    ]);
    for (const row of units) names.set(row.id, `Unidade ${row.name}`);
    for (const row of contracts) names.set(row.id, `Contrato ${row.contractNumber ?? row.name} · ${row.unit.name}`);
    for (const row of equipment) names.set(row.id, row.name);
    for (const row of accesses) names.set(row.userId, `Acesso de ${row.name}`);
    for (const row of employees) names.set(row.id, `${row.name} · matrícula ${row.registration}`);
    for (const row of transfers) names.set(row.id, `Transferência de ${row.quantity} un. · ${row.equipment.name}`);
    for (const row of requests) names.set(row.id, `Pedido de ${row.equipment?.name ?? row.requestedItem ?? "item"} · ${row.employee.name}`);
    for (const row of deliveries) names.set(row.id, `${row.equipment.name} (${row.quantity} un.) · ${row.employee.name}`);
  }
  names.set(companyId, scope.company.name);

  const who = (row: { email: string; scopes: { name: string }[] }) => row.scopes[0]?.name ?? row.email;
  const rows = [
    ...events.map((row) => ({
      id: row.id, at: row.occurredAt, actor: who(row.actor), action: actions[row.kind]?.[0] ?? row.kind,
      subject: names.get(row.subjectId) ?? "—", details: noteDetails(row.note, names),
    })),
    ...entries.map((row) => ({
      id: row.id, at: row.occurredAt, actor: who(row.actor), action: actions.STOCK_ENTRY[0],
      subject: `${row.stock.lot.equipment.name} · Contrato ${row.stock.warehouse.contractNumber ?? row.stock.warehouse.name} · ${row.stock.warehouse.unit.name}`,
      details: `Qtd. ${row.delta} · Lote ${row.stock.lot.code}`,
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime() || b.id.localeCompare(a.id)).slice(0, limit);
  const more = events.length === limit || entries.length === limit;
  const params = (extra: Record<string, string>) => "?" + new URLSearchParams(Object.entries({
    inicio: begin ? inputDay(begin) : "", fim: end ? inputDay(end) : "", usuario: actorId, tipo: group ?? "", ...extra,
  }).filter(([, value]) => value)).toString();

  return <>
    <PageHeading title="Auditoria" description="Quem fez o quê e quando. Visível só para administradores." />
    <form action={base} className="filter-bar">
      <label className="field">Data inicial<input name="inicio" type="date" defaultValue={begin && inputDay(begin)} /></label>
      <label className="field">Data final<input name="fim" type="date" defaultValue={end && inputDay(end)} /></label>
      <label className="field">Usuário<select name="usuario" defaultValue={actorId}>
        <option value="">Todos os usuários</option>
        {people.map((person) => <option key={person.userId} value={person.userId}>{person.name} · {person.user.email}</option>)}
      </select></label>
      <label className="field">Tipo de ação<select name="tipo" defaultValue={group ?? ""}>
        <option value="">Todas as ações</option>
        {Object.entries(groupLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <div className="filter-actions">
        {(begin || end || actorId || group) && <Link className="text-action" href={base}>Limpar filtros</Link>}
        <button className="button" type="submit">Filtrar</button>
      </div>
    </form>
    {error && <p className="feedback error" role="alert">{error}</p>}
    {!error && <p className="report-count">{rows.length} {rows.length === 1 ? "registro" : "registros"} · mais recentes primeiro</p>}
    <Records cardsOnMobile columns={["Data e hora", "Usuário", "Ação", "Registro", "Detalhes"]}
      rows={rows.map((row) => [row.id, <time key="t" dateTime={row.at.toISOString()}>{dateTime.format(row.at)}</time>,
        row.actor, row.action, row.subject, row.details || "—"])} />
    {more && limit < maxRows && <p><Link className="button" href={base + params({ limite: String(limit + pageSize) })}>Ver mais {pageSize}</Link></p>}
    {more && limit >= maxRows && <p className="report-hint">Mostrando os {maxRows} mais recentes. Use o período para ver registros mais antigos.</p>}
  </>;
}
