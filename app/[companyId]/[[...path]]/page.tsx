import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { grantSupervisorAccess, publishReceiptTerm, removeEmployee, removeUserAccess, resetUserPassword, retireReceiptTerm, saveCompany, saveEmployee, saveSystemSettings, saveUnit, saveUser } from "@/app/organization-actions";
import { AccessScopeFields } from "@/components/access-scope-fields";
import { ActionForm } from "@/components/action-form";
import { Catalog, Deliveries, ExpectedItems, Inventory, Requests, Rules } from "@/components/equipment-pages";
import { EmployeeContractFields } from "@/components/employee-contract-fields";
import { withoutContractKey } from "@/lib/contract-requests";
import { Alerts, Dashboard, Reports } from "@/components/reporting-pages";
import { RowActions } from "@/components/row-actions";
import { TeamOverview } from "@/components/team-overview";
import { PageHeading as Heading } from "@/components/ui/page-heading";
import { sections, Workspace, type Section } from "@/components/workspace";
import { ItemShowcase } from "@/components/item-showcase";
import { AuditLog } from "@/components/audit-page";
import { MySizes, sizesSummary } from "@/components/employee-sizes";
import { canAdminister, requireScope, type AccessScope } from "@/lib/auth";
import { db } from "@/lib/db";
import { canAddEmployees, canGrantSupervisorAccess, contractIdentity, contractStockWhere, employeeContractsWhere, employeeContractLinksSelect, employeeHasDependencies, employeeRemovalSelect, employeesWhere, managedContracts, unitsWhere } from "@/lib/directory";
import { assignableRoles, companyBrands, employeeCompanyName, isCompany, roles } from "@/lib/organization";
import { passwordLength } from "@/lib/password";
import { employeeIdsMatching } from "@/lib/search";
import { passwordRule, settingKeys, settingRules, stockMinimumRule, systemSettings, type SettingKey } from "@/lib/settings";
import type { Role } from "@/generated/prisma/enums";

type Query = { [key: string]: string | string[] | undefined };

function Table({ label, columns, rows, mobile = false }: { label: string; columns: string[]; rows: ReactNode[][]; mobile?: boolean }) {
  return (
    <section className="panel">
      {rows.length ? (
        <div className={`table-scroll${mobile ? " records-mobile-cards" : ""}`} tabIndex={0} role="region" aria-label={label}>
          <table aria-label={label} role={mobile ? "table" : undefined}>
            <thead role={mobile ? "rowgroup" : undefined}><tr role={mobile ? "row" : undefined}>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
            <tbody role={mobile ? "rowgroup" : undefined}>{rows.map(([key, ...cells]) => <tr key={String(key)} role={mobile ? "row" : undefined}>{cells.map((cell, index) =>
              <td key={index} role={mobile ? "cell" : undefined}>{mobile ? <><span className="records-mobile-label" aria-hidden="true">{columns[index]}</span><div>{cell}</div></> : cell}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : <p className="empty">Nenhum registro encontrado.</p>}
    </section>
  );
}

function Status({ active }: { active: boolean }) {
  return <span className={`badge ${active ? "active" : ""}`}>{active ? "Ativo" : "Inativo"}</span>;
}

function NewLink({ base, children }: { base: string; children: ReactNode }) {
  return <Link className="button primary" href={`${base}?edit=novo`}>{children}</Link>;
}

function EditLink({ base, id, label }: { base: string; id: string; label: string }) {
  return <Link className="text-action" aria-label={`Editar ${label}`} href={`${base}?edit=${encodeURIComponent(id)}`}>Editar</Link>;
}

function Editor({ title, base, children }: { title: string; base: string; children: ReactNode }) {
  return (
    <section className="panel editor" aria-labelledby="editor-title">
      <div className="panel-heading"><h2 id="editor-title">{title}</h2><Link href={base} className="text-action">Voltar à lista</Link></div>
      {children}
    </section>
  );
}

function ActiveField({ active = true }: { active?: boolean }) {
  return <label className="check"><input name="active" type="checkbox" defaultChecked={active} /> Cadastro ativo</label>;
}

function TextField({ label, name, value, max = 120, upper = false }: { label: string; name: string; value?: string; max?: number; upper?: boolean }) {
  return <label className="field">{label}<input name={name} defaultValue={value} maxLength={max} required className={upper ? "uppercase-input" : undefined} /></label>;
}

async function Units({ scope, edit }: { scope: AccessScope; edit: string }) {
  // Unidades não estão no menu do colaborador: a URL direta também não abre.
  if (scope.role === "EMPLOYEE") notFound();
  const where = unitsWhere(scope);
  const units = await db.unit.findMany({ where, orderBy: { name: "asc" } });
  const admin = canAdminister(scope);
  const base = `/${scope.companyId}/unidades`;
  const current = units.find(({ id }) => id === edit);
  if (edit && (!admin || (edit !== "novo" && !current))) notFound();
  return (
    <>
      <Heading title="Unidades" description={scope.company.name}
        action={admin && !edit && <NewLink base={base}>Nova unidade</NewLink>} />
      {edit ? (
        <Editor title={current ? "Editar unidade" : "Nova unidade"} base={base}>
          <ActionForm key={edit} action={saveUnit.bind(null, scope.companyId, current?.id ?? null)} continueLabel="Salvar e continuar" reset={!current}>
            <TextField name="name" label="Nome da unidade" value={current?.name} />
            <ActiveField active={current?.active} />
          </ActionForm>
        </Editor>
      ) : (
        <Table label="Unidades" columns={["Nome", "Situação", ...(admin ? ["Ação"] : [])]}
          rows={units.map((unit) => [unit.id, unit.name, <Status active={unit.active} />,
            ...(admin ? [<EditLink base={base} id={unit.id} label={unit.name} />] : [])])} />
      )}
    </>
  );
}

async function Employees({ scope, edit, supervisorAccess, query, status, filters, viewerId }: {
  scope: AccessScope; edit: string; supervisorAccess: string; query: string; status: string; filters: Query; viewerId: string;
}) {
  const admin = canAdminister(scope);
  const canCreate = canAddEmployees(scope);
  const companyId = scope.companyId;
  const base = `/${companyId}/colaboradores`;
  const team = scope.role === "MANAGER" || scope.role === "SUPERVISOR";
  const title = scope.role === "EMPLOYEE" ? "Meu cadastro" : scope.role === "SUPERVISOR" ? "Minha equipe" : team ? "Equipe" : "Colaboradores";
  const remove = typeof filters.apagar === "string" ? filters.apagar : "";
  if (remove) {
    if (!admin) notFound();
    const person = await db.employee.findUnique({
      where: { companyId_id: { companyId, id: remove } }, select: employeeRemovalSelect,
    });
    if (!person) notFound();
    const linked = employeeHasDependencies(person);
    return <>
      <Heading title={title} />
      <Editor title="Apagar colaborador" base={base}>
        {person.scope?.userId === viewerId ? <p className="empty">Outro administrador precisa alterar o cadastro vinculado à sua conta.</p> :
          linked && !person.active && !person.scope?.active ? <p className="empty">{person.name} já está inativo. Os registros vinculados permanecem disponíveis.</p> :
            <ActionForm action={removeEmployee.bind(null, companyId, person.id, linked ? "deactivate" : "delete")}
              label={linked ? "Desativar colaborador" : "Apagar definitivamente"} destructive>
              <p><strong>{person.name}</strong> · Matrícula {person.registration}</p>
              <p>{linked
                ? "Este cadastro tem vínculos. A desativação preserva os registros e bloqueia o acesso vinculado nesta empresa."
                : "O cadastro será apagado definitivamente."}</p>
            </ActionForm>}
      </Editor>
    </>;
  }
  if (supervisorAccess) {
    if (!canGrantSupervisorAccess(scope)) notFound();
    const person = await db.employee.findFirst({
      where: { ...employeesWhere(scope), id: supervisorAccess, active: true },
      select: { id: true, name: true, contractId: true, contractLinks: { select: { warehouseId: true, manages: true } }, unit: { select: { name: true } }, scope: { select: { active: true, role: true } } },
    });
    if (!person) notFound();
    const options = await db.warehouse.findMany({
      where: { companyId, ...employeeContractsWhere(person), ...contractStockWhere(scope), active: true, unit: { ...unitsWhere(scope), active: true } },
      select: contractIdentity, orderBy: { name: "asc" },
    });
    return <>
      <Heading title="Responsabilidade operacional" description={`${person.name} · ${person.unit.name}`} />
      <Editor title="Contratos sob responsabilidade" base={base}>
        {!options.length ? <p className="empty">Nenhum contrato ativo deste colaborador está no seu escopo.</p> :
          person.scope && (!person.scope.active || !["EMPLOYEE", "SUPERVISOR"].includes(person.scope.role)) ? (
            <p className="empty">Revise o perfil desta pessoa em Acessos e perfis.</p>
          ) : (
            <ActionForm key={person.id} action={grantSupervisorAccess.bind(null, companyId, person.id)} label="Salvar responsabilidade">
              <fieldset className="inline-item-fields">
                <legend>Responsável Operacional (R.O.)</legend>
                {options.map((contract) => <label key={contract.id} className="check">
                  <input type="checkbox" name="managedContract" value={contract.id} defaultChecked={
                    person.contractLinks.some((link) => link.warehouseId === contract.id && link.manages)
                  } />
                  {contract.contractNumber ?? "Contrato sem número"} · {contract.unit.name}
                </label>)}
                {person.scope?.role === "SUPERVISOR" && <small>Sem contratos marcados, a pessoa passa a Colaborador nesta empresa. Se ela não tiver
                  contrato ativo como colaboradora, o acesso nesta empresa fica desativado. Outras empresas não são alteradas.</small>}
              </fieldset>
              {!person.scope && <div className="form-grid">
                <label className="field">E-mail de acesso<input name="email" type="email" maxLength={254} autoComplete="off" required /></label>
                <label className="field">Senha temporária<input name="password" type="password" autoComplete="new-password"
                  minLength={(await passwordRule()).min} maxLength={passwordLength.max} required />
                  <small>A pessoa deverá criar uma nova senha no primeiro acesso.</small>
                </label>
              </div>}
            </ActionForm>
          )}
      </Editor>
    </>;
  }
  if (edit) {
    if (!(edit === "novo" ? canCreate : admin)) notFound();
    const [current, units, contracts, openRequests] = await Promise.all([
      edit === "novo" ? null : db.employee.findUnique({ where: { companyId_id: { companyId, id: edit } }, include: { contractLinks: true } }),
      db.unit.findMany({ where: unitsWhere(scope), orderBy: { name: "asc" } }),
      db.warehouse.findMany({
        where: { companyId, ...contractStockWhere(scope), unit: unitsWhere(scope), OR: [
          { active: true, contractNumber: { not: null } },
          ...(edit === "novo" ? [] : [{ employees: { some: { id: edit } } }]),
          ...(edit === "novo" ? [] : [{ employeeLinks: { some: { employeeId: edit } } }]),
        ] },
        select: { id: true, unitId: true, contractNumber: true }, orderBy: { contractNumber: "asc" },
      }),
      edit === "novo" ? [] : db.equipmentRequest.groupBy({ by: ["contractId"], _count: true,
        where: { companyId, employeeId: edit, status: { in: ["WAITING_CATALOG", "PENDING_APPROVAL", "WAITING_DELIVERY"] } } }),
    ]);
    const soleManaged = scope.role === "SUPERVISOR" && contracts.length === 1 ? contracts[0] : undefined;
    if (edit !== "novo" && !current) notFound();
    return (
      <>
        <Heading title={title} description={scope.company.name} />
        <Editor title={current ? "Editar colaborador" : "Novo colaborador"} base={base}>
          {units.length ? (
            <ActionForm key={edit} action={saveEmployee.bind(null, companyId, current?.id ?? null)} continueLabel="Salvar e continuar" reset={!current}>
              <div className="form-grid">
                <TextField name="registration" label="Matrícula" value={current?.registration} max={32} />
                <TextField name="name" label="Nome completo" value={current?.name} upper />
                <div className="field">
                  <label htmlFor="employee-company">Empresa</label>
                  <input id="employee-company" name="contractorCompany" defaultValue={current?.contractorCompany ?? ""}
                    maxLength={120} placeholder={scope.company.name} aria-describedby="employee-company-help" />
                  <small id="employee-company-help">Deixe em branco para usar {scope.company.name}. Para terceirizados, informe a empresa empregadora, como LUK.</small>
                </div>
                <EmployeeContractFields units={units} contracts={contracts} initialUnit={current?.unitId ?? soleManaged?.unitId ?? ""}
                  initialContract={current?.contractId ?? soleManaged?.id ?? ""} fixedContract={Boolean(soleManaged)}
                  links={admin ? current?.contractLinks ?? [] : undefined}
                  openRequests={Object.fromEntries(openRequests.map(({ contractId, _count }) => [contractId ?? withoutContractKey, _count]))} />
                <TextField name="jobTitle" label="Função" value={current?.jobTitle} />
              </div>
              {current && <p className="report-hint">Medidas (informadas pelo colaborador): {sizesSummary(current) || "não informadas"}.</p>}
              <ActiveField active={current?.active} />
            </ActionForm>
          ) : <p className="empty">Nenhuma unidade está disponível para este cadastro. {admin && <Link className="text-action" href={`/${companyId}/unidades?edit=novo`}>Cadastrar unidade</Link>}</p>}
        </Editor>
      </>
    );
  }
  const contractFilter = !team && typeof filters.contrato === "string" ? filters.contrato.slice(0, 120) : "";
  const unitFilter = !team && typeof filters.unidade === "string" ? filters.unidade.slice(0, 120) : "";
  const people = await db.employee.findMany({
    where: {
      ...employeesWhere(scope),
      ...(!team && status ? { active: status === "ativo" } : {}),
      AND: [
        ...(unitFilter ? [{ unitId: unitFilter }] : []),
        ...(contractFilter ? [{ OR: [{ contractId: contractFilter }, { contractLinks: { some: { warehouseId: contractFilter } } }] }] : []),
      ],
      ...(!team && query ? { OR: [
        { id: { in: await employeeIdsMatching(companyId, query) } },
        { name: { contains: query, mode: "insensitive" } },
        { registration: { contains: query, mode: "insensitive" } },
        { contractorCompany: { contains: query, mode: "insensitive" } },
        ...(scope.company.name.toLocaleLowerCase("pt-BR").includes(query.toLocaleLowerCase("pt-BR")) ? [{ contractorCompany: null }] : []),
      ] } : {}),
    },
    include: { unit: { select: { name: true } }, contract: { select: contractIdentity }, contractLinks: { select: employeeContractLinksSelect },
      scope: { select: { userId: true, role: true, active: true } } },
    orderBy: { name: "asc" },
  });
  // Filtros que chegam por atalho (card da Visão geral) ficam visíveis e podem ser limpos, em vez de agir escondidos.
  const filterUnits = !team && scope.role !== "EMPLOYEE" ? await db.unit.findMany({ where: unitsWhere(scope), select: { id: true, name: true }, orderBy: { name: "asc" } }) : [];
  const filterContract = contractFilter ? await db.warehouse.findFirst({ where: { companyId, id: contractFilter }, select: { contractNumber: true, name: true } }) : null;
  return (
    <>
      <Heading title={title} description={team ? undefined : scope.company.name}
        action={canCreate && <NewLink base={base}>Novo colaborador</NewLink>} />
      {admin && typeof filters.cancelados === "string" && /^\d+$/.test(filters.cancelados) && Number(filters.cancelados) > 0 &&
        <p className="feedback success operation-feedback" role="status">{filters.resultado === "desativado" ? "Desligamento registrado." : "Contrato atualizado."} {Number(filters.cancelados) === 1 ?
          "1 solicitação anterior foi cancelada." : `${filters.cancelados} solicitações anteriores foram canceladas.`}</p>}
      {admin && (filters.resultado === "apagado" || filters.resultado === "desativado") &&
        <p className="feedback success operation-feedback" role="status">
          {filters.resultado === "apagado" ? "Colaborador apagado." : "Colaborador desativado."}
        </p>}
      {scope.role !== "EMPLOYEE" && !team && (
        <form className="filters" action={base}>
          {contractFilter && <input type="hidden" name="contrato" value={contractFilter} />}
          <label className="field">Nome, matrícula ou empresa<input name="q" type="search" maxLength={80} defaultValue={query} /></label>
          {filterUnits.length > 1 && <label className="field">Unidade<select name="unidade" defaultValue={unitFilter}>
            <option value="">Todas</option>{filterUnits.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
          </select></label>}
          <label className="field">Situação<select name="status" defaultValue={status}>
            <option value="">Todas</option><option value="ativo">Ativo</option><option value="inativo">Inativo</option>
          </select></label>
          <button className="button" type="submit">Filtrar</button>
          {filterContract && <p className="report-note">Contrato: {filterContract.contractNumber ?? filterContract.name} · <Link className="text-action"
            href={base + "?" + new URLSearchParams({ ...(query && { q: query }), ...(status && { status }), ...(unitFilter && { unidade: unitFilter }) })}>ver todos</Link></p>}
        </form>
      )}
      {scope.role === "SUPERVISOR" && !managedContracts(scope).length && <p className="feedback">Peça a um administrador para vincular seu cadastro a um contrato.</p>}
      {team ? <TeamOverview scope={scope} people={people} search={query} status={status} filters={filters} /> :
      <Table label={title} mobile columns={["Colaborador", "Função", "Empresa", "Unidade", "Contrato", "Situação", ...(admin ? ["Ação"] : [])]}
        rows={people.map((person) => [person.id, <>{person.name}<small className="stock-item-meta">Matrícula {person.registration}</small></>, person.jobTitle, employeeCompanyName(scope.company.name, person.contractorCompany), person.unit.name,
          [...new Set([person.contract?.contractNumber, ...person.contractLinks.map(({ warehouse }) => warehouse.contractNumber)].filter(Boolean))].join(", ") || "—",
          <Status active={person.active} />,
          ...(admin ? [<div className="operation-actions row-operational-actions">
            {person.active && <Link className="text-action" aria-label={`Registrar entrega para ${person.name}`}
              href={`/${companyId}/entregas?edit=novo&colaborador=${encodeURIComponent(person.id)}`}>Registrar entrega</Link>}
            <RowActions id={`employee-actions-${person.id}`} label={`Ações de ${person.name}`}>
              <Link className="text-action" href={`/${companyId}/entregas?q=${encodeURIComponent(person.registration)}`}>Ver histórico</Link>
              <Link className="text-action" href={`/${companyId}/relatorios?tipo=ficha&colaborador=${encodeURIComponent(person.id)}`}>Abrir ficha individual</Link>
              <EditLink base={base} id={person.id} label={person.name} />
              <Link className="text-action" aria-label={`Configurar acesso de ${person.name}`}
                href={`/${companyId}/usuarios?${person.scope ? `edit=${encodeURIComponent(person.scope.userId)}` :
                  `edit=novo&colaborador=${encodeURIComponent(person.id)}`}`}>Configurar acesso</Link>
              {person.active && <Link className="text-action" aria-label={`Registrar entregas anteriores de ${person.name}`}
                href={`/${companyId}/entregas?edit=ficha&colaborador=${encodeURIComponent(person.id)}`}>Registrar entregas anteriores</Link>}
              {person.scope?.userId !== viewerId && <Link className="text-action danger" href={`${base}?apagar=${encodeURIComponent(person.id)}`}>
                Apagar colaborador
              </Link>}
              {person.active && (person.contractId || person.contractLinks.length > 0) &&
                (!person.scope || (person.scope.active && ["EMPLOYEE", "SUPERVISOR"].includes(person.scope.role))) &&
                <Link className="text-action" href={`${base}?encarregado=${encodeURIComponent(person.id)}`}>Gerenciar responsabilidade operacional</Link>}
            </RowActions>
          </div>] : [])])} />}
      {scope.role === "EMPLOYEE" && <MySizes scope={scope} />}
    </>
  );
}

async function Users({ scope, edit, viewerId, profile, employeeId, remove, removed }: {
  scope: AccessScope; edit: string; viewerId: string; profile?: Role; employeeId: string; remove: string; removed: boolean;
}) {
  const companyId = scope.companyId;
  const base = `/${companyId}/usuarios`;
  if (!canAdminister(scope)) notFound();
  if (remove) {
    if (remove === viewerId) notFound();
    const current = await db.userScope.findUnique({
      where: { companyId_userId: { companyId, userId: remove } },
      select: { name: true, role: true, user: { select: { email: true } } },
    });
    if (!current) notFound();
    return <>
      <Heading title="Acessos e perfis" description={scope.company.name} />
      <Editor title="Apagar acesso" base={base}>
        <ActionForm action={removeUserAccess.bind(null, companyId, remove)} label="Confirmar exclusão do acesso" destructive>
          <p><strong>{current.name}</strong> · {current.user.email} · {roles[current.role]}</p>
          <p>Esta conta perderá o acesso a {scope.company.name}. O cadastro do colaborador, o histórico e os acessos a outras empresas serão preservados.</p>
        </ActionForm>
      </Editor>
    </>;
  }
  if (edit) {
    const [current, units, employees] = await Promise.all([
      edit === "novo" ? null : db.userScope.findUnique({
        where: { companyId_userId: { companyId, userId: edit } },
        include: { user: { select: { email: true } }, units: { select: { unitId: true } }, contracts: { select: { warehouseId: true } } },
      }),
      db.unit.findMany({ where: { companyId }, orderBy: { name: "asc" } }),
      db.employee.findMany({
        where: { companyId, OR: [{ scope: null }, { scope: { userId: edit } }] },
        select: { id: true, name: true, contractorCompany: true, unit: { select: { name: true } } }, orderBy: { name: "asc" },
      }),
    ]);
    if (edit !== "novo" && !current) notFound();
    const contractOptions = (await db.warehouse.findMany({
      where: { companyId, contractNumber: { not: null }, OR: [{ active: true, unit: { active: true } }, { id: { in: current?.contracts.map(({ warehouseId }) => warehouseId) ?? [] } }] },
      select: { id: true, unitId: true, contractNumber: true }, orderBy: { contractNumber: "asc" },
    })).map(({ id, unitId, contractNumber }) => ({ id, unitId, contractNumber: contractNumber ?? "" }));
    const person = !current ? employees.find((entry) => entry.id === employeeId) : undefined;
    return (
      <>
        <Heading title="Acessos e perfis" description={scope.company.name} />
        <Editor title={current ? "Editar acesso" : "Novo acesso"} base={base}>
          <ActionForm key={edit} action={saveUser.bind(null, companyId, current?.userId ?? null)} continueLabel="Salvar e continuar" reset={!current}>
            <div className="form-grid">
              <TextField name="name" label="Nome de exibição" value={current?.name ?? person?.name} />
              <label className="field">E-mail usado no login
                <input name="email" type="email" autoComplete="username" defaultValue={current?.user.email} maxLength={254} readOnly={!!current} required />
                {!current && <small>Use o e-mail da conta. Se ela já existir, informe o mesmo endereço para vincular o acesso.</small>}
              </label>
              {!current && (
                <label className="field">Senha temporária<input name="password" type="password" autoComplete="new-password" minLength={(await passwordRule()).min} maxLength={passwordLength.max} />
                  <small>Defina para contas novas. A pessoa trocará essa senha no primeiro login. Para uma conta existente, deixe em branco.</small>
                </label>
              )}
            </div>
            <AccessScopeFields employees={employees} companyName={scope.company.name} units={units} contracts={contractOptions} defaults={{
              role: current?.role ?? profile ?? "EMPLOYEE", employeeId: current?.employeeId ?? person?.id ?? "",
              allUnits: current?.allUnits ?? false, unitIds: current?.units.map(({ unitId }) => unitId) ?? [],
              contractIds: current?.contracts.map(({ warehouseId }) => warehouseId) ?? [],
            }} />
            <ActiveField active={current?.active} />
          </ActionForm>
        </Editor>
        {current && current.userId !== viewerId && <details className="panel editor password-admin">
          <summary>Redefinir senha</summary>
          <ActionForm action={resetUserPassword.bind(null, companyId, current.userId)} label="Redefinir senha" reset>
            <p>Isso encerra as sessões da conta. Informe a senha temporária à pessoa por um canal privado.</p>
            <label className="field">Nova senha temporária
              <input name="temporaryPassword" type="password" autoComplete="new-password" minLength={(await passwordRule()).min} maxLength={passwordLength.max} required />
            </label>
          </ActionForm>
        </details>}
      </>
    );
  }
  const users = await db.userScope.findMany({
    where: { companyId, ...(profile && { role: profile }) },
    include: {
      user: { select: { email: true } },
      units: { include: { unit: { select: { name: true } } } },
      contracts: { include: { warehouse: { select: { contractNumber: true } } } },
      employee: { select: { unit: { select: { name: true } } } },
    },
    orderBy: { name: "asc" },
  });
  return (
    <>
      <Heading title="Acessos e perfis" description={scope.company.name}
        action={<Link className="button primary" href={`${base}?edit=novo${profile ? `&perfil=${profile}` : ""}`}>Novo acesso</Link>} />
      {removed && <p className="feedback success operation-feedback" role="status">Acesso apagado.</p>}
      <details className="panel access-guide">
        <summary>Como atribuir perfis e permissões</summary>
        <div className="access-guide-content">
          <p>Em <strong>Colaboradores</strong>, use <strong>Configurar acesso</strong> na linha da pessoa. Informe o e-mail de login e escolha o perfil.</p>
          <dl>{(["SUPERVISOR", "MANAGER"] as const).map((role) => <div key={role}>
            <dt>{roles[role]}</dt><dd>{role === "SUPERVISOR" ? "O acesso cobre os contratos sob responsabilidade da pessoa."
              : "Marque unidades inteiras ou contratos específicos, mesmo em unidades diferentes."}</dd>
          </div>)}</dl>
        </div>
      </details>
      <form className="filters" action={base}>
        <label className="field">Perfil<select name="perfil" defaultValue={profile ?? ""}>
          <option value="">Todos os perfis</option>{assignableRoles(profile ?? undefined).map((id) => <option key={id} value={id}>{roles[id]}</option>)}
        </select></label><button className="button" type="submit">Filtrar</button>
      </form>
      <Table label="Acessos e perfis" mobile columns={["Nome", "E-mail de login", "Perfil", "Unidades ou contratos", "Situação", "Ações"]}
        rows={users.map((user) => [user.userId, user.name, user.user.email, roles[user.role],
          user.allUnits ? "Todas" : user.role === "EMPLOYEE" || user.role === "SUPERVISOR" ? user.employee?.unit.name ?? "—" :
            user.role === "MANAGER" && user.contracts.length ? `Contratos: ${user.contracts.map(({ warehouse }) => warehouse.contractNumber ?? "sem número")
              .sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true })).join(", ")}` :
            (user.units.map(({ unit }) => unit.name).sort().join(", ") || "—"),
          <Status active={user.active} />, <RowActions id={`access-actions-${user.userId}`} label={`Ações de ${user.name}`}>
            <EditLink base={base} id={user.userId} label={user.name} />
            {user.userId !== viewerId && <Link className="text-action danger" href={`${base}?apagar=${encodeURIComponent(user.userId)}`}>Apagar acesso</Link>}
          </RowActions>])} />
    </>
  );
}

const settingHints: Record<SettingKey, string> = {
  loginLimit: "Ao chegar nesse número de senhas erradas, o login fica bloqueado.",
  loginWindowMinutes: "As tentativas erradas contam dentro deste tempo e o bloqueio dura até ele acabar. Uma senha temporária libera na hora.",
  sessionHours: "Depois desse tempo, a pessoa entra de novo. Vale a partir do próximo login.",
  employeeSessionDays: "Para quem só usa Meus EPIs. Vale a partir do próximo login.",
  passwordMin: "Vale para senhas novas. As senhas atuais continuam funcionando.",
};

async function Company({ scope, feedback }: { scope: AccessScope; feedback: string }) {
  if (!canAdminister(scope) || !isCompany(scope.companyId)) notFound();
  const terms = await db.receiptTerm.findMany({ where: { companyId: scope.companyId }, orderBy: { version: "desc" }, take: 10,
    select: { version: true, content: true, publishedAt: true, retiredAt: true, _count: { select: { acceptances: true } } } });
  const latest = terms[0];
  const active = latest && !latest.retiredAt ? latest : null;
  const settings = await systemSettings();
  const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
  return (
    <>
      <Heading title="Empresa" description={companyBrands[scope.companyId].label} />
      <section className="panel editor" aria-label="Dados da empresa">
        <ActionForm action={saveCompany.bind(null, scope.companyId)}>
          <div className="form-grid">
            <TextField name="name" label="Nome de exibição" value={scope.company.name} />
            <label className="field">{stockMinimumRule.label}
              <input name="defaultStockMinimum" type="number" inputMode="numeric" min={stockMinimumRule.min} max={stockMinimumRule.max}
                defaultValue={scope.company.defaultStockMinimum} required />
              <small>Vale para itens sem mínimo definido no contrato nem na unidade. Tamanhos sem mínimo alertam só ao zerar.</small>
            </label>
          </div>
        </ActionForm>
      </section>
      <section className="panel editor settings-panel" aria-labelledby="access-rules-title">
        <h2 id="access-rules-title">Regras de acesso</h2>
        <p><small>Valem para {Object.values(companyBrands).map(({ label }) => label).join(" e ")}, porque a mesma conta pode acessar as duas empresas.
          Só o administrador altera, e cada mudança fica registrada na Auditoria.</small></p>
        <ActionForm action={saveSystemSettings.bind(null, scope.companyId)}>
          <div className="form-grid">
            {settingKeys.map((key) => <label className="field" key={key}>{settingRules[key].label}
              <span className="input-with-unit"><input name={key} type="number" inputMode="numeric" min={settingRules[key].min} max={settingRules[key].max}
                defaultValue={settings[key]} required /><span>{settingRules[key].unit}</span></span>
              <small>{settingHints[key]} De {settingRules[key].min} a {settingRules[key].max}. Padrão: {settingRules[key].fallback}.</small>
            </label>)}
          </div>
        </ActionForm>
      </section>
      <section className="panel editor receipt-term-admin" aria-labelledby="receipt-term-title">
        <h2 id="receipt-term-title">Termo de recebimento</h2>
        {feedback === "publicado" && <p className="feedback success" role="status">Nova versão do termo publicada.</p>}
        {feedback === "desativado" && <p className="feedback success" role="status">Termo desativado. As confirmações voltam a ser simples.</p>}
        <p>{active ? <>Versão vigente: <strong>{scope.companyId}-v{active.version}</strong>, publicada em {date.format(active.publishedAt)} ·{" "}
          {active._count.acceptances} {active._count.acceptances === 1 ? "aceite" : "aceites"}.</> :
          "Nenhum termo vigente. O colaborador confirma o recebimento sem termo e sem código de verificação."}</p>
        <p><small>Ao publicar, as próximas confirmações exigem a leitura e o aceite do termo, com código de verificação, selo do servidor, data e hora,
          IP e navegador. Os aceites já registrados guardam a versão lida e não mudam. Valide o texto com o jurídico ou o SESMT.</small></p>
        <ActionForm action={publishReceiptTerm.bind(null, scope.companyId, latest?.version ?? 0)} label={active ? "Publicar nova versão" : "Publicar termo"}>
          <label className="field">Texto do termo
            <textarea name="content" rows={14} minLength={50} maxLength={20_000} required defaultValue={active?.content ?? ""} />
          </label>
        </ActionForm>
        {active && <ActionForm action={retireReceiptTerm.bind(null, scope.companyId, active.version)} label="Desativar termo" destructive>
          <p>As confirmações seguintes deixam de exigir o termo. Os aceites registrados continuam válidos.</p>
        </ActionForm>}
        {terms.length > 0 && <details className="record-details"><summary>Versões publicadas</summary>
          <ul>{terms.map((term) => <li key={term.version}>{scope.companyId}-v{term.version} · publicada em {date.format(term.publishedAt)}
            {term.retiredAt ? ` · encerrada em ${date.format(term.retiredAt)}` : " · vigente"} · {term._count.acceptances} aceite(s)</li>)}</ul>
        </details>}
      </section>
    </>
  );
}

export default async function CompanyPage({ params, searchParams }: {
  params: Promise<{ companyId: string; path?: string[] }>;
  searchParams: Promise<Query>;
}) {
  const { companyId, path = [] } = await params;
  if (!isCompany(companyId) || path.length > 1) notFound();
  const section = (path[0] ?? "dashboard") as Section;
  if (!Object.hasOwn(sections, section) || section === "manutencao") notFound();
  const { scope, viewer } = await requireScope(companyId);
  const search = await searchParams;
  const edit = typeof search.edit === "string" ? search.edit : "";
  const query = typeof search.q === "string" ? search.q.trim().slice(0, 80) : "";
  const status = search.status === "ativo" || search.status === "inativo" ? search.status : "";
  const companies = viewer.scopes.map((entry) => entry.company);
  const team = section === "colaboradores" && !edit && (scope.role === "MANAGER" || scope.role === "SUPERVISOR");
  const unitId = (team || section === "estoque" || section === "alertas" || section === "relatorios") && typeof search.unidade === "string" ? search.unidade : undefined;
  const contract = search.contrato ?? (section === "estoque" ? search.almoxarifado : undefined);
  const contractId = (team || section === "estoque") && typeof contract === "string" ? contract : undefined;
  const content = {
    dashboard: <Dashboard scope={scope} unitId={typeof search.unidade === "string" ? search.unidade : ""} />,
    unidades: <Units scope={scope} edit={edit} />,
    colaboradores: <Employees scope={scope} edit={edit} query={query} status={status} viewerId={viewer.id}
      supervisorAccess={typeof search.encarregado === "string" ? search.encarregado : ""} filters={search} />,
    usuarios: <Users scope={scope} edit={edit} viewerId={viewer.id}
      remove={typeof search.apagar === "string" ? search.apagar : ""} removed={search.resultado === "apagado"}
      profile={typeof search.perfil === "string" && Object.hasOwn(roles, search.perfil) ? search.perfil as Role : undefined}
      employeeId={typeof search.colaborador === "string" ? search.colaborador : ""} />,
    empresa: <Company scope={scope} feedback={typeof search.termo === "string" ? search.termo : ""} />,
    epis: <Catalog scope={scope} edit={edit} saved={search.salvo === "1"} />,
    contratos: <Inventory scope={scope} viewerId={viewer.id} operation="" contractsOnly feedback={search.reativado === "1" ? "Contrato reativado." : ""} />,
    estoque: <Inventory scope={scope} viewerId={viewer.id} query={search} operation={typeof search.acao === "string" ? search.acao : ""} registered={search.entrada === "1"}
      lotId={typeof search.lote === "string" ? search.lote : ""} feedback={search.encerrado === "1" ? "Contrato encerrado." : search.alterado === "1" ? "Quantidade ajustada." : ""}
      warehouseId={typeof search.contrato === "string" ? search.contrato : typeof search.almoxarifado === "string" ? search.almoxarifado : ""} />,
    entregas: <Deliveries scope={scope} query={search} create={edit === "novo"} paper={edit === "ficha"}
      correction={edit !== "novo" && edit !== "ficha" ? edit : ""}
      remove={typeof search.apagar === "string" ? search.apagar : ""}
      employeeId={(edit === "novo" || edit === "ficha" || search.registrada === "ficha") && typeof search.colaborador === "string" ? search.colaborador : ""}
      requestId={typeof search.solicitacao === "string" ? search.solicitacao : ""}
      registered={typeof search.registrada === "string" && ["ficha", "1", "editada", "apagada", "devolvida"].includes(search.registrada) ? search.registrada : ""} />,
    solicitacoes: <Requests scope={scope} edit={edit} status={typeof search.status === "string" ? search.status : ""}
      queue={typeof search.fila === "string" ? search.fila : ""} sent={search.enviada === "1"}
      contract={typeof search.contrato === "string" ? search.contrato.slice(0, 120) : ""}
      unit={typeof search.unidade === "string" ? search.unidade.slice(0, 120) : ""}
      treatment={typeof search.tratamento === "string" ? search.tratamento : ""}
      cancelled={typeof search.cancelados === "string" && /^\d{1,5}$/.test(search.cancelados) ? Number(search.cancelados) : 0} />,
    "meus-epis": <Deliveries scope={scope} create={false} requestId="" registered="" personal retired={search.retirado === "1"} refused={search.naoconfirmado === "1"}
      confirmed={Math.min(200, Math.max(0, Math.floor(Number(search.confirmado)) || 0))} />,
    "minhas-solicitacoes": <Requests scope={scope} edit={edit} status={typeof search.status === "string" ? search.status : ""}
      sent={search.enviada === "1"} personal item={typeof search.item === "string" ? search.item.slice(0, 120) : ""} />,
    catalogo: <ItemShowcase scope={scope} query={query} />,
    alertas: <Alerts scope={scope} query={search} />,
    relatorios: <Reports scope={scope} query={search} />,
    "regras-aprovacao": <Rules scope={scope} />,
    "itens-esperados": <ExpectedItems scope={scope} />,
    auditoria: <AuditLog scope={scope} query={search} />,
  };
  return <Workspace scope={scope} companies={companies} section={section} unitId={unitId} contractId={contractId}>{content[section]}</Workspace>;
}
