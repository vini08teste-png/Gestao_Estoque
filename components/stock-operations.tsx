import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { adjustStock, closeContract, createStockTransfer, resolveStockTransfer } from "@/app/equipment-actions";
import { ActionForm } from "@/components/action-form";
import { ContractClosureDialog } from "@/components/contract-closure-dialog";
import { RowActions } from "@/components/row-actions";
import { PageHeading } from "@/components/ui/page-heading";
import type { AccessScope } from "@/lib/auth";
import { canCloseContract, canTransferStock, contractPending, operatingContracts } from "@/lib/contract-operations";
import { db } from "@/lib/db";
import { contractStockWhere, unitsWhere } from "@/lib/directory";
import { formatDay } from "@/lib/equipment";
import { stockContractLabel } from "@/lib/organization";

export async function StockOperation({ scope, operation, warehouseId, lotId, viewerId, equipmentId }: {
  scope: AccessScope; operation: string; warehouseId: string; lotId: string; viewerId: string; equipmentId?: string;
}) {
  const companyId = scope.companyId;
  const root = `/${companyId}/estoque`;
  const page = (title: string, content: React.ReactNode) => <>
    <PageHeading title={title} action={<Link className="button" href={root}>Voltar ao estoque</Link>} />
    {content}
  </>;
  if (operation === "movimentacoes") {
    const position = await db.stock.findFirst({ where: { companyId, warehouseId, lotId, warehouse: operatingContracts(scope) },
      include: { warehouse: true, lot: { include: { equipment: true } } } });
    if (!position) notFound();
    const records = await db.stockMovement.findMany({ where: { companyId, warehouseId, lotId },
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }], take: 50 });
    const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
    return page("Movimentações de estoque", <section className="panel">
      <div className="panel-heading"><h2>{position.lot.equipment.name} · {stockContractLabel(position.warehouse)}</h2><p>Até 50 registros mais recentes</p></div>
      {records.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Movimentações">
        <table><thead><tr><th scope="col">Data e hora</th><th scope="col">Operação</th><th scope="col">Quantidade</th></tr></thead>
          <tbody>{records.map((row) => <tr key={row.id}>
            <td className="table-value"><time dateTime={row.occurredAt.toISOString()}>{date.format(row.occurredAt)}</time></td>
            <td>{row.adjustment ? "Ajuste" : row.transferId ? "Transferência" : row.deliveryId ? row.delta < 0 ? "Entrega" : "Estorno de entrega" : "Entrada"}</td>
            <td>{row.delta > 0 ? `+${row.delta}` : row.delta}</td>
          </tr>)}</tbody></table>
      </div> : <p className="empty">Nenhuma movimentação registrada para esta posição.</p>}
    </section>);
  }
  if (operation === "encerrar") {
    if (!canCloseContract(scope)) notFound();
    const contract = await db.warehouse.findFirst({ where: { companyId, id: warehouseId, active: true, unit: unitsWhere(scope) }, include: { unit: true } });
    if (!contract) notFound();
    const pending = await contractPending(db, companyId, contract.id, contract.unitId);
    const labels = { stock: "Unidades no estoque", requests: "Solicitações pendentes", receipts: "Entregas a confirmar",
      people: "Colaboradores ativos vinculados", transfers: "Transferências pendentes" };
    const filters = new URLSearchParams({ recebimento: "pendente", contrato: contract.id });
    const resolution = { stock: [`${root}?contrato=${contract.id}`, "Consultar saldo"], requests: [`/${companyId}/solicitacoes?status=aberto`, "Consultar solicitações abertas"],
      receipts: [`/${companyId}/entregas?${filters}`, "Consultar recebimentos do contrato"], people: [`/${companyId}/colaboradores`, "Revisar vínculos da equipe"],
      transfers: [`${root}?acao=transferencias`, "Consultar transferências"] };
    return <ContractClosureDialog back={root} contract={`${stockContractLabel(contract)} · ${contract.unit.name}`}>
      <dl className="form-stack">{Object.entries(pending).map(([key, count]) => <div className="contract-closure-count" key={key}>
        <dt>{labels[key as keyof typeof labels]}{count > 0 && <><br /><Link className="text-action" href={resolution[key as keyof typeof resolution][0]}>{resolution[key as keyof typeof resolution][1]}</Link></>}</dt><dd><strong>{count}</strong></dd>
      </div>)}</dl>
      {Object.values(pending).some(Boolean) ? <p className="empty">Resolva as pendências antes de encerrar o contrato.</p> :
        <ActionForm action={closeContract.bind(null, companyId, contract.id)} label="Confirmar encerramento" destructive>
          <p>O contrato será encerrado para novas operações. O histórico continuará disponível.</p>
        </ActionForm>}
    </ContractClosureDialog>;
  }
  if (operation === "ajustar" || operation === "zerar") {
    const stock = await db.stock.findFirst({
      where: { companyId, warehouseId, lotId, warehouse: operatingContracts(scope) },
      include: { warehouse: true, lot: { include: { equipment: true } } },
    });
    if (!stock) notFound();
    const erase = operation === "zerar";
    return page(erase ? "Excluir saldo da posição" : "Editar quantidade", <section className="panel editor">
      <div className="panel-heading"><h2>{stock.lot.equipment.name}</h2></div>
      <ActionForm action={adjustStock.bind(null, companyId, warehouseId, lotId, stock.quantity, erase)}
        label={erase ? "Confirmar exclusão do saldo" : "Salvar quantidade"} destructive={erase}>
        <p>{stockContractLabel(stock.warehouse)} · {stock.lot.expiresAt ? `Validade ${formatDay(stock.lot.expiresAt)}` : "Sem validade informada"}</p>
        {erase ? <p>O saldo desta posição passa de {stock.quantity} para zero. As movimentações ficam registradas.</p> :
          <label className="field">Quantidade correta<input name="quantity" type="number" min="0" max="2147483647" defaultValue={stock.quantity} required /></label>}
      </ActionForm>
    </section>);
  }
  if (!canTransferStock(scope)) notFound();
  const [contracts, allowed, visible, items] = await Promise.all([
    db.warehouse.findMany({ where: scope.role === "SUPERVISOR" ? { companyId, active: true, unit: { active: true } } : operatingContracts(scope),
      include: { unit: true }, orderBy: { name: "asc" } }),
    db.warehouse.findMany({ where: operatingContracts(scope), select: { id: true } }),
    db.warehouse.findMany({ where: { companyId, ...contractStockWhere(scope), unit: unitsWhere(scope) }, select: { id: true } }),
    db.equipment.findMany({ where: { companyId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const ids = allowed.map(({ id }) => id);
  const visibleIds = visible.map(({ id }) => id);
  const transfers = await db.stockTransfer.findMany({ where: { companyId, OR: [
    { requesterId: viewerId }, ...(scope.role === "SUPERVISOR" ? [
      { originId: { in: visibleIds } }, { destinationId: { in: visibleIds } },
    ] : [{ originId: { in: visibleIds }, destinationId: { in: visibleIds } }]),
  ] }, include: { equipment: true, origin: true, destination: true }, orderBy: { requestedAt: "desc" } });
  return page("Transferências de estoque", <>
    <section className="panel editor">
      <div className="panel-heading"><h2>Nova transferência</h2></div>
      <ActionForm action={createStockTransfer.bind(null, companyId, randomUUID())} label="Registrar transferência">
        <div className="form-grid">
          {[["origin", "Contrato de origem"], ["destination", "Contrato de destino"]].map(([name, label]) =>
            <label className="field" key={name}>{label}<select name={name} required defaultValue={name === "origin" && ids.includes(warehouseId) ? warehouseId : ""}>
              <option value="">Selecione</option>{contracts.map((row) => <option key={row.id} value={row.id}>{stockContractLabel(row)} · {row.unit.name}</option>)}
            </select></label>)}
          <label className="field">Item<select name="equipment" required defaultValue={items.some(({ id }) => id === equipmentId) ? equipmentId : ""}>
            <option value="">Selecione</option>{items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <label className="field">Quantidade<input name="quantity" type="number" min="1" max="1000000" required /></label>
        </div>
        {scope.role === "SUPERVISOR" && <small>Quando apenas um dos contratos estiver no seu escopo, a transferência aguardará autorização.</small>}
      </ActionForm>
    </section>
    <h2 className="section-title">Transferências registradas</h2>
    {transfers.length === 0 ? <p className="panel empty">Nenhuma transferência registrada.</p> : <div className="request-list">
      {transfers.map((row) => {
        const pending = !row.executedAt && !row.cancelledAt;
        const approve = pending && canCloseContract(scope) && ids.includes(row.originId) && ids.includes(row.destinationId);
        const cancel = pending && (approve || row.requesterId === viewerId);
        return <article className="panel request-card" key={row.id}>
          <h3>{row.equipment.name} · {row.quantity} un.</h3>
          <p>{stockContractLabel(row.origin)} → {stockContractLabel(row.destination)}</p>
          <p>{row.cancelledAt ? "Cancelada" : row.executedAt ? "Concluída" : "Aguardando autorização"}</p>
          {(approve || cancel) && <details className="record-details"><summary>Ações</summary>
            {approve && <ActionForm action={resolveStockTransfer.bind(null, companyId, row.id, false)} label="Autorizar e transferir" />}
            {cancel && <ActionForm action={resolveStockTransfer.bind(null, companyId, row.id, true)} label="Cancelar transferência" destructive />}
          </details>}
        </article>;
      })}
    </div>}
  </>);
}

export function StockPositionActions({ root, warehouseId, lotId, equipmentId }: { root: string; warehouseId: string; lotId: string; equipmentId?: string }) {
  const target = `&contrato=${encodeURIComponent(warehouseId)}&lote=${encodeURIComponent(lotId)}`;
  return <RowActions id={`stock-${warehouseId}-${lotId}`} label="Ações da posição de estoque">
    <Link className="text-action" href={`${root}?acao=ajustar${target}`}>Editar quantidade</Link>
    <Link className="text-action danger" href={`${root}?acao=zerar${target}`}>Excluir saldo</Link>
    <Link className="text-action" href={`${root}?acao=movimentacoes${target}`}>Consultar movimentações</Link>
    {equipmentId && <Link className="text-action" href={`${root}?acao=transferencias&contrato=${encodeURIComponent(warehouseId)}&item=${encodeURIComponent(equipmentId)}`}>Transferir estoque</Link>}
  </RowActions>;
}
