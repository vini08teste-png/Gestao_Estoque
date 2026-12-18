import { Fragment } from "react";
import Link from "next/link";
import type { ReactNode } from "react";
import { ContractSelect } from "@/components/contract-select";
import { Icon } from "@/components/icon";
import { MoreFilters } from "@/components/more-filters";
import { TeamMemberTabs } from "@/components/team-member-tabs";
import { Validity } from "@/components/validity";
import type { Role } from "@/generated/prisma/enums";
import type { AccessScope } from "@/lib/auth";
import { db } from "@/lib/db";
import { foldText } from "@/lib/search";
import { withSize } from "@/lib/sizes";
import { canGrantSupervisorAccess, contractScoped, managedContracts } from "@/lib/directory";
import { handlesStock, requestWhere } from "@/lib/equipment-access";
import { brazilDay, caText, expectedByRole, formatDay, inUseQuantity, itemsInUse, missingText, plusDays, requestLabels, todayInBrazil } from "@/lib/equipment";
import { openRequestStatuses, unitDeliveryWhere, type Query } from "@/lib/reporting";
import { employeeCompanyName, stockContractLabel } from "@/lib/organization";

type TeamMember = {
  id: string;
  name: string;
  registration: string;
  contractorCompany: string | null;
  unitId: string;
  unit: { name: string };
  contractId: string | null;
  contract: TeamContract | null;
  contractLinks: { manages: boolean; warehouse: TeamContract }[];
  jobTitle: string;
  scope: { role: Role; active: boolean } | null;
  active: boolean;
};

type TeamContract = { id: string; unitId: string; contractNumber: string | null; unit: { name: string } };

const pendingOptions = {
  confirmacao: "Recebimentos a confirmar",
  pedidos: "Pedidos em aberto",
  faltantes: "Itens esperados em falta",
  validade: "Validades próximas ou vencidas",
  "sem-configuracao": "Sem configuração de itens esperados",
} as const;
const missingValue = <span aria-label="Sem informação">—</span>;
const number = new Intl.NumberFormat("pt-BR");

function FilterSelect({ label, name, selected, options, placeholder }: {
  label: string; name: string; selected: string; options: [string, string][]; placeholder: string;
}) {
  return <label className="field">{label}<select name={name} defaultValue={selected}>
    <option value="">{placeholder}</option>
    {options.map(([id, displayName]) => <option key={id} value={id}>{displayName}</option>)}
  </select></label>;
}

function TeamTable({ label, columns, rows, empty }: {
  label: string; columns: string[]; rows: [string, ...ReactNode[]][]; empty: string;
}) {
  if (!rows.length) return <p className="team-empty">{empty}</p>;
  return <div className="table-scroll team-table" role="region" aria-label={label} tabIndex={0}>
    <table role="table" aria-label={label}>
      <thead role="rowgroup"><tr role="row">{columns.map((column) => <th key={column} scope="col" role="columnheader">{column}</th>)}</tr></thead>
      <tbody role="rowgroup">{rows.map(([id, ...cells]) => <tr role="row" key={id}>
        {cells.map((cell, index) => index === 0 ? <th key={index} scope="row" role="rowheader">{cell}</th> :
          <td key={index} role="cell"><span className="team-mobile-label" aria-hidden="true">{columns[index]}</span><div>{cell}</div></td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

export async function TeamOverview({ scope, people, search, status, filters }: {
  scope: AccessScope; people: TeamMember[]; search: string; status: string; filters: Query;
}) {
  const base = `/${scope.companyId}/colaboradores`;
  const sortedValues = (entries: [string, string][]) =>
    [...new Map(entries)].sort(([, a], [, b]) => a.localeCompare(b, "pt-BR"));
  const managedIds = contractScoped(scope) ? new Set(managedContracts(scope)) : null;
  const unitIds = scope.allUnits ? null : new Set(scope.units.map(({ unitId }) => unitId));
  const linksFor = (person: TeamMember) => [...new Map([
    ...(person.contract ? [[person.contract.id, person.contract] as const] : []),
    ...person.contractLinks.map(({ warehouse }) => [warehouse.id, warehouse] as const),
  ]).values()].filter(({ id, unitId }) => managedIds ? managedIds.has(id) : !unitIds || unitIds.has(unitId));
  const units = sortedValues(people.flatMap<[string, string]>((person) => {
    const links = linksFor(person);
    return links.length ? links.map((link): [string, string] => [link.unitId, link.unit.name]) : [[person.unitId, person.unit.name]];
  }));
  const contracts = sortedValues(people.flatMap((person) => linksFor(person).flatMap<[string, string]>((link) =>
    link.contractNumber ? [[link.id, link.contractNumber]] : [])));
  if (people.some((person) => !linksFor(person).some(({ contractNumber }) => contractNumber))) contracts.push(["sem-contrato", "Sem contrato"]);
  const selected = (key: string, options: [string, string][]) =>
    options.find(([id]) => id === filters[key])?.[0] ?? "";
  const unit = selected("unidade", units);
  const contract = selected("contrato", contracts);
  const pending = typeof filters.pendencia === "string" && Object.hasOwn(pendingOptions, filters.pendencia) ? filters.pendencia : "";
  const grouped = filters.agrupar === "1";
  const needle = foldText(search);
  const scopedPeople = people.filter((person) => {
    const links = linksFor(person);
    const matchesContract = links.some((link) => (!unit || link.unitId === unit) && (!contract || link.id === contract));
    const legacy = !links.some(({ contractNumber }) => contractNumber) && (!unit || person.unitId === unit) && (!contract || contract === "sem-contrato");
    return (!status || person.active === (status === "ativo")) && (matchesContract || legacy) &&
    (!needle || [person.name, person.registration, employeeCompanyName(scope.company.name, person.contractorCompany)]
      .some((value) => foldText(value).includes(needle)));
  });
  const ruleUnits = (person: TeamMember) => {
    const ids = linksFor(person).filter((link) => (!unit || unit === link.unitId) && (!contract || contract === link.id)).map((link) => link.unitId);
    return ids.length ? [...new Set(ids)] : [person.unitId];
  };
  const employeeId = { in: scopedPeople.map(({ id }) => id) };
  const [deliveries, requests, expected] = await Promise.all(scopedPeople.length ? [
    db.delivery.findMany({
      where: { employeeId, AND: [unitDeliveryWhere(scope, unit), ...(contract ? [contract === "sem-contrato" ?
        { warehouseId: null, historicalContractId: null } : { OR: [{ warehouseId: contract }, { historicalContractId: contract }] }] : [])] },
      select: {
        id: true, employeeId: true, equipmentId: true, quantity: true, returnedQuantity: true, replacedWithoutReturn: true, warehouseId: true,
        conferenceMissing: true, receiptClosureReason: true,
        historicalContractId: true, contractNumber: true, deliveredAt: true, size: true,
        equipment: { select: { name: true, certificate: true, caExpiresAt: true } }, stock: { select: { lot: { select: { expiresAt: true } },
          warehouse: { select: { name: true, contractNumber: true, active: true } } } }, historicalContract: { select: { active: true } },
        receipt: { select: { historical: true } }, retiredQuantity: true,
      },
      orderBy: [{ deliveredAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    }),
    db.equipmentRequest.findMany({
      where: { ...requestWhere(scope), employeeId, status: { in: [...openRequestStatuses()] }, ...(unit && { unitId: unit }),
        ...(contract && { contractId: contract === "sem-contrato" ? null : contract }) },
      select: {
        id: true, employeeId: true, requestedItem: true, quantity: true, status: true, openedAt: true, size: true,
        equipment: { select: { name: true, certificate: true } }, contract: { select: { name: true, contractNumber: true } },
      },
      orderBy: [{ openedAt: "desc" }, { id: "desc" }],
    }),
    db.expectedItem.findMany({
      where: { companyId: scope.companyId, equipment: { active: true },
        OR: [{ unitId: null }, { unitId: { in: [...new Set(scopedPeople.flatMap(ruleUnits))] } }] },
      select: { unitId: true, jobTitle: true, equipmentId: true, quantity: true, equipment: { select: { name: true, certificate: true } } },
      orderBy: { equipment: { name: "asc" } },
    }),
  ] as const : [[], [], []] as const);
  const deliveriesByPerson = Map.groupBy(deliveries, ({ employeeId }) => employeeId);
  const carried = managedIds && scopedPeople.length ? await db.delivery.findMany({
    where: { companyId: scope.companyId, employeeId, voidedAt: null, receiptClosureReason: null,
      AND: [
        { OR: [{ warehouseId: null }, { warehouseId: { notIn: [...managedIds] } }] },
        { OR: [{ historicalContractId: null }, { historicalContractId: { notIn: [...managedIds] } }] },
        { OR: [{ receipt: { isNot: null } }, { warehouseId: null }] },
      ] },
    select: { employeeId: true, equipmentId: true, quantity: true, returnedQuantity: true, replacedWithoutReturn: true, conferenceMissing: true,
      retiredQuantity: true, equipment: { select: { name: true, certificate: true } } },
  }) : [];
  const carriedByPerson = Map.groupBy(carried, ({ employeeId }) => employeeId);
  const requestsByPerson = Map.groupBy(requests, ({ employeeId }) => employeeId);
  const expectedByUnit = Map.groupBy(expected, ({ unitId }) => unitId);
  const today = todayInBrazil();
  const deadline = plusDays(today, scope.company.alertDays.at(-1) ?? 30);
  const members = scopedPeople.map((person) => {
    const delivered = deliveriesByPerson.get(person.id) ?? [];
    // Em uso: entregas recebidas, inclusive as anteriores registradas por ficha.
    const current = itemsInUse(delivered.filter(({ receipt, warehouseId }) => receipt || !warehouseId));
    const waiting = itemsInUse(delivered.filter(({ receipt, warehouseId, receiptClosureReason }) => warehouseId && !receipt && !receiptClosureReason));
    const open = requestsByPerson.get(person.id) ?? [];
    const unitRules = [...(expectedByUnit.get(null) ?? []), ...ruleUnits(person).flatMap((id) => expectedByUnit.get(id) ?? [])];
    const byItem = person.active ? expectedByRole(unitRules, person.jobTitle) : [];
    const inUse = new Map<string, number>();
    for (const row of current) {
      inUse.set(row.equipmentId, (inUse.get(row.equipmentId) ?? 0) + inUseQuantity(row));
    }
    const carriedItems = new Map<string, { name: string; certificate: string | null; quantity: number }>();
    for (const row of carriedByPerson.get(person.id) ?? []) {
      const quantity = inUseQuantity(row);
      if (!quantity) continue;
      inUse.set(row.equipmentId, (inUse.get(row.equipmentId) ?? 0) + quantity);
      carriedItems.set(row.equipmentId, { name: row.equipment.name, certificate: row.equipment.certificate,
        quantity: (carriedItems.get(row.equipmentId)?.quantity ?? 0) + quantity });
    }
    const toConfirm = new Map<string, number>();
    for (const row of waiting) {
      toConfirm.set(row.equipmentId, (toConfirm.get(row.equipmentId) ?? 0) + inUseQuantity(row));
    }
    const checklist = byItem.sort((a, b) => a.equipment.name.localeCompare(b.equipment.name, "pt-BR")).map((rule) => {
      const confirmed = inUse.get(rule.equipmentId) ?? 0;
      const waiting = toConfirm.get(rule.equipmentId) ?? 0;
      const missing = Math.max(0, rule.quantity - confirmed - waiting);
      return { ...rule, missing, waiting, confirmed };
    });
    const validity = [...current, ...waiting].filter((row) =>
      [row.equipment.caExpiresAt, row.stock?.lot.expiresAt].some((date) => date && date <= deadline)).length;
    return {
      person, current, carriedItems, waiting, open, checklist, validity, configured: unitRules.length > 0,
      unitsInUse: [...inUse.values()].reduce((sum, quantity) => sum + quantity, 0),
      missing: checklist.filter((row) => row.missing).length,
    };
  }).filter((member) => {
    switch (pending) {
      case "confirmacao": return member.waiting.length > 0;
      case "pedidos": return member.open.length > 0;
      case "faltantes": return member.missing > 0;
      case "validade": return member.validity > 0;
      case "sem-configuracao": return member.person.active && !member.configured;
      default: return true;
    }
  });
  const summaries = [
    { label: "Colaboradores", total: members.length },
    { label: "Itens em uso", total: members.reduce((count, row) => count + row.unitsInUse, 0) },
    { label: "Recebimentos pendentes", total: members.reduce((count, row) => count + row.waiting.length, 0) },
    { label: "Pedidos em aberto", total: members.reduce((count, row) => count + row.open.length, 0) },
  ];
  const returns = handlesStock(scope);
  // Agrupar por contrato: cada pessoa aparece uma vez, no contrato filtrado ou no seu primeiro contrato visível.
  const teamGroups = (list: TeamMember[]): [string, string, Set<string>][] => {
    if (!grouped) return [["todos", "", new Set(list.map(({ id }) => id))]];
    const groups = new Map<string, [string, string, Set<string>]>();
    for (const person of list) {
      const links = linksFor(person).filter((link) => link.contractNumber && (!contract || link.id === contract) && (!unit || link.unitId === unit));
      const home = links.find((link) => link.id === person.contract?.id) ?? links.sort((a, b) =>
        (a.contractNumber ?? "").localeCompare(b.contractNumber ?? "", "pt-BR", { numeric: true }))[0];
      const [key, label] = home ? [home.id, `${home.contractNumber} · ${home.unit.name}`] : ["sem-contrato", "Sem contrato"];
      if (!groups.has(key)) groups.set(key, [key, label, new Set()]);
      groups.get(key)![2].add(person.id);
    }
    return [...groups.values()].sort(([a, x], [b, y]) => Number(a === "sem-contrato") - Number(b === "sem-contrato") ||
      x.localeCompare(y, "pt-BR", { numeric: true }));
  };
  const deliveryTable = (rows: typeof deliveries, confirmation: boolean) => <TeamTable label={confirmation ? "Recebimentos a confirmar" : "Itens em uso"}
    columns={["Item", "CA", "Qtd.", "Data da entrega", "Validade do equipamento", "Validade do CA", ...(returns ? ["Devolução"] : [])]}
    rows={rows.map((row) => [row.id, <>{withSize(row.equipment.name, row.size)}<br /><small>{row.contractNumber ??
      (row.stock ? stockContractLabel(row.stock.warehouse) : "Contrato não informado")}</small></>, caText(row.equipment.certificate),
      inUseQuantity(row), formatDay(row.deliveredAt),
      <Validity value={row.stock?.lot.expiresAt ?? null} today={today} deadline={deadline} />,
      <Validity value={row.equipment.caExpiresAt} today={today} deadline={deadline} />,
      ...(returns ? [!(row.stock?.warehouse.active ?? row.historicalContract?.active ?? true) ? <small>Contrato encerrado</small> :
        <Link className="text-action" aria-label={`Registrar devolução de ${withSize(row.equipment.name, row.size)}`}
          href={`/${scope.companyId}/entregas?devolver=${encodeURIComponent(row.id)}&voltar=${encodeURIComponent(base)}`}>Registrar devolução</Link>] : []),
    ])} empty={confirmation ? "Nenhum recebimento pendente." : "Nenhum item em uso."} />;

  return <>
    {filters.registrada === "devolvida" && <p className="feedback success operation-feedback" role="status">Devolução registrada.</p>}
    <section className="panel team-overview-stats" aria-label="Resumo da equipe">
      <dl>{summaries.map(({ total, label }) => <div key={label}>
        <dt>{label}</dt><dd>{number.format(total)}</dd>
      </div>)}</dl>
    </section>
    <form className="panel team-filters filter-bar" action={base} aria-label="Filtros da equipe">
      <label className="field filter-wide">Buscar colaborador
        <input name="q" type="search" maxLength={80} defaultValue={search} placeholder="Nome, matrícula ou terceirizada" />
      </label>
      <FilterSelect label="Pendências" name="pendencia" selected={pending} options={Object.entries(pendingOptions)} placeholder="Todas" />
      <ContractSelect label="Contrato" name="contrato" selected={contract} options={contracts} placeholder="Todos os meus contratos" />
      <MoreFilters active={[unit, status].filter(Boolean).length}>
        <FilterSelect label="Unidade" name="unidade" selected={unit} options={units} placeholder="Todas" />
        <FilterSelect label="Situação" name="status" selected={status} options={[["ativo", "Ativo"], ["inativo", "Inativo"]]} placeholder="Todas" />
      </MoreFilters>
      {contracts.length > 1 && <label className="check team-group-toggle"><input type="checkbox" name="agrupar" value="1" defaultChecked={grouped} />Agrupar por contrato</label>}
      <div className="filter-actions">
        {(search || unit || contract || pending || status || grouped) && <Link className="text-action" href={base}>Limpar filtros</Link>}
        <button className="button" type="submit">Filtrar</button>
      </div>
    </form>
    {members.length ? <div className="team-list">{teamGroups(members.map((member) => member.person)).map(([key, label, ids]) => <Fragment key={key}>
      {grouped && <h2 className="team-group-heading">{label}<small>{ids.size === 1 ? "1 colaborador" : `${ids.size} colaboradores`}</small></h2>}
      {members.filter(({ person }) => ids.has(person.id)).map(({ person, current, carriedItems, waiting, open, checklist, validity, configured, unitsInUse, missing }) => {
      const supervisorAccess = person.scope?.active && person.scope.role === "SUPERVISOR";
      const canGrant = Boolean(person.contractId || person.contractLinks.length) && canGrantSupervisorAccess(scope) &&
        (!person.scope || (person.scope.active && ["EMPLOYEE", "SUPERVISOR"].includes(person.scope.role)));
      const teamContracts = linksFor(person);
      const expectedEmpty = !person.active ? "O acompanhamento de itens esperados se aplica aos colaboradores ativos." :
        configured ? "Nenhum item esperado para esta função pelas regras cadastradas." : "Itens esperados ainda não configurados para esta unidade.";
      return <details className="panel team-member" key={person.id}>
        <summary>
          <span className="team-name"><strong>{person.name}</strong><small>Matrícula {person.registration} · {person.jobTitle}
            {!person.active && " · Inativo"}</small><small>{teamContracts.length > 1 ? `${teamContracts.length} contratos` :
              teamContracts.length === 1 ? `${teamContracts[0].unit.name} · ${teamContracts[0].contractNumber ?? "Contrato não informado"}` : person.unit.name}</small></span>
          <span className="team-counts">
            <span><strong>{unitsInUse}</strong> Em uso</span>
            <span className={waiting.length ? "team-count-pending" : undefined}><strong>{waiting.length}</strong> A confirmar</span>
            <span><strong>{open.length}</strong> Em aberto</span>
            {(missing > 0 || validity > 0) && <span className="badge deadline-warning team-count-alert">
              {missing > 0 ? `${missing} em falta` : `${validity} com alerta de validade`}
            </span>}
          </span>
          <Icon name="expand_more" />
        </summary>
        <div className="team-member-role">
          <p>{teamContracts.map((link) => `${link.unit.name} · ${link.contractNumber ?? "Contrato não informado"}`).join(" / ") ||
            `${person.unit.name} · Sem contrato`}
            {" · "}{employeeCompanyName(scope.company.name, person.contractorCompany)}{supervisorAccess && " · R.O."}</p>
          <div className="operation-actions row-operational-actions">
          <Link className="text-action" href={`/${scope.companyId}/entregas?q=${encodeURIComponent(person.registration)}`}>Ver histórico</Link>
          {person.active && <details className="team-actions">
            <summary className="button" aria-label={`Ações de ${person.name}`} title="Ações"><span aria-hidden="true">⋯</span></summary>
            <div className="panel">
              <Link className="text-action" href={`/${scope.companyId}/entregas?edit=ficha&colaborador=${encodeURIComponent(person.id)}`}>Registrar entregas anteriores</Link>
              <Link className="text-action" href={`/${scope.companyId}/relatorios?tipo=ficha&colaborador=${encodeURIComponent(person.id)}`}>Abrir ficha individual</Link>
              {canGrant && <Link className="text-action" href={`${base}?encarregado=${encodeURIComponent(person.id)}`}>Gerenciar responsabilidade operacional</Link>}
            </div>
          </details>}
          </div>
        </div>
        <TeamMemberTabs key={pending} label={`Acompanhamento de ${person.name}`}
          initialTab={pending === "confirmacao" ? 1 : pending === "pedidos" ? 2 : pending === "faltantes" || pending === "sem-configuracao" ? 3 : 0}
          tabs={[
            { label: "Em uso", content: <>{deliveryTable(current, false)}
              {carriedItems.size > 0 && <details className="record-details"><summary>Itens em uso de outros contratos</summary>
                <TeamTable label="Itens em uso de outros contratos" columns={["Item", "CA", "Qtd."]}
                  rows={[...carriedItems].map(([id, item]) => [id, item.name, caText(item.certificate), item.quantity])} empty="" />
              </details>}</> },
            { label: "A confirmar", content: deliveryTable(waiting, true) },
            { label: "Pedidos em aberto", content: <TeamTable label="Pedidos em aberto" columns={["Item", "CA", "Qtd.", "Data do pedido", "Situação"]}
              rows={open.map((item) => [item.id, <>{item.equipment?.name ?? item.requestedItem ?? missingValue}{item.size && ` · Tam. ${item.size}`}<br />
                <small>{item.contract ? stockContractLabel(item.contract) : "Contrato não informado"}</small></>, caText(item.equipment?.certificate), item.quantity,
                formatDay(brazilDay(item.openedAt)), requestLabels[item.status]])} empty="Nenhum pedido em aberto." /> },
            { label: "Itens esperados", content: <TeamTable label="Itens esperados" columns={["Item", "CA", "Qtd. esperada", "Em uso", "A confirmar", "Situação"]}
              rows={checklist.map((item) => [item.equipmentId, item.equipment.name, caText(item.equipment.certificate), item.quantity, item.confirmed, item.waiting,
                item.missing ? <span className="badge deadline-danger">{missingText(item.missing)}</span> :
                  item.confirmed >= item.quantity ? "Em uso" : <span className="badge deadline-warning">A confirmar</span>,
              ])} empty={expectedEmpty} /> },
          ]} />
      </details>;
    })}</Fragment>)}</div> : <p className="panel team-empty">Nenhum colaborador encontrado para estes filtros.</p>}
  </>;
}
