import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { registerIndependentReturn } from "@/app/equipment-actions";
import { ActionForm } from "@/components/action-form";
import { ContractClosureDialog } from "@/components/contract-closure-dialog";
import type { AccessScope } from "@/lib/auth";
import { db } from "@/lib/db";
import { withSize } from "@/lib/sizes";
import { closedContractReturn, deliveryOriginLot, itemReturnsToStock, personalUseReturn, returnConditions } from "@/lib/delivery-returns";
import { handlesStock, operationalDeliveryWhere } from "@/lib/equipment-access";
import { caText, formatDay, inputDay, inUseQuantity, notReceived, remainingItemQuantity, todayInBrazil } from "@/lib/equipment";
import { stockContractLabel } from "@/lib/organization";

/** Caminho interno seguro para voltar à tela de origem da devolução. */
export function returnBackPath(companyId: string, value: unknown) {
  return typeof value === "string" && value.startsWith(`/${companyId}/`) && !value.startsWith("//") && !value.includes("\\") ?
    value.slice(0, 300) : `/${companyId}/entregas`;
}

/** Janela de registro de devolução independente, aberta a partir do Histórico ou de Minha equipe. */
export async function DeliveryReturnDialog({ scope, deliveryId, back }: { scope: AccessScope; deliveryId: string; back: string }) {
  if (!handlesStock(scope)) notFound();
  const { companyId } = scope;
  const row = await db.delivery.findFirst({
    where: { AND: [operationalDeliveryWhere(scope), { id: deliveryId }] },
    include: {
      employee: { select: { name: true, registration: true } }, equipment: { select: { name: true, certificate: true } },
      stock: { select: { warehouse: { select: { name: true, contractNumber: true, active: true, unit: { select: { name: true } } } } } },
      historicalContract: { select: { name: true, contractNumber: true, active: true, unit: { select: { name: true } } } },
      retirements: { select: { id: true, reason: true }, orderBy: { retiredAt: "asc" }, take: 1 }, receipt: { select: { deliveryId: true } },
      replacementRequests: { where: { status: { in: ["WAITING_CATALOG", "PENDING_APPROVAL", "WAITING_DELIVERY"] } }, select: { id: true }, take: 1 },
    },
  });
  if (!row) notFound();
  const contract = row.stock?.warehouse ?? row.historicalContract;
  const remaining = remainingItemQuantity(row);
  const lotId = await deliveryOriginLot(db, companyId, row.warehouseId, row.id);
  const today = todayInBrazil();
  const lot = lotId ? await db.equipmentLot.findUnique({ where: { companyId_id: { companyId, id: lotId } },
    select: { expiresAt: true, blocked: true, equipment: { select: { active: true, category: true, reusable: true } } } }) : null;
  // EPI de uso individual (protetor auricular, luva, respirador...) não volta ao estoque: só uniforme ou EPI marcado como reutilizável.
  // "Não recebi": o material não chegou a ser usado; mesmo EPI de uso individual pode voltar ao estoque.
  const refused = notReceived(row);
  const personalUse = !refused && Boolean(lot && !itemReturnsToStock(lot.equipment));
  // Unidades retiradas de uso nunca voltam ao estoque: o apto só cobre as unidades em uso (ou todas, se não foram recebidas).
  const inUse = refused ? remaining : inUseQuantity(row);
  const reusable = inUse > 0 && !personalUse && Boolean(lot && !lot.blocked && lot.equipment.active && (!lot.expiresAt || lot.expiresAt >= today));
  const unavailable = contract && !contract.active ? closedContractReturn : row.replacementRequests.length ? "Há uma troca em aberto para esta entrega. Conclua ou cancele a troca antes da devolução." :
      !remaining ? (row.retirements.length ? "As unidades retiradas de uso desta entrega já foram devolvidas." : "Não há unidades em uso nesta entrega.") : "";
  return <ContractClosureDialog back={back} title="Registrar devolução" backLabel="Voltar"
    contract={`${row.employee.name} · Matrícula ${row.employee.registration}`}>
    <dl className="return-summary">
      <div><dt>Item</dt><dd>{withSize(row.equipment.name, row.size)}</dd></div>
      <div><dt>CA</dt><dd>{caText(row.equipment.certificate)}</dd></div>
      <div><dt>Contrato de origem</dt><dd>{contract ? `${stockContractLabel(contract)} · ${contract.unit.name}` : row.contractNumber ?? "Não informado"}</dd></div>
      <div><dt>Entrega de origem</dt><dd>{formatDay(row.deliveredAt)} · {row.quantity} un. entregues</dd></div>
      <div><dt>Já devolvidas ou substituídas</dt><dd>{row.returnedQuantity + row.replacedWithoutReturn} un.</dd></div>
      {/* Sem esta linha, a conta "entregues − devolvidas = disponível" não fechava quando a conferência não localizou unidades. */}
      {row.conferenceMissing > 0 && <div><dt>Não localizadas na conferência</dt><dd>{row.conferenceMissing} un.</dd></div>}
      {row.retiredQuantity > 0 && <div><dt>Retiradas de uso</dt><dd>{row.retiredQuantity} un.</dd></div>}
      <div><dt>Disponível para devolução</dt><dd><strong>{remaining} un.</strong></dd></div>
      <div><dt>Lote de origem</dt><dd>{!lotId ? "Não identificado" : lot?.expiresAt ? `Validade ${formatDay(lot.expiresAt)}${reusable ? "" : " · indisponível para reutilização"}` :
        reusable ? "Sem validade informada" : "Indisponível para reutilização"}</dd></div>
    </dl>
    {unavailable ? <p className="feedback" role="note">{unavailable}</p> :
      <ActionForm action={registerIndependentReturn.bind(null, companyId, row.id, randomUUID(), remaining, back)} label="Registrar devolução">
        <div className="form-grid">
          <label className="field">Quantidade devolvida<input type="number" name="quantity" min={1} max={remaining} required inputMode="numeric"
            defaultValue={remaining === 1 ? 1 : undefined} /></label>
          <label className="field">Data da devolução<input type="date" name="returnedAt" required min={inputDay(row.deliveredAt)} max={inputDay(today)}
            defaultValue={inputDay(today)} /></label>
        </div>
        <fieldset className="inline-item-fields">
          <legend>Condição do material</legend>
          <label className="check"><input type="radio" name="condition" value="apto" required disabled={!reusable} /> {returnConditions.apto}</label>
          <label className="check"><input type="radio" name="condition" value="indisponivel" required defaultChecked={!reusable} /> {returnConditions.indisponivel}</label>
          {refused && reusable && <small>O colaborador informou que não recebeu: se o material está em condições, devolva como apto e ele volta ao estoque.</small>}
          {!refused && reusable && row.retiredQuantity > 0 && <small>Apto vale só para as {inUse} un. em uso; as {row.retiredQuantity} un. retiradas de uso são devolvidas como indisponíveis.</small>}
          {!reusable && <small>{!inUse && row.retiredQuantity > 0 ? "Este item foi retirado de uso. A devolução é registrada como indisponível e não volta ao estoque." : !lotId ? "O lote original não foi identificado. O material não volta automaticamente ao estoque; trate a entrada no estoque se for o caso." :
            personalUse ? personalUseReturn : "O lote original está vencido, bloqueado ou o item está inativo."}</small>}
        </fieldset>
      </ActionForm>}
  </ContractClosureDialog>;
}
