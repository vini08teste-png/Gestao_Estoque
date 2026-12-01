import Link from "next/link";
import { notFound } from "next/navigation";
import { checkEmployeeEquipment, saveUnregisteredEquipment } from "@/app/equipment-actions";
import { ActionForm } from "@/components/action-form";
import { PageHeading } from "@/components/ui/page-heading";
import type { AccessScope } from "@/lib/auth";
import { db } from "@/lib/db";
import { employeesWhere } from "@/lib/directory";
import { canCheckEquipment } from "@/lib/equipment-access";
import { formatDay, unregisteredLimit } from "@/lib/equipment";
import { conferenceGroups, conferenceOrder, conferenceRowSelect, conferenceWhere } from "@/lib/equipment-check";
import { stockContractLabel } from "@/lib/organization";

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

/** Conferência inicial dos EPIs de um colaborador, aberta a partir de Minha equipe ou de Colaboradores. */
export async function EquipmentConference({ scope, employeeId }: { scope: AccessScope; employeeId: string }) {
  if (!canCheckEquipment(scope)) notFound();
  const { companyId } = scope;
  const back = `/${companyId}/colaboradores`;
  const person = await db.employee.findFirst({ where: { ...employeesWhere(scope), id: employeeId, active: true },
    select: { id: true, name: true, registration: true, jobTitle: true } });
  if (!person) notFound();
  const [rows, unregistered, catalog] = await Promise.all([
    db.delivery.findMany({ where: conferenceWhere(scope, person.id), select: conferenceRowSelect, orderBy: conferenceOrder }),
    db.unregisteredEquipment.findMany({ where: { companyId, employeeId: person.id },
      select: { equipmentId: true, quantity: true, recordedAt: true, equipment: { select: { name: true } } }, orderBy: { equipment: { name: "asc" } } }),
    db.equipment.findMany({ where: { companyId, active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const groups = conferenceGroups(rows);
  return <>
    <PageHeading title="Conferência de EPIs" description={`${person.name} · Matrícula ${person.registration} · ${person.jobTitle}`}
      action={<Link className="button" href={back}>Voltar à equipe</Link>} />
    <section className="panel operation-feedback conference-guide">
      <p>Informe quantas unidades das entregas anteriores continuam com o colaborador. A conferência não movimenta o estoque
        e não altera as entregas, confirmações ou comprovantes originais. As unidades não localizadas são associadas primeiro às entregas mais antigas.</p>
    </section>
    <h2 className="section-title">Registros anteriores</h2>
    {groups.length ? <div className="request-list conference-list">{groups.map((group) => <article className="panel request-card conference-item"
      key={group.equipmentId} aria-labelledby={`conferencia-${group.equipmentId}`}>
      <h3 id={`conferencia-${group.equipmentId}`}>{group.name}</h3>
      <dl className="conference-counts">
        <div><dt>Registrado anteriormente</dt><dd>{group.registered}</dd></div>
        <div><dt>Ainda não conferido</dt><dd>{group.pending}</dd></div>
        <div><dt>Confirmado em posse</dt><dd>{group.located}</dd></div>
        <div><dt>Não localizado</dt><dd>{group.notLocated}</dd></div>
      </dl>
      {group.lastCheck && <p className="conference-status">Última conferência em {dateTime.format(group.lastCheck)}</p>}
      <details className="record-details">
        <summary>Entregas de origem ({group.rows.length})</summary>
        <ul className="conference-sources">{group.rows.map((row) => <li key={row.id}>
          {formatDay(row.deliveredAt)} · {row.quantity} un. registradas
          {row.eligible !== row.quantity && ` · ${row.eligible} elegíveis`}
          {" · "}{row.contractNumber ?? (row.stock ? stockContractLabel(row.stock.warehouse) : "Contrato não informado")}
          {" · "}{row.conferenceRevision ? `${row.eligible - row.conferenceMissing} em uso, ${row.conferenceMissing} não localizada(s)` : "a conferir"}
        </li>)}</ul>
      </details>
      {group.openReplacement ? <p className="feedback">Há uma troca em aberto para este item. Conclua ou cancele a troca antes da conferência.</p> :
        <ActionForm key={group.token} action={checkEmployeeEquipment.bind(null, companyId, person.id, group.equipmentId, group.token)}
          label={group.fullyChecked ? "Corrigir conferência" : "Registrar conferência"}>
          <label className="field">Quantidade em posse do colaborador
            <input type="number" name="located" required min={0} max={group.eligible} inputMode="numeric"
              defaultValue={group.fullyChecked ? group.located : undefined} />
            <small>De 0 a {group.eligible} un. registradas.</small>
          </label>
        </ActionForm>}
    </article>)}</div> : <p className="panel empty">Nenhuma entrega anterior deste colaborador aguarda conferência no seu escopo.</p>}
    <h2 className="section-title" id="itens-sem-registro">Itens encontrados sem registro</h2>
    <section className="panel editor">
      <p>Use quando o colaborador tiver um item que não aparece no histórico. A situação fica identificada, sem criar entrega.
        Se houver comprovante, <Link className="text-action" href={`/${companyId}/entregas?edit=ficha&colaborador=${encodeURIComponent(person.id)}`}>registre a entrega anterior</Link>.</p>
      {unregistered.length > 0 && <ul className="conference-sources">{unregistered.map((row) => <li key={row.equipmentId}>
        <strong>{row.equipment.name}</strong> · {row.quantity} un. · identificado em {dateTime.format(row.recordedAt)}
      </li>)}</ul>}
      <ActionForm action={saveUnregisteredEquipment.bind(null, companyId, person.id)} label="Salvar identificação" reset>
        <div className="form-grid">
          <label className="field">Item<select name="equipment" required defaultValue="">
            <option value="">Selecione</option>
            {catalog.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <label className="field">Quantidade<input type="number" name="quantity" required min={0} max={unregisteredLimit} inputMode="numeric" />
            <small>Informe 0 para remover a identificação.</small></label>
        </div>
      </ActionForm>
    </section>
  </>;
}
