import { confirmAllConferences } from "@/app/equipment-actions";
import { ActionForm } from "@/components/action-form";
import { canAdminister, type AccessScope } from "@/lib/auth";
import { pendingConferences, pendingConferenceToken } from "@/lib/bulk-conference";
import { db } from "@/lib/db";

/** CONFERÊNCIA RÁPIDA (TEMPORÁRIA). Painel do administrador em Colaboradores. Remover junto com lib/bulk-conference.ts. */
export async function BulkConference({ scope, done }: { scope: AccessScope; done: number }) {
  if (!canAdminister(scope)) return null;
  const rows = await pendingConferences(db, scope);
  if (!rows.length && !done) return null;
  const units = rows.reduce((sum, row) => sum + row.eligible, 0);
  const people = new Set(rows.map(({ employeeId }) => employeeId)).size;
  return <section className="panel request-treatment" aria-labelledby="bulk-conference-title">
    <h2 id="bulk-conference-title">Conferência rápida</h2>
    {done > 0 && <p className="feedback success" role="status">{done === 1 ? "1 entrega conferida" : `${done} entregas conferidas`} com a quantidade máxima.</p>}
    {rows.length > 0 ? <ActionForm action={confirmAllConferences.bind(null, scope.companyId, pendingConferenceToken(rows), rows.length)}
      label={`Conferir tudo (${units} ${units === 1 ? "unidade" : "unidades"})`}>
      <p><strong>{rows.length}</strong> {rows.length === 1 ? "entrega anterior aguarda" : "entregas anteriores aguardam"} conferência,
        de <strong>{people}</strong> {people === 1 ? "colaborador" : "colaboradores"}. O botão registra todas como <strong>em posse</strong>,
        na quantidade máxima ({units} {units === 1 ? "unidade" : "unidades"}). Itens com troca em aberto e conferências já feitas não são alterados.
        O estoque não é movimentado, e cada conferência fica na auditoria.</p>
    </ActionForm> : <p>Não há conferências pendentes.</p>}
  </section>;
}
