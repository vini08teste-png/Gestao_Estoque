import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { adjustStock, closeContract, createStockTransfer, reopenContract, resolveStockTransfer, saveContractStockMinimum } from "@/app/equipment-actions";
import { ActionForm } from "@/components/action-form";
import { ContractClosureDialog } from "@/components/contract-closure-dialog";
import { RowActions } from "@/components/row-actions";
import { PageHeading } from "@/components/ui/page-heading";
import { canAdminister, type AccessScope } from "@/lib/auth";
import { canCloseContract, canTransferStock, contractPending, operatingContracts } from "@/lib/contract-operations";
import { db } from "@/lib/db";
import { contractStockWhere, unitsWhere } from "@/lib/directory";
import { caText, formatDay, todayInBrazil } from "@/lib/equipment";
import { canSetContractMinimum } from "@/lib/equipment-access";
import { availableLotWhere, effectiveMinimum, minimumSourceLabels, stockSituation } from "@/lib/stock-availability";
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
      <div className="panel-heading"><h2>{position.lot.equipment.name} · CA {caText(position.lot.equipment.certificate)} · {stockContractLabel(position.warehouse)}</h2><p>Até 50 registros mais recentes</p></div>
      {records.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Movimentações">
        <table><thead><tr><th scope="col">Data e hora</th><th scope="col">Operação</th><th scope="col">Quantidade</th></tr></thead>
          <tbody>{records.map((row) => <tr key={row.id}>
            <td className="table-value"><time dateTime={row.occurredAt.toISOString()}>{date.format(row.occurredAt)}</time></td>
            <td>{row.adjustment ? "Ajuste" : row.returnId ? "Devolução de colaborador" : row.tradeReturnId ? "Devolução na troca" : row.transferId ? "Transferência" : row.deliveryId ? row.delta < 0 ? "Entrega" : "Estorno de entrega" : "Entrada"}</td>
            <td>{row.delta > 0 ? `+${row.delta}` : row.delta}</td>
          </tr>)}</tbody></table>
      </div> : <p className="empty">Nenhuma movimentação registrada para esta posição.</p>}
    </section>);
  }
  if (operation === "minimo") {
    const contract = await db.warehouse.findFirst({ where: { AND: [operatingContracts(scope), { id: warehouseId }] }, include: { unit: true } });
    const item = equipmentId ? await db.equipment.findUnique({ where: { companyId_id: { companyId, id: equipmentId }, active: true } }) : null;
    if (!contract || !item) notFound();
    const [available, unitSetting, contractSetting] = await Promise.all([
      db.stock.aggregate({ where: { companyId, warehouseId: contract.id, lot: { ...availableLotWhere(todayInBrazil()), equipmentId: item.id } }, _sum: { quantity: true } }),
      db.stockMinimum.findUnique({ where: { companyId_unitId_equipmentId: { companyId, unitId: contract.unitId, equipmentId: item.id } } }),
      db.contractStockMinimum.findUnique({ where: { companyId_warehouseId_equipmentId: { companyId, warehouseId: contract.id, equipmentId: item.id } } }),
    ]);
    const balance = available._sum.quantity ?? 0;
    const effective = effectiveMinimum(contractSetting?.quantity, unitSetting?.quantity);
    const situation = stockSituation(balance, effective.minimum);
    return <ContractClosureDialog back={root} title="Estoque mínimo do contrato" contract={`${item.name} · CA ${caText(item.certificate)} · ${stockContractLabel(contract)} · ${contract.unit.name}`}>
      <dl className="return-summary">
        <div><dt>Estoque disponível</dt><dd>{balance} un.</dd></div>
        <div><dt>Mínimo geral do item</dt><dd>{unitSetting ? `${unitSetting.quantity} un. na unidade` : minimumSourceLabels.padrao}</dd></div>
        <div><dt>Mínimo específico do contrato</dt><dd>{contractSetting ? `${contractSetting.quantity} un.` : "Não definido"}</dd></div>
        <div><dt>Limite utilizado</dt><dd><strong>{effective.minimum} un.</strong> · {minimumSourceLabels[effective.source]}</dd></div>
        <div><dt>Situação</dt><dd><span className={`badge${situation === "zerado" ? " deadline-danger" : situation === "baixo" ? " deadline-warning" : " active"}`}>
          {situation === "zerado" ? "Sem estoque" : situation === "baixo" ? "Estoque baixo" : "Normal"}</span></dd></div>
      </dl>
      {canSetContractMinimum(scope) ? <ActionForm
        action={saveContractStockMinimum.bind(null, companyId, contract.id, item.id)} label="Salvar mínimo">
        <label className="check"><input type="checkbox" name="inherit" defaultChecked={!contractSetting} /> Utilizar mínimo geral do item</label>
        <label className="field">Mínimo específico do contrato
          <input type="number" name="quantity" min={0} max={1_000_000} inputMode="numeric" defaultValue={contractSetting?.quantity} />
          <small>Usado quando a opção acima estiver desmarcada. Zero desativa o alerta de saldo baixo, mas mantém o de estoque zerado.</small>
        </label>
      </ActionForm> : <p className="empty">Consulta somente. O mínimo é definido pelo gestor.</p>}
    </ContractClosureDialog>;
  }
  if (operation === "reativar") {
    if (!canAdminister(scope)) notFound();
    const contract = await db.warehouse.findFirst({ where: { companyId, id: warehouseId, active: false }, include: { unit: true } });
    if (!contract) notFound();
    const back = `/${companyId}/contratos`;
    return <ContractClosureDialog back={back} title="Reativar contrato" backLabel="Voltar aos contratos"
      contract={`${stockContractLabel(contract)} · ${contract.unit.name}`}>
      <ActionForm action={reopenContract.bind(null, companyId, contract.id)} label="Reativar contrato">
        <p>Deseja reativar este contrato? As operações poderão ser realizadas novamente. Os vínculos anteriores de colaboradores
          e responsáveis não serão restabelecidos automaticamente.</p>
        {!contract.unit.active && <p className="feedback">A unidade {contract.unit.name} está inativa. As operações dependem também da unidade ativa.</p>}
      </ActionForm>
    </ContractClosureDialog>;
  }
  if (operation === "encerrar") {
    if (!canCloseContract(scope)) notFound();
    const contract = await db.warehouse.findFirst({ where: { companyId, id: warehouseId, active: true, unit: unitsWhere(scope) }, include: { unit: true } });
    if (!contract) notFound();
    const pending = await contractPending(db, companyId, contract.id, contract.unitId);
    const id = encodeURIComponent(contract.id);
    const items = {
      stock: ["Unidades no estoque", "Transfira o saldo para outro contrato ou ajuste a posição em Estoque.", `${root}?contrato=${id}`, "Consultar saldo do contrato"],
      requests: ["Solicitações pendentes", "Atenda, encaminhe para outro contrato do colaborador ou cancele em Solicitações. Pedidos antigos sem contrato contam para todos os contratos da unidade até serem tratados.", `/${companyId}/solicitacoes?status=aberto&contrato=${id}`, "Consultar solicitações do contrato"],
      receipts: ["Entregas a confirmar", "O colaborador confirma em Meus EPIs. Se ele foi desligado, encerre o recebimento administrativamente no Histórico.",
        `/${companyId}/entregas?recebimento=pendente&contrato=${id}`, "Consultar recebimentos do contrato"],
      people: ["Colaboradores ativos vinculados", "Altere o contrato do cadastro ou desative o colaborador em Colaboradores.", `/${companyId}/colaboradores?contrato=${id}&status=ativo`, "Consultar colaboradores do contrato"],
      transfers: ["Transferências pendentes", "Autorize ou cancele a transferência em Transferências de estoque.", `${root}?acao=transferencias`, "Consultar transferências"],
    } as const;
    return <ContractClosureDialog back={root} contract={`${stockContractLabel(contract)} · ${contract.unit.name}`}>
      <dl className="form-stack">{(Object.keys(items) as (keyof typeof items)[]).map((key) => {
        const [label, hint, href, link] = items[key];
        const count = pending[key];
        return <div className="contract-closure-count" key={key}>
          <dt>{label}{count > 0 && <><br /><small>{hint}</small><br /><Link className="text-action" href={href}>{link}</Link></>}</dt>
          <dd><strong>{count}</strong></dd>
        </div>;
      })}</dl>
      <p className="contract-closure-note">Enquanto o contrato estiver encerrado, não será possível registrar devoluções de itens entregues por ele.
        Para registrar uma devolução depois, o administrador poderá reativar o contrato.</p>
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
        <p>CA {caText(stock.lot.equipment.certificate)} · {stockContractLabel(stock.warehouse)} · {stock.lot.expiresAt ? `Validade ${formatDay(stock.lot.expiresAt)}` : "Sem validade informada"}</p>
        {erase ? <p>O saldo desta posição passa de {stock.quantity} para zero. As movimentações ficam registradas.</p> :
          <label className="field">Quantidade correta<input name="quantity" type="number" min="0" max="2147483647" defaultValue={stock.quantity} required /></label>}
        {/* Motivo obrigatório: explica a diferença numa auditoria (perda, contagem, avaria...). */}
        <label className="field">{erase ? "Motivo da exclusão do saldo" : "Motivo do ajuste"}
          <textarea name="note" required minLength={5} maxLength={500} rows={2}
            placeholder={erase ? "Ex.: material descartado por avaria" : "Ex.: contagem física do inventário de dezembro"} /></label>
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
          <p>CA {caText(row.equipment.certificate)} · {stockContractLabel(row.origin)} → {stockContractLabel(row.destination)}</p>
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

export function StockPositionActions({ root, warehouseId, lotId, equipmentId, minimumItemId }: {
  root: string; warehouseId: string; lotId: string; equipmentId?: string; minimumItemId?: string;
}) {
  const target = `&contrato=${encodeURIComponent(warehouseId)}&lote=${encodeURIComponent(lotId)}`;
  return <RowActions id={`stock-${warehouseId}-${lotId}`} label="Ações da posição de estoque">
    <Link className="text-action" href={`${root}?acao=ajustar${target}`}>Editar quantidade</Link>
    <Link className="text-action danger" href={`${root}?acao=zerar${target}`}>Excluir saldo</Link>
    <Link className="text-action" href={`${root}?acao=movimentacoes${target}`}>Consultar movimentações</Link>
    {minimumItemId && <Link className="text-action" href={`${root}?acao=minimo&contrato=${encodeURIComponent(warehouseId)}&item=${encodeURIComponent(minimumItemId)}`}>Estoque mínimo do contrato</Link>}
    {equipmentId && <Link className="text-action" href={`${root}?acao=transferencias&contrato=${encodeURIComponent(warehouseId)}&item=${encodeURIComponent(equipmentId)}`}>Transferir estoque</Link>}
  </RowActions>;
}
