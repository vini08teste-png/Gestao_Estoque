import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import type { FormResult } from "@/lib/forms";
import {
  addStock, assignDeliveryContract, cancelRequestsInBatch, confirmReceipt, confirmReceipts, decideRequest, editDelivery, identifyItem, openRequest, registerDelivery, requestReplacement, retireDelivery, retireOrReplace,
  closeUnconfirmedReceipt, removeExpectedItem, resetStockMinimum, saveEquipment, saveExpectedItem, saveRule, saveStockMinimum, setRequestApproval, saveWarehouse, transferEquipmentRequest, voidDelivery,
} from "@/app/equipment-actions";
import { ActionForm } from "@/components/action-form";
import { DeliveryReturnDialog, returnBackPath } from "@/components/delivery-return";
import { Brand } from "@/components/brand";
import { ReceiptDialog } from "@/components/receipt-dialog";
import { DeliveryFields } from "@/components/delivery-fields";
import { DeliveryProofField } from "@/components/delivery-proof-field";
import { ItemPhotoField } from "@/components/item-photo-field";
import { EquipmentPicker } from "@/components/equipment-picker";
import { ItemCategoryFields } from "@/components/item-category-fields";
import { MoreFilters } from "@/components/more-filters";
import { ItemSizeSelect, SizedQuantityField } from "@/components/sized-quantity-field";
import { loadEmployeeSizes, MySizes } from "@/components/employee-sizes";
import { RequestEquipmentField, type RequestOption } from "@/components/request-equipment-field";
import { RowActions } from "@/components/row-actions";
import { ReplacementDialog } from "@/components/replacement-dialog";
import { Validity } from "@/components/validity";
import { Icon } from "@/components/icon";
import { StockOperation, StockPositionActions } from "@/components/stock-operations";
import { DetailSheet } from "@/components/ui/detail-sheet";
import { PageHeading as Heading } from "@/components/ui/page-heading";
import { canAdminister, type AccessScope } from "@/lib/auth";
import { db } from "@/lib/db";
import { canCloseContract, canTransferStock } from "@/lib/contract-operations";
import { contractScoped, contractStockWhere, employeeContractsWhere, employeesWhere, managedContracts, unitsWhere } from "@/lib/directory";
import { canCloseReceipt, canDecideRequests, canEditEquipment, canSetUnitMinimum, deliveriesAwaitingReceipt, deliveryCorrectionFields, handlesStock, hasPersonalEquipment, operationalDeliveryWhere, ownEmployeeId, personalDeliveryWhere, requestWhere } from "@/lib/equipment-access";
import { administrativelyClosedReceipt, brazilDay, caExpired, caText, formatDay, inputDay, inUseQuantity, itemsInUse, missingText, deliveryMaxPastDays, plusDays, receiptClosureReasons, refusedReceiptLabel, remainingItemQuantity, requestLabels, returnedLabel, refusalReasons, requestMaxQuantity, retirementLabels, todayInBrazil, itemPhotoUrl, usageRetirementReasons } from "@/lib/equipment";
import { employeeIdsMatching, equipmentIdsMatching } from "@/lib/search";
import { employeeSizeFor, employeeSizeSelect, gridSizes, isSizeGrid, sizeGridKeys, sizeGridName, sizeGrids, sizeRank, withSize } from "@/lib/sizes";
import { contractNumberLabel, deliveryHistoryTitle, inventoryTitle, isCompany, itemCatalogTitle, operationRequestTab, personalEquipmentTitle, personalRequestsTitle, stockContractLabel } from "@/lib/organization";
import { activeReceiptTerm, historicalReceiptLabel, receiptConsent, receiptHash, receiptPreview, receiptSignaturePath, receiptTitle, signedReceipt } from "@/lib/receipt-signature";
import { openRequestStatuses, reportFilters, type Query } from "@/lib/reporting";
import { deliveryOriginLot, itemReturnsToStock, personalUseReturn } from "@/lib/delivery-returns";
import { isTreatmentGroup, treatmentGroups, treatmentToken, treatmentWhere, type TreatmentGroup } from "@/lib/request-treatment";
import { availableLotWhere, contractBalanceKey, requestStockAvailability, stockAlerts, stockBalances, stockDemand } from "@/lib/stock-availability";
import { personalEquipmentSummary } from "@/lib/personal-equipment-summary";
import type { Prisma } from "@/generated/prisma/client";
import type { RequestStatus } from "@/generated/prisma/enums";

const compactColumns = new Set(["Tipo", "CA", "Validade do CA", "Quantidade", "Data", "Data da entrega", "Saldo", "Disponível", "Indisponível"]);

export function Records({ columns, rows, cardsOnMobile = false }: { columns: string[]; rows: [string, ...ReactNode[]][]; cardsOnMobile?: boolean }) {
  return <section className="panel">
    {rows.length ? <div className={`table-scroll${cardsOnMobile ? " records-mobile-cards" : ""}`} role="region" aria-label="Resultados" tabIndex={0}>
      <table role={cardsOnMobile ? "table" : undefined}>
        <thead role={cardsOnMobile ? "rowgroup" : undefined}><tr role={cardsOnMobile ? "row" : undefined}>
          {columns.map((column) => <th scope="col" role={cardsOnMobile ? "columnheader" : undefined} key={column}>{column}</th>)}
        </tr></thead>
        <tbody role={cardsOnMobile ? "rowgroup" : undefined}>{rows.map(([id, ...cells]) =>
          <tr key={id} role={cardsOnMobile ? "row" : undefined}>{cells.map((cell, index) =>
            <td key={index} className={compactColumns.has(columns[index]) ? "table-value" : undefined} role={cardsOnMobile ? "cell" : undefined}>
              {cardsOnMobile ? <><span className="records-mobile-label" aria-hidden="true">{columns[index]}</span><div>{cell}</div></> : cell}
            </td>)}</tr>)}</tbody>
      </table>
    </div> : <p className="empty">Nenhum registro encontrado.</p>}
  </section>;
}

function Editor({ title, children }: { title: string; children: ReactNode }) {
  return <section className="panel editor operation-editor">
    <div className="panel-heading"><h2>{title}</h2></div>{children}
  </section>;
}

function Choose({ label, name, values, empty = "Selecione", optional = false, selected = "" }: {
  label: string; name: string; values: { id: string; name: string }[]; empty?: string; optional?: boolean; selected?: string;
}) {
  return <label className="field">{label}
    <select name={name} required={!optional} defaultValue={selected}>
      <option value="">{empty}</option>
      {values.map((value) => <option key={value.id} value={value.id}>{value.name}</option>)}
    </select>
  </label>;
}

const textField = (label: string, name: string, value?: string, maxLength = 120) =>
  <label className="field">{label}<input name={name} defaultValue={value} maxLength={maxLength} required /></label>;
const quantityField = <label className="field">Quantidade<input name="quantity" type="number" min={1} max={1_000_000} required /></label>;
/** Pedido do colaborador: até requestMaxQuantity un. (acima disso, o responsável registra a entrega diretamente). */
const requestQuantityField = <label className="field">Quantidade<input name="quantity" type="number" min={1} max={requestMaxQuantity} required inputMode="numeric" />
  <small>Até {requestMaxQuantity} unidades por pedido.</small></label>;
const dateTimeInBrazil = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const deliveryFeedback: Record<string, string> = {
  "1": "Entrega registrada e saldo atualizado.",
  ficha: "Entrega anterior registrada.",
  editada: "Entrega atualizada.",
  apagada: "Entrega removida do histórico.",
  devolvida: "Devolução registrada.",
};
const historyOrders = {
  "registro-recente": "Registro mais recente",
  "registro-antigo": "Registro mais antigo",
  "entrega-recente": "Entrega mais recente",
  "entrega-antiga": "Entrega mais antiga",
} as const;
const historyReceipts = { anterior: "Entrega anterior", pendente: "Aguardando confirmação", confirmado: "Confirmado", "nao-confirmado": "Recebimento não confirmado" } as const;
const historyOrderBy = {
  "registro-recente": [{ createdAt: "desc" }, { id: "desc" }],
  "registro-antigo": [{ createdAt: "asc" }, { id: "asc" }],
  "entrega-recente": [{ deliveredAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
  "entrega-antiga": [{ deliveredAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
} satisfies Record<keyof typeof historyOrders, Prisma.DeliveryOrderByWithRelationInput[]>;

async function deliveryHistoryFilters(query: Query, enabled: boolean, companyId: string) {
  const search = enabled && typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const receipt = enabled && typeof query.recebimento === "string" && Object.hasOwn(historyReceipts, query.recebimento)
    ? query.recebimento as keyof typeof historyReceipts : "";
  const order = enabled && typeof query.ordem === "string" && Object.hasOwn(historyOrders, query.ordem)
    ? query.ordem as keyof typeof historyOrders : enabled ? "registro-recente" : "entrega-recente";
  const { begin, end, error } = reportFilters(enabled ? { inicio: query.inicio, fim: query.fim } : {}, []);
  const contains = { contains: search, mode: "insensitive" } as const;
  const where: Prisma.DeliveryWhereInput[] = [];
  const contract = enabled && typeof query.contrato === "string" ? query.contrato.slice(0, 120) : "";
  if (contract) where.push({ OR: [{ warehouseId: contract }, { historicalContractId: contract }] });
  if (search) {
    // Nome do item e do colaborador sem depender de acento: "jose" acha "JOSÉ", "oculos" acha "ÓCULOS".
    const [employeeIds, equipmentIds] = await Promise.all([employeeIdsMatching(companyId, search), equipmentIdsMatching(companyId, search)]);
    where.push({ OR: [
    { equipmentId: { in: equipmentIds } }, { employeeId: { in: employeeIds } }, { employee: { registration: contains } },
    { contractNumber: contains }, { stock: { warehouse: { contractNumber: contains } } }, { historicalContract: { contractNumber: contains } },
  ] });
  }
  if (receipt === "anterior") where.push({ warehouseId: null });
  if (receipt === "pendente") where.push(deliveriesAwaitingReceipt);
  if (receipt === "confirmado") where.push({ receipt: { isNot: null } });
  // "Não confirmar" do colaborador: retirada registrada antes de qualquer confirmação.
  if (receipt === "nao-confirmado") where.push({ receipt: null, warehouseId: { not: null }, retirements: { some: {} } });
  if (!error && (begin || end)) where.push({ deliveredAt: { gte: begin, lte: end } });
  // Entregas que o próprio destinatário registrou (R.O. para si). A comparação final com o colaborador é feita após a consulta.
  const selfRegistered = enabled && query.registro === "proprio";
  if (selfRegistered) where.push({ actor: { scopes: { some: { employeeId: { not: null } } } } });
  return { search, receipt, contract, order, begin, end, error, where, selfRegistered, orderBy: historyOrderBy[order] };
}

export async function Catalog({ scope, edit, saved = false }: { scope: AccessScope; edit: string; saved?: boolean }) {
  if (!handlesStock(scope)) notFound();
  const { companyId } = scope;
  const root = `/${companyId}/epis`;
  const canEdit = canEditEquipment(scope);
  const editing = Boolean(edit && edit !== "novo");
  if (editing && !canEdit) notFound();
  const photo = { select: { sha256: true } } as const;
  const item = editing ? await db.equipment.findUnique({
    where: { companyId_id: { companyId, id: edit } }, include: { photo },
  }) : null;
  if (editing && !item) notFound();
  const items = edit ? [] : await db.equipment.findMany({ where: { companyId }, orderBy: { name: "asc" }, include: { photo } });
  // CAs já usados por outros itens, para avisar repetição no cadastro.
  const takenCertificates = edit ? (await db.equipment.findMany({ where: { companyId, certificate: { not: null } },
    select: { id: true, name: true, certificate: true } })).map(({ id, name, certificate }) => ({ id, name, certificate: certificate! })) : [];
  const photoUrl = (row: { id: string; photo: { sha256: string } | null }) => itemPhotoUrl(companyId, row);
  return <>
    <Heading title={itemCatalogTitle} description="EPIs e uniformes" action={edit ? <Link className="button" href={root}>Voltar à lista de itens</Link> :
      <Link className="button primary" href={`${root}?edit=novo`}>Novo item</Link>} />
    {!edit && saved && <p className="feedback success operation-feedback" role="status">Item salvo.</p>}
    {edit ? <Editor title={item ? "Editar item" : "Novo item"}>
      <ActionForm key={edit} action={saveEquipment.bind(null, companyId, item?.id ?? null)} continueLabel="Salvar e continuar" reset={!item}>
        <div className="form-grid">
          <ItemCategoryFields companyId={companyId} initial={item?.category ?? "EPI"} name={item?.name} makerModel={item?.makerModel} measureUnit={item?.measureUnit} sizeGrid={item?.sizeGrid}
            certificate={item?.certificate ?? undefined} reusable={item?.reusable} itemId={item?.id} takenCertificates={takenCertificates}
            expires={item?.caExpiresAt ? inputDay(item.caExpiresAt) : undefined} />
        </div>
        <ItemPhotoField current={item ? photoUrl(item) : undefined} itemName={item?.name} />
        <label className="field">Observações<textarea name="notes" rows={2} maxLength={500} defaultValue={item?.notes} /></label>
        <label className="check"><input type="checkbox" name="active" defaultChecked={item?.active ?? true} /> Item ativo</label>
      </ActionForm>
    </Editor> : <Records cardsOnMobile columns={["Foto", "Item", "Tipo", "Fabricante e modelo", "CA", "Validade do CA", "Situação", ...(canEdit ? ["Ação"] : [])]}
      rows={items.map((row) => [row.id, photoUrl(row) ? <img className="item-thumb" src={photoUrl(row)} alt={`Foto de ${row.name}`} loading="lazy" /> : "—",
        <><span className="long-text">{row.name}</span>{row.sizeGrid && <small className="stock-item-meta">Tamanhos: {isSizeGrid(row.sizeGrid) && sizeGridName(row.sizeGrid)}</small>}</>,
        row.category === "UNIFORM" ? "Uniforme" : "EPI", <span className="long-text">{row.makerModel}</span>, row.certificate ?? "—",
        row.caExpiresAt ? formatDay(row.caExpiresAt) : "—", row.active ? "Ativo" : "Inativo",
        ...(canEdit ? [<Link className="text-action" href={`${root}?edit=${row.id}`}>Editar</Link>] : [])])} />}
  </>;
}

export async function Inventory({ scope, operation, warehouseId = "", lotId = "", registered = false, feedback = "", viewerId, query = {}, contractsOnly = false }: {
  scope: AccessScope; operation: string; warehouseId?: string; lotId?: string; registered?: boolean; feedback?: string; viewerId: string; query?: Query; contractsOnly?: boolean;
}) {
  const { companyId } = scope;
  const admin = canAdminister(scope);
  if (!handlesStock(scope)) notFound();
  if (["transferencias", "ajustar", "zerar", "encerrar", "movimentacoes", "reativar", "minimo"].includes(operation)) {
    return <StockOperation scope={scope} operation={operation} warehouseId={warehouseId} lotId={lotId} viewerId={viewerId}
      equipmentId={typeof query.item === "string" ? query.item : undefined} size={typeof query.tamanho === "string" ? query.tamanho.slice(0, 8) : ""} />;
  }
  if (operation === "minimos") return <StockMinimums scope={scope} />;
  const editingContract = operation === "contrato" || operation === "almoxarifado";
  if (editingContract && !warehouseId && contractScoped(scope)) notFound();
  if (operation && operation !== "entrada" && !editingContract) notFound();
  const root = `/${companyId}/estoque`;
  const [stocks, warehouses, items, units, alerts, demand] = await Promise.all([
    !operation ? db.stock.findMany({
      where: { companyId, warehouse: { ...contractStockWhere(scope), active: true, unit: { ...unitsWhere(scope), active: true } } },
      include: { warehouse: { include: { unit: true } }, lot: { include: { equipment: true } } },
      orderBy: [{ warehouse: { name: "asc" } }, { lot: { equipment: { name: "asc" } } }],
    }) : [],
    !editingContract || warehouseId ? db.warehouse.findMany({
      where: { companyId, ...contractStockWhere(scope), ...(operation && { active: true }),
        unit: { ...unitsWhere(scope), ...(operation && { active: true }) } }, include: { unit: true }, orderBy: { name: "asc" },
    }) : [],
    operation === "entrada" ? db.equipment.findMany({ where: { companyId, active: true }, select: { id: true, name: true, certificate: true, caExpiresAt: true, sizeGrid: true }, orderBy: { name: "asc" } }) : [],
    editingContract && !warehouseId ? db.unit.findMany({ where: { ...unitsWhere(scope), active: true }, orderBy: { name: "asc" } }) : [],
    !operation && !contractsOnly ? stockAlerts(scope) : [],
    !operation && !contractsOnly ? stockDemand(scope) : [],
  ]);
  // Pedidos aguardando entrega sem saldo, por contrato, item e tamanho (ex.: pediram GG e só há PP).
  const unmet = new Map(demand.filter((row) => row.missing > 0).map((row) => [row.id, row]));
  const contract = editingContract && warehouseId ? warehouses.find(({ id }) => id === warehouseId) : undefined;
  if (editingContract && warehouseId && (!contract || (contract.contractNumber && !admin))) notFound();
  const today = todayInBrazil();
  const totals = new Map<string, { warehouse: typeof warehouses[number]; item: (typeof stocks)[number]["lot"]["equipment"]; available: number; unavailable: number; positions: (typeof stocks)[number][] }>();
  for (const position of stocks) {
    const { warehouse, lot, quantity } = position;
    const key = JSON.stringify([warehouse.id, lot.equipmentId]);
    const row = totals.get(key) ?? { warehouse, item: lot.equipment, available: 0, unavailable: 0, positions: [] };
    row.positions.push(position);
    if (lot.equipment.active && !lot.blocked && (!lot.expiresAt || lot.expiresAt >= today)) row.available += quantity;
    else row.unavailable += quantity;
    totals.set(key, row);
  }
  const warehousesWithItems = new Set(stocks.map(({ warehouseId }) => warehouseId));
  const filter = (name: string) => {
    const value = query[name];
    return typeof value === "string" ? value.trim().slice(0, 100) : "";
  };
  const [needle, unit, contractFilter, type, status, availability] = ["q", "unidade", "contrato", "tipo", "situacao", "saldo"].map(filter);
  const critical = new Map(alerts);
  const lowCount = alerts.filter(([, row]) => row.quantity > 0).length;
  // Alertas por tamanho de cada linha (contrato + item): ter 3 PP não atende quem veste GG.
  const sizeAlerts = new Map<string, (typeof alerts)[number][1][]>();
  for (const [, alert] of alerts) {
    if (!alert.size || !alert.warehouseId) continue;
    const key = JSON.stringify([alert.warehouseId, alert.equipmentId]);
    sizeAlerts.set(key, [...sizeAlerts.get(key) ?? [], alert]);
  }
  const usable = (lot: (typeof stocks)[number]["lot"]) => lot.equipment.active && !lot.blocked && (!lot.expiresAt || lot.expiresAt >= today);
  /** Grade de saldo por tamanho: grades curtas (letras, luva) mostram todos; numeração longa mostra os tamanhos com posição ou alerta. */
  const sizeStock = (warehouseId: string, item: (typeof stocks)[number]["lot"]["equipment"], positions: (typeof stocks)[number][]) => {
    const balance = new Map<string, number>();
    for (const { lot, quantity } of positions) if (usable(lot) || !balance.has(lot.size)) balance.set(lot.size, (balance.get(lot.size) ?? 0) + (usable(lot) ? quantity : 0));
    const flagged = new Map((sizeAlerts.get(JSON.stringify([warehouseId, item.id])) ?? []).map((alert) => [alert.size, alert]));
    const grid = gridSizes(item.sizeGrid);
    const requested = (size: string) => unmet.get(contractBalanceKey(warehouseId, item.id, size));
    const sizes = [...new Set([...(grid.length <= 7 ? grid : grid.filter((size) => balance.has(size) || flagged.has(size) || requested(size))), ...balance.keys()])]
      .filter((size) => size || (balance.get("") ?? 0) > 0)
      // Saldo antigo, de antes da grade, vai por último: o que importa é o saldo de cada tamanho.
      .sort((a, b) => (a ? sizeRank(item.sizeGrid, a) : 1000) - (b ? sizeRank(item.sizeGrid, b) : 1000));
    return <ul className="size-stock" aria-label="Saldo por tamanho">{sizes.map((size) => {
      const quantity = balance.get(size) ?? 0;
      const alert = flagged.get(size);
      const pending = size ? requested(size) : undefined;
      const tone = pending || (alert && quantity === 0) ? "zero" : alert ? "low" : !size ? "legacy" : quantity === 0 ? "empty" : "";
      const title = pending ? `Pedido sem saldo: ${pending.requested} un. pedidas, ${quantity} em estoque` : alert ? quantity === 0 ? "Sem estoque deste tamanho" :
        `Abaixo do mínimo (${alert.minimum})` : !size ? "Sem tamanho (entrada anterior à grade)" : undefined;
      return <li key={size} className={tone} title={title}>
        <span>{size || "Sem tam."}</span><strong>{quantity}</strong>{pending && <small>pedido</small>}</li>;
    })}</ul>;
  };
  const rows = [...totals].filter(([, row]) => {
    const search = `${row.item.name} ${row.item.certificate ?? ""}`.toLocaleLowerCase("pt-BR");
    // Igual ao contador "Estoque baixo": vale o alerta do item inteiro ou de qualquer tamanho com saldo abaixo do mínimo.
    const lowSizes = (sizeAlerts.get(JSON.stringify([row.warehouse.id, row.item.id])) ?? []).filter((alert) => alert.quantity > 0);
    const low = critical.get(contractBalanceKey(row.warehouse.id, row.item.id))?.quantity || (lowSizes.length ? lowSizes[0].quantity : undefined);
    return search.includes(needle.toLocaleLowerCase("pt-BR")) && (!unit || row.warehouse.unitId === unit) &&
      (!contractFilter || row.warehouse.id === contractFilter) && (!type || row.item.category === type) &&
      (!status || row.item.active === (status === "ativo")) &&
      (!availability || (availability === "disponivel" && row.available > 0) || (availability === "zerado" && row.available === 0) ||
        (availability === "indisponivel" && row.unavailable > 0) || (availability === "baixo" && low !== undefined && low > 0) ||
        (availability === "tamanho" && ((sizeAlerts.get(JSON.stringify([row.warehouse.id, row.item.id])) ?? []).some((alert) => alert.quantity === 0) ||
          gridSizes(row.item.sizeGrid).some((size) => unmet.has(contractBalanceKey(row.warehouse.id, row.item.id, size))))));
  });
  const unitOptions = [...new Map(warehouses.map(({ unit }) => [unit.id, unit.name]))].map(([id, name]) => ({ id, name }));
  // Validade no saldo: a do CA (do item) e a do produto (do lote). Com lotes de datas diferentes, vale a mais próxima entre os que têm saldo.
  const deadline = plusDays(today, scope.company.alertDays.at(-1) ?? 30);
  const stockValidity = (caExpiresAt: Date | null, positions: (typeof stocks)[number][]) => {
    const dates = [...new Set(positions.flatMap(({ quantity, lot }) => quantity > 0 && lot.expiresAt ? [lot.expiresAt.getTime()] : []))].sort((a, b) => a - b);
    if (!caExpiresAt && !dates.length) return "—";
    return <div className="stock-validity">
      {caExpiresAt && <Validity label="CA" value={caExpiresAt} today={today} deadline={deadline} />}
      {dates.length > 0 && <Validity label="Produto" value={new Date(dates[0])} today={today} deadline={deadline} />}
      {dates.length > 1 && <small className="stock-validity-more">Mais {dates.length - 1} {dates.length === 2 ? "data" : "datas"} nas posições</small>}
    </div>;
  };
  const statusHref = (value: string) => `${root}?saldo=${value}#saldo`;
  const people = contractsOnly ? await db.employee.findMany({
    where: { AND: [employeesWhere(scope), { active: true, OR: [
      { contractId: { in: warehouses.map(({ id }) => id) } }, { contractLinks: { some: { warehouseId: { in: warehouses.map(({ id }) => id) } } } },
    ] }] },
    select: { id: true, name: true, contractId: true, scope: { select: { active: true, role: true } },
      contractLinks: { select: { warehouseId: true, manages: true } } }, orderBy: { name: "asc" },
  }) : [];
  const membersByContract = new Map<string, { count: number; responsible: string[] }>();
  for (const person of people) {
    const links = new Map(person.contractLinks.map(({ warehouseId, manages }) => [warehouseId, manages]));
    if (person.contractId && !links.has(person.contractId)) links.set(person.contractId, false);
    for (const [id, manages] of links) {
      const entry = membersByContract.get(id) ?? { count: 0, responsible: [] };
      entry.count++;
      if (manages && person.scope?.active && person.scope.role === "SUPERVISOR") entry.responsible.push(person.name);
      membersByContract.set(id, entry);
    }
  }
  return <>
    <Heading title={contractsOnly ? "Contratos" : operation === "entrada" ? "Registrar entrada" : editingContract ? contract ? "Informar número do contrato" : "Novo contrato" : inventoryTitle}
      action={operation ? <Link className="button" href={root}>Voltar ao estoque</Link> : <div className="operation-actions">
        {contractsOnly ? <><Link className="button" href={root}>Consultar estoque</Link>
          {!contractScoped(scope) && <Link className="button primary" href={`${root}?acao=contrato`}>Novo contrato</Link>}</> : <>
          {canSetUnitMinimum(scope) && <Link className="button" href={`${root}?acao=minimos`}>Estoque mínimo</Link>}
          {canTransferStock(scope) && <Link className="button" href={`${root}?acao=transferencias`}>Transferências</Link>}
          <Link className="button" href={`/${companyId}/relatorios?tipo=compras`}>O que comprar</Link>
          <Link className="button" href={`/${companyId}/contratos`}>Consultar contratos</Link>
          <Link className="button primary" href={`${root}?acao=entrada`}>Registrar entrada</Link>
        </>}
      </div>} />
    {!operation && registered && <p className="feedback success operation-feedback" role="status">Entrada registrada.</p>}
    {!operation && feedback && <p className="feedback success operation-feedback" role="status">{feedback}</p>}
    {editingContract ? <Editor title="Dados do contrato"><ActionForm action={saveWarehouse.bind(null, companyId, contract?.id ?? "")}
      continueLabel={contract ? undefined : "Salvar e continuar"} reset={!contract}>
      {contract && <p>{contract.unit.name} · {stockContractLabel(contract)}</p>}
      {textField(contractNumberLabel, "contractNumber", contract?.contractNumber ?? undefined)}
      {!contract && <Choose label="Unidade" name="unit" values={units} />}
    </ActionForm></Editor> : operation === "entrada" ? <Editor title="Item recebido">
      {warehouses.length ? <ActionForm action={addStock.bind(null, companyId, randomUUID())} continueLabel="Salvar e continuar" reset>
        <Choose label={contractNumberLabel} name="warehouse"
          selected={warehouses.some(({ id }) => id === warehouseId) ? warehouseId : warehouses.length === 1 ? warehouses[0].id : ""}
          values={warehouses.map((row) => ({ id: row.id, name: `${stockContractLabel(row)} · ${row.unit.name}` }))} />
        {/* NR-6: não se compra lote novo com CA vencido; esses itens aparecem, mas não podem ser escolhidos. */}
        <EquipmentPicker companyId={companyId} selected={typeof query.item === "string" ? query.item : undefined}
          items={items.map(({ id, name, certificate, caExpiresAt }) => ({ id, name, certificate,
            blocked: caExpiresAt && caExpired({ caExpiresAt }) ? `CA vencido em ${formatDay(caExpiresAt)}` : undefined }))} />
        <div className="form-grid">
          <SizedQuantityField grids={Object.fromEntries(items.flatMap(({ id, sizeGrid }) => sizeGrid ? [[id, sizeGrid]] : []))} />
          <label className="field">Validade do produto (opcional)<input type="date" name="expiresAt" min={inputDay(todayInBrazil())} /></label>
        </div>
      </ActionForm> : <p className="empty">{scope.role === "SUPERVISOR" ? "Nenhum estoque ativo está disponível para o seu contrato." :
        <>Para registrar uma entrada, <Link href={`${root}?acao=contrato`} className="text-action">cadastre um contrato</Link>.</>}</p>}
    </Editor> : <>
      {!contractsOnly && <section aria-labelledby="saldo">
      <div className="stats">
        <div className="stat"><span>Itens no estoque</span><strong className="metric-value">{new Set([...totals.values()].map(({ item }) => item.id)).size}</strong></div>
        <Link className="stat" href={statusHref("baixo")}>Estoque baixo por contrato<strong className="metric-value">{lowCount}</strong></Link>
        <Link className="stat" href={`${root}?saldo=zerado#saldo`}>Posições sem saldo disponível<strong className="metric-value">{[...totals.values()].filter(({ available }) => available === 0).length}</strong></Link>
        <Link className="stat" href={statusHref("indisponivel")}>Posições com saldo indisponível<strong className="metric-value">{[...totals.values()].filter(({ unavailable }) => unavailable > 0).length}</strong></Link>
      </div>
      <h2 className="section-title" id="saldo">Saldo por item</h2>
      <form className="filter-bar" action={root} aria-label="Filtros de estoque">
        <label className="field">Item ou CA<input name="q" type="search" maxLength={100} defaultValue={needle} /></label>
        <Choose label="Unidade" name="unidade" optional empty="Todas" selected={unit} values={unitOptions} />
        <Choose label="Contrato" name="contrato" optional empty="Todos" selected={contractFilter} values={warehouses.map((row) => ({ id: row.id, name: stockContractLabel(row) }))} />
        <Choose label="Tipo" name="tipo" optional empty="Todos" selected={type} values={[{ id: "EPI", name: "EPI" }, { id: "UNIFORM", name: "Uniforme" }]} />
        <Choose label="Situação" name="situacao" optional empty="Todas" selected={status} values={[{ id: "ativo", name: "Ativo" }, { id: "inativo", name: "Inativo" }]} />
        <Choose label="Disponibilidade" name="saldo" optional empty="Todas" selected={availability} values={[
          { id: "disponivel", name: "Com saldo disponível" }, { id: "baixo", name: "Estoque baixo no contrato" },
          { id: "zerado", name: "Sem saldo disponível" }, { id: "tamanho", name: "Com tamanho zerado" }, { id: "indisponivel", name: "Com saldo indisponível" },
        ]} />
        <div className="filter-actions">
          {[needle, unit, contractFilter, type, status, availability].some(Boolean) && <Link className="text-action" href={root}>Limpar filtros</Link>}
          <button className="button" type="submit">Filtrar</button>
        </div>
      </form>
      {rows.some(([, row]) => row.item.sizeGrid) && <p className="size-legend" aria-label="Legenda dos tamanhos">
        <span><i className="zero" /> Pedido sem saldo ou tamanho zerado</span>
        <span><i className="low" /> Abaixo do mínimo</span>
        <span><i className="legacy" /> Sem tam.: saldo lançado antes da grade</span>
      </p>}
      <Records cardsOnMobile columns={["Item", "CA", "Validade", contractNumberLabel, "Unidade", "Disponível", "Indisponível", "Ações"]}
        rows={rows.map(([key, { warehouse, item, available, unavailable, positions }]) =>
          [key, <>{item.name}<small className="stock-item-meta">{item.category === "EPI" ? "EPI" : "Uniforme"}{!item.active && " · Inativo"}</small></>, caText(item.certificate),
            stockValidity(item.caExpiresAt, positions), stockContractLabel(warehouse), warehouse.unit.name,
            <>{item.sizeGrid ? <>{available ? <strong>Total {available} un.</strong> : <span className="badge deadline-danger">0 · Sem saldo</span>}{sizeStock(warehouse.id, item, positions)}
              {(() => {
                const pending = gridSizes(item.sizeGrid).filter((size) => unmet.has(contractBalanceKey(warehouse.id, item.id, size)));
                const missing = (sizeAlerts.get(JSON.stringify([warehouse.id, item.id])) ?? []).filter((alert) => alert.quantity === 0 && !pending.includes(alert.size)).map((alert) => alert.size);
                return <>{pending.length > 0 && <span className="badge deadline-danger">Pedido sem saldo: {pending.join(", ")}</span>}
                  {missing.length > 0 && available > 0 && <span className="badge deadline-danger">Sem {missing.join(", ")}</span>}</>;
              })()}</> :
              available || <span className="badge deadline-danger">0 · Sem saldo</span>}
              {/* Saldo de item com CA vencido existe, mas não pode ser entregue nem pedido. */}
              {available > 0 && caExpired(item) && <><br /><span className="badge deadline-danger">CA vencido · só entregue o comprado antes do vencimento</span></>}
              {available > 0 && critical.has(contractBalanceKey(warehouse.id, item.id)) && <><br />
                <span className="badge deadline-warning">Estoque baixo · mín. {critical.get(contractBalanceKey(warehouse.id, item.id))!.minimum}</span></>}</>, unavailable,
            <div className="operation-actions row-operational-actions">
            {item.active && <Link className="text-action" aria-label={`Registrar entrada de ${item.name}`}
              href={`${root}?acao=entrada&contrato=${encodeURIComponent(warehouse.id)}&item=${encodeURIComponent(item.id)}`}>Registrar entrada</Link>}
            {positions.length === 1 ? <StockPositionActions root={root} warehouseId={warehouse.id} lotId={positions[0].lotId} equipmentId={canTransferStock(scope) ? item.id : undefined}
              minimumItemId={item.id} /> :
              <DetailSheet label="Posições de estoque" caption={`${item.name} · ${stockContractLabel(warehouse)}`}>
                <div className="operation-actions">
                  <Link className="button" href={`${root}?acao=minimo&contrato=${encodeURIComponent(warehouse.id)}&item=${encodeURIComponent(item.id)}`}>Estoque mínimo do contrato</Link>
                  {canTransferStock(scope) && <Link className="button" href={`${root}?acao=transferencias&contrato=${encodeURIComponent(warehouse.id)}&item=${encodeURIComponent(item.id)}`}>Transferir estoque</Link>}
                </div>
                <ul className="stock-positions">{[...positions].sort((a, b) => sizeRank(item.sizeGrid, a.lot.size) - sizeRank(item.sizeGrid, b.lot.size)).map(({ lot, quantity }) => <li key={lot.id}>
                  <span>{lot.size && <><span className="size-tag">Tam. {lot.size}</span> · </>}{lot.expiresAt ? formatDay(lot.expiresAt) : "Sem validade"} · {quantity} un.{lot.blocked ? " · Bloqueada" : ""}</span>
                  <StockPositionActions root={root} warehouseId={warehouse.id} lotId={lot.id} />
                </li>)}</ul>
              </DetailSheet>}
            </div>])} />
      </section>}
      <h2 className="section-title" id="contratos" tabIndex={-1}>{contractsOnly ? "Contratos cadastrados" : "Contratos"}</h2>
      <Records cardsOnMobile columns={[contractNumberLabel, "Unidade", "Situação", ...(contractsOnly ? ["Responsáveis operacionais", "Colaboradores ativos"] : []), "Ação"]}
        rows={warehouses.map((row) => [row.id, stockContractLabel(row), row.unit.name, contractsOnly ?
          <span className={`badge${row.active ? " active" : ""}`}>{row.active ? "Ativo" : "Encerrado"}</span> : !row.active ? "Encerrado" :
          warehousesWithItems.has(row.id) ? "Com itens cadastrados" : "Aguardando primeira entrada",
          ...(contractsOnly ? [membersByContract.get(row.id)?.responsible.join(", ") || "—", membersByContract.get(row.id)?.count ?? 0] : []),
          row.active && row.unit.active ? <div className="operation-actions row-operational-actions">
            <Link className="text-action" href={`${root}?acao=entrada&contrato=${encodeURIComponent(row.id)}`}>Registrar entrada</Link>
            {(!row.contractNumber || admin || canCloseContract(scope)) &&
              <RowActions id={`contract-${row.id}`} label={`Ações de ${stockContractLabel(row)}`}>
                {(!row.contractNumber || admin) && <Link className="text-action" href={`${root}?acao=contrato&contrato=${encodeURIComponent(row.id)}`}>
                  {row.contractNumber ? "Editar número" : "Informar número"}
                </Link>}
                {canCloseContract(scope) && <Link className="text-action danger" href={`${root}?acao=encerrar&contrato=${encodeURIComponent(row.id)}`}>Encerrar contrato</Link>}
              </RowActions>}
          </div> : admin && !row.active ? <Link className="text-action" aria-label={`Reativar contrato ${stockContractLabel(row)}`}
            href={`${root}?acao=reativar&contrato=${encodeURIComponent(row.id)}`}>Reativar contrato</Link> : "—"]) } />
    </>}
  </>;
}

async function StockMinimums({ scope }: { scope: AccessScope }) {
  if (!canSetUnitMinimum(scope)) notFound();
  const { companyId } = scope;
  const [units, items, settings] = await Promise.all([
    db.unit.findMany({ where: { ...unitsWhere(scope), active: true }, orderBy: { name: "asc" } }),
    db.equipment.findMany({ where: { companyId, active: true }, orderBy: { name: "asc" } }),
    db.stockMinimum.findMany({ where: { companyId, unit: unitsWhere(scope) }, include: { unit: true, equipment: true },
      orderBy: [{ unit: { name: "asc" } }, { equipment: { name: "asc" } }, { size: "asc" }] }),
  ]);
  return <>
    <Heading title="Estoque mínimo" description={`O alerta de estoque baixo aparece quando o saldo fica abaixo do mínimo; saldo zero sempre gera alerta. Sem configuração, vale o padrão de ${scope.company.defaultStockMinimum} unidades. Zero desativa só o alerta de estoque baixo.`}
      action={<Link className="button" href={`/${companyId}/estoque`}>Voltar ao estoque</Link>} />
    <Editor title="Definir mínimo">
      <ActionForm action={saveStockMinimum.bind(null, companyId)}>
        <div className="form-grid">
          <Choose label="Unidade" name="unit" values={units} />
          <Choose label="Item" name="equipment" values={items.map(({ id, name, sizeGrid }) => ({ id, name: sizeGrid ? `${name} · com tamanhos` : name }))} />
          <ItemSizeSelect grids={Object.fromEntries(items.flatMap(({ id, sizeGrid }) => sizeGrid ? [[id, sizeGrid]] : []))} hint="Item com tamanhos: o mínimo é de cada tamanho." />
          <label className="field">Quantidade mínima
            <input name="quantity" type="number" min={0} max={1_000_000} defaultValue={scope.company.defaultStockMinimum} required />
            <small>Use 0 para alertar apenas quando o saldo zerar.</small>
          </label>
        </div>
      </ActionForm>
    </Editor>
    <h2 className="section-title" id="minimos-cadastrados">Mínimos por item e unidade</h2>
    <Records cardsOnMobile columns={["Item", "Tamanho", "CA", "Unidade", "Quantidade mínima", "Ação"]}
      rows={settings.map((row) => [JSON.stringify([row.unitId, row.equipmentId, row.size]), row.equipment.name, row.size || "—", caText(row.equipment.certificate), row.unit.name, row.quantity,
        <ActionForm action={resetStockMinimum.bind(null, companyId, row.unitId, row.equipmentId, row.size)} label="Usar padrão" />])} />
  </>;
}

export async function ExpectedItems({ scope }: { scope: AccessScope }) {
  if (!canAdminister(scope)) notFound();
  const { companyId } = scope;
  const [rules, units, equipment, functions] = await Promise.all([
    db.expectedItem.findMany({ where: { companyId }, include: { unit: true, equipment: true },
      orderBy: [{ unit: { name: "asc" } }, { jobTitle: "asc" }, { equipment: { name: "asc" } }] }),
    db.unit.findMany({ where: { companyId, active: true }, orderBy: { name: "asc" } }),
    db.equipment.findMany({ where: { companyId, active: true }, orderBy: { name: "asc" } }),
    db.employee.findMany({ where: { companyId, active: true }, distinct: ["jobTitle"], select: { jobTitle: true }, orderBy: { jobTitle: "asc" } }),
  ]);
  return <>
    <Heading title="Itens esperados" description="Defina o que cada unidade ou função deve receber. A lista aparece no acompanhamento da equipe." />
    <Editor title="Definir item esperado">
      <ActionForm action={saveExpectedItem.bind(null, companyId)} reset>
        <p>Selecione uma unidade, informe uma função ou combine os dois campos para limitar a lista.</p>
        <div className="form-grid">
          <Choose label="Unidade" name="unit" values={units} optional empty="Todas as unidades" />
          <label className="field">Função<input name="jobTitle" list="funcoes-equipe" maxLength={120} placeholder="Todas as funções" />
            <datalist id="funcoes-equipe">{functions.map(({ jobTitle }) => <option value={jobTitle} key={jobTitle} />)}</datalist>
          </label>
          <Choose label="Item" name="equipment" values={equipment} />
          <label className="field">Quantidade<input name="quantity" type="number" min={1} max={1_000_000} defaultValue={1} required /></label>
        </div>
      </ActionForm>
    </Editor>
    <h2 className="section-title" id="itens-configurados">Itens configurados</h2>
    <Records cardsOnMobile columns={["Item", "CA", "Unidade", "Função", "Quantidade", "Ação"]}
      rows={rules.map((row) => [row.id, row.equipment.name, caText(row.equipment.certificate), row.unit?.name ?? "Todas", row.jobTitle || "Todas", row.quantity,
        <ActionForm action={removeExpectedItem.bind(null, companyId, row.id)} label="Remover da lista" />])} />
  </>;
}

export async function Rules({ scope }: { scope: AccessScope }) {
  if (!canAdminister(scope)) notFound();
  const { companyId } = scope;
  const [rules, units, equipment] = await Promise.all([
    db.approvalRule.findMany({ where: { companyId }, include: { equipment: true, unit: true }, orderBy: { unit: { name: "asc" } } }),
    db.unit.findMany({ where: { companyId, active: true }, orderBy: { name: "asc" } }),
    db.equipment.findMany({ where: { companyId, active: true }, orderBy: { name: "asc" } }),
  ]);
  return <>
    <Heading title="Regras de aprovação" description={scope.company.requestApprovalEnabled ?
      "A regra de um item tem prioridade sobre a regra geral da unidade." :
      "Aprovação desativada. Os pedidos seguem para atendimento. Você pode guardar regras para uso futuro."} />
    <Editor title="Aprovação de pedidos">
      <ActionForm action={setRequestApproval.bind(null, companyId)} label="Salvar">
        <label className="check"><input type="checkbox" name="enabled" defaultChecked={scope.company.requestApprovalEnabled} />
          Exigir aprovação do R.O. antes do atendimento, conforme as regras</label>
        <small>Vale para os pedidos abertos a partir de agora. Desativada, todo pedido segue direto para atendimento.</small>
      </ActionForm>
    </Editor>
    <Editor title="Definir regra">
      <ActionForm action={saveRule.bind(null, companyId)} reset>
        <Choose label="Unidade" name="unit" values={units} />
        <Choose label="Item" name="equipment" values={equipment} optional empty="Regra geral da unidade" />
        <label className="field">Aprovação<select name="required" defaultValue="yes"><option value="yes">Exigir</option><option value="no">Dispensar</option></select></label>
      </ActionForm>
    </Editor>
    <h2 className="section-title" id="regras-cadastradas">Regras cadastradas</h2>
    <Records columns={["Unidade", "Item", "CA", "Aprovação"]} rows={rules.map((row) => [row.id, row.unit.name, row.equipment?.name ?? "Regra geral",
      caText(row.equipment?.certificate), row.required ? "Exigida" : "Dispensada"])} />
  </>;
}

const queueLabels = { prontos: "Pronto para entregar", "falta-estoque": "Falta estoque", identificar: "Item a identificar" };
type QueueKey = keyof typeof queueLabels;

function RequestProgress({ status, available, delivered, receipt, refused = false }: {
  status: RequestStatus; available: boolean | undefined; delivered?: Date; receipt?: { historical: boolean } | null; refused?: boolean;
}) {
  if (status === "CANCELLED" || status === "REJECTED") return <p className="request-availability">Pedido enviado · {requestLabels[status]}</p>;
  const pending = status === "WAITING_CATALOG" ? "Item a identificar" : status === "PENDING_APPROVAL" ? "Aguardando aprovação" :
    available === false ? "Aguardando estoque" : "Aguardando entrega";
  const stage = receipt ? 3 : delivered ? 2 : 1;
  const receiptStep = receipt?.historical ? historicalReceiptLabel : receipt ? "Recebimento confirmado" : refused ? refusedReceiptLabel : "Confirmação de recebimento";
  const steps = ["Pedido enviado", delivered ? "Em atendimento" : pending,
    delivered ? `Entregue em ${formatDay(delivered)}` : "Entregue", receiptStep];
  return <ol className="request-progress" aria-label="Acompanhamento do pedido">
    {steps.map((step, index) => <li key={index} aria-current={index === stage ? "step" : undefined}
      className={index < stage || (receipt && index === stage) ? "progress-done" : undefined}>{step}</li>)}
  </ol>;
}

export async function Requests({ scope, edit, status, sent, queue = "", personal = false, contract = "", unit = "", treatment = "", cancelled = 0, item = "" }: {
  scope: AccessScope; edit: string; status: string; sent: boolean; queue?: string; personal?: boolean; contract?: string; unit?: string;
  treatment?: string; cancelled?: number; item?: string;
}) {
  const { companyId } = scope;
  const own = personal || scope.role === "EMPLOYEE";
  if (own && !hasPersonalEquipment(scope)) notFound();
  const root = `/${companyId}/${own ? "minhas-solicitacoes" : "solicitacoes"}`;
  const tabs = scope.role !== "EMPLOYEE" && hasPersonalEquipment(scope) &&
    <nav className="request-tabs" aria-label="Listas de solicitações">
      <Link href={`/${companyId}/minhas-solicitacoes`} aria-current={own ? "page" : undefined}>Meus pedidos</Link>
      <Link href={`/${companyId}/solicitacoes`} aria-current={own ? undefined : "page"}>{operationRequestTab(scope.role)}</Link>
    </nav>;
  if (edit === "novo") {
    if (!own) notFound();
    const [equipment, contracts, mySizes] = await Promise.all([
      db.equipment.findMany({ where: { companyId, active: true }, orderBy: { name: "asc" },
        select: { id: true, name: true, certificate: true, caExpiresAt: true, makerModel: true, sizeGrid: true, photo: { select: { sha256: true } } } }),
      db.warehouse.findMany({ where: { companyId, ...employeeContractsWhere(scope.employee!), active: true, unit: { active: true } },
        include: { unit: { select: { name: true } } }, orderBy: { name: "asc" } }),
      loadEmployeeSizes(companyId, scope.employee!.id),
    ]);
    const today = todayInBrazil();
    // Só o que a tela precisa (nome, CA, validade, fabricante, foto e tamanhos) vai para o navegador.
    const requestOptions = equipment.map((row): RequestOption => ({
      id: row.id, name: row.name, certificate: row.certificate, maker: row.makerModel.trim() || null,
      validUntil: row.caExpiresAt ? formatDay(row.caExpiresAt) : null, expired: caExpired(row, today),
      photo: itemPhotoUrl(companyId, row),
      ...(row.sizeGrid && { sizes: gridSizes(row.sizeGrid), sizeLabel: sizeGrids[row.sizeGrid as keyof typeof sizeGrids]?.short, mySize: employeeSizeFor(row.sizeGrid, mySizes) }),
    }));
    return <>
      <Heading title="Solicitar item" action={<Link className="button" href={root}>Voltar a meus pedidos</Link>} />
      <Editor title="Dados da solicitação">{contracts.length ? <ActionForm action={openRequest.bind(null, companyId, randomUUID())} label="Enviar solicitação">
        <Choose label="Contrato" name="contract" selected={contracts.length === 1 ? contracts[0].id : ""}
          values={contracts.map((contract) => ({ id: contract.id, name: `${stockContractLabel(contract)} · ${contract.unit.name}` }))} />
        <RequestEquipmentField options={requestOptions} selected={item} />
        {requestQuantityField}
        <label className="field">Motivo<textarea name="reason" required maxLength={500} rows={3} /></label>
      </ActionForm> : <p className="empty">Peça à administração para vincular um contrato ativo ao seu cadastro.</p>}</Editor>
    </>;
  }
  // Tratamento administrativo de pedidos abertos de inativos e de pedidos antigos sem contrato.
  const treats = !own && canAdminister(scope);
  const group = treats && isTreatmentGroup(treatment) ? treatment : null;
  const treatmentCounts = treats ? Object.fromEntries(await Promise.all((Object.keys(treatmentGroups) as TreatmentGroup[]).map(async (key) =>
    [key, await db.equipmentRequest.count({ where: { AND: [requestWhere(scope), treatmentWhere(key)] } })] as const))) as Record<TreatmentGroup, number> : null;
  const batch = group && treatmentGroups[group].batch ? await db.equipmentRequest.findMany({ where: { AND: [requestWhere(scope), treatmentWhere(group)] }, select: { id: true, status: true } }) : [];
  const list = await db.equipmentRequest.findMany({
    where: { ...(own ? { companyId, employeeId: ownEmployeeId(scope) } : requestWhere(scope)),
      ...(status === "aberto" ? { status: { in: [...openRequestStatuses()] } } :
        Object.hasOwn(requestLabels, status) ? { status: status as RequestStatus } : {}),
      ...(!own && contract && { AND: [{ OR: [{ contractId: contract }, { contractId: null, unit: { warehouses: { some: { id: contract } } } }] }] }),
      ...(!own && unit && { unitId: unit }),
      ...(group && { AND: [treatmentWhere(group)] }) },
    include: { equipment: { include: { photo: { select: { sha256: true } } } }, employee: { include: { contractLinks: { select: { warehouseId: true } } } }, unit: true, contract: true, photo: { select: { requestId: true } },
      itemReturn: { select: { returnedAt: true, quantity: true, condition: true } },
      delivery: { select: { id: true, deliveredAt: true, quantity: true, returnedQuantity: true, replacedWithoutReturn: true,
        receipt: { select: { historical: true } }, retirements: { select: { id: true }, take: 1 } } } },
    orderBy: { openedAt: "desc" },
  });
  const catalog = !own && handlesStock(scope) && list.some((row) => row.status === "WAITING_CATALOG") ?
    (await db.equipment.findMany({ where: { companyId, active: true }, select: { id: true, name: true, caExpiresAt: true, sizeGrid: true }, orderBy: { name: "asc" } }))
      // O pedido precisa terminar num item com CA válido: itens com CA vencido não aparecem para vincular.
      .filter((row) => !caExpired(row)).map(({ id, name, sizeGrid }) => ({ id, name, sizeGrid })) : [];
  const catalogGrids = Object.fromEntries(catalog.flatMap(({ id, sizeGrid }) => sizeGrid ? [[id, sizeGrid]] : []));
  const awaitingDelivery = list.filter((row) => row.status === "WAITING_DELIVERY" && row.equipmentId);
  const balances = awaitingDelivery.length ? await stockBalances(scope,
    [...new Set(awaitingDelivery.map((row) => row.unitId))],
    [...new Set(awaitingDelivery.flatMap((row) => row.equipmentId ? [row.equipmentId] : []))], own, true) : new Map();
  const transferOptions = !own && awaitingDelivery.length && handlesStock(scope) ? await db.warehouse.findMany({
    where: { companyId, ...contractStockWhere(scope), active: true, unit: { ...unitsWhere(scope), active: true },
      id: { in: [...new Set(awaitingDelivery.flatMap(({ employee }) => [employee.contractId ?? "", ...employee.contractLinks.map(({ warehouseId }) => warehouseId)]))] },
      ...(contractScoped(scope) && { AND: [contractStockWhere(scope)] }),
    }, orderBy: { name: "asc" }, include: { unit: { select: { name: true } } },
  }) : [];
  const selectedQueue = !own && Object.hasOwn(queueLabels, queue) ? queue as QueueKey : "";
  const cards = list.map((row) => {
    const availability = row.status === "WAITING_DELIVERY" && row.equipmentId ?
      requestStockAvailability(balances, { ...row, equipmentId: row.equipmentId }) : null;
    const category: QueueKey | null = row.status === "WAITING_CATALOG" ? "identificar" :
      availability ? (availability.ready ? "prontos" : "falta-estoque") : null;
    return { row, availability, category };
  });
  const results = selectedQueue ? cards.filter(({ category }) => category === selectedQueue) : cards;
  const queuePath = (category: string) => {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    if (category) params.set("fila", category);
    if (contract && !own) params.set("contrato", contract);
    if (group) params.set("tratamento", group);
    return params.size ? `${root}?${params}` : root;
  };
  return <>
    <Heading title={own ? personalRequestsTitle : "Solicitações"}
      description={own ? "Acompanhe seus pedidos de EPIs e uniformes." : "Veja quais pedidos podem ser entregues, precisam de estoque ou precisam ser identificados."}
      action={own && <Link className="button primary" href={`${root}?edit=novo`}>Solicitar item</Link>} />
    {tabs}
    {!own && <nav className="queue-tabs" aria-label="Prioridades da fila">
      <Link className="button" href={queuePath("")} aria-current={!selectedQueue ? "page" : undefined}>Todos</Link>
      {(Object.entries(queueLabels) as [QueueKey, string][]).map(([key, label]) =>
        <Link key={key} className="button" href={queuePath(key)} aria-current={selectedQueue === key ? "page" : undefined}>
          {label} <span className="badge">{cards.filter(({ category }) => category === key).length}</span>
        </Link>)}
    </nav>}
    {own && sent && <p className="feedback success operation-feedback" role="status">Solicitação enviada.</p>}
    {treatmentCounts && (group || treatmentCounts.inativos > 0 || treatmentCounts["sem-contrato"] > 0) &&
      <section className="panel request-treatment" aria-labelledby="request-treatment-title">
        <h2 id="request-treatment-title">Tratamento administrativo</h2>
        <ul>{(Object.entries(treatmentGroups) as [TreatmentGroup, (typeof treatmentGroups)[TreatmentGroup]][]).map(([key, info]) => <li key={key}>
          <Link className="text-action" href={`${root}?tratamento=${key}`} aria-current={group === key ? "page" : undefined}>
            {info.label}: {treatmentCounts[key]} {treatmentCounts[key] === 1 ? "solicitação aberta" : "solicitações abertas"}</Link>
          <small>{info.description}</small>
        </li>)}</ul>
        {group && cancelled > 0 && <p className="feedback success" role="status">
          {cancelled === 1 ? "1 solicitação cancelada." : `${cancelled} solicitações canceladas.`} O histórico foi preservado.</p>}
        {group && treatmentGroups[group].batch && batch.length > 0 && <ActionForm destructive
          action={cancelRequestsInBatch.bind(null, companyId, group, treatmentToken(batch), batch.length)}
          label={batch.length === 1 ? "Cancelar 1 solicitação" : `Cancelar ${batch.length} solicitações`}>
          <p>Serão canceladas <strong>{batch.length}</strong> {batch.length === 1 ? "solicitação aberta" : "solicitações abertas"} do grupo
            “{treatmentGroups[group].label}”, com o motivo “{treatmentGroups[group].reason}”. Os registros e o histórico são preservados.</p>
        </ActionForm>}
        {group && <Link className="button" href={root}>Sair do tratamento</Link>}
      </section>}
    <form action={root} className="filters">
      {selectedQueue && <input type="hidden" name="fila" value={selectedQueue} />}
      {contract && !own && <input type="hidden" name="contrato" value={contract} />}
      {group && <input type="hidden" name="tratamento" value={group} />}
      <label className="field">Situação<select name="status" defaultValue={status === "aberto" || Object.hasOwn(requestLabels, status) ? status : ""}>
        <option value="">Todas</option><option value="aberto">Em aberto</option>
        {Object.entries(requestLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
      <button className="button" type="submit">Filtrar</button>
    </form>
    {results.length ? <div className="request-list">{results.map(({ row, availability, category }) => {
      const photoUrl = row.photo && `/fotos-de-troca/${companyId}/${row.id}`;
      const destinations = transferOptions.filter(({ id }) => id !== row.contractId &&
        (id === row.employee.contractId || row.employee.contractLinks.some(({ warehouseId }) => warehouseId === id)));
      const identify = !own && handlesStock(scope) && row.status === "WAITING_CATALOG";
      const approve = !own && canDecideRequests(scope) && row.status === "PENDING_APPROVAL" &&
        (row.employeeId !== ownEmployeeId(scope) || Boolean(row.contractId && managedContracts(scope).includes(row.contractId)));
      // Pedido atendido, mas o colaborador ainda não confirmou o recebimento: não é "Concluída" para ele.
      const awaitingReceipt = own && row.status === "COMPLETED" && row.delivery && !row.delivery.receipt && !row.delivery.retirements.length &&
        remainingItemQuantity(row.delivery) > 0;
      return (
      <article className="panel request-card" key={row.id}>
        <div className="request-card-main">
          {/* Foto do item do Cadastro de itens; sem foto (ou item ainda não identificado), fica o ícone. */}
          {row.equipment?.photo ? <img className="request-item-photo" src={itemPhotoUrl(companyId, row.equipment)} alt="" loading="lazy" /> : <Icon name="receipt_long" />}
          <div><h2>{withSize(row.equipment?.name ?? row.requestedItem ?? "", row.size)}</h2>
            <p>{row.equipment && `CA ${caText(row.equipment.certificate)} · `}{!own && `${row.employee.name} · ${row.unit.name} · `}Qtd. {row.quantity} · {formatDay(brazilDay(row.openedAt))}</p>
            <p>{row.contract ? stockContractLabel(row.contract) : "Contrato não informado"}</p>
          </div>
          <span className={`badge ${awaitingReceipt ? "deadline-warning" : row.status === "COMPLETED" || (!own && category === "prontos") ? "active" :
            row.status === "PENDING_APPROVAL" || (!own && category === "falta-estoque") ? "deadline-warning" :
              row.status === "WAITING_CATALOG" ? "deadline-info" : ""}`}>{awaitingReceipt ? "Entregue · aguardando confirmação" : !own && category ? queueLabels[category] : requestLabels[row.status]}</span>
        </div>
        {own && <RequestProgress status={row.status} available={availability?.ready}
          delivered={row.delivery?.deliveredAt} receipt={row.delivery?.receipt} refused={Boolean(row.delivery && !row.delivery.receipt && row.delivery.retirements.length)} />}
        {/* Depois de "Não confirmar" não há mais nada a confirmar: o botão some. */}
        {own && row.delivery && !row.delivery.receipt && !row.delivery.retirements.length && remainingItemQuantity(row.delivery) > 0 && <Link className="button primary request-action"
          href={`/${companyId}/meus-epis#entrega-${row.delivery.id}`}>Ir para confirmação</Link>}
        {!own && availability && <p className="request-availability">
          <span className={`badge ${availability.tone}`}>{availability.label}</span>
          <span>{availability.detail}</span>
        </p>}
        {!own && availability?.ready && handlesStock(scope) &&
          <Link className="button primary request-action" href={`/${companyId}/entregas?solicitacao=${row.id}`}>Atender pedido</Link>}
        {!own && availability && !availability.ready && handlesStock(scope) &&
          <Link className="button request-action" href={`/${companyId}/estoque${row.contractId ? `?contrato=${encodeURIComponent(row.contractId)}` : ""}`}>Consultar estoque</Link>}
        {!own && row.status === "COMPLETED" && row.delivery &&
          <Link className="button request-action" href={`/${companyId}/entregas?entrega=${encodeURIComponent(row.delivery.id)}`}>Ver entrega</Link>}
        <details className="record-details"><summary>Ver detalhes{identify && <span className="request-next"> · Identificar item</span>}{approve && <span className="request-next"> · Analisar solicitação</span>}</summary>
          {row.replacementForId && <p><strong>Solicitação de troca</strong></p>}
          {row.itemReturn && <p>{row.itemReturn.condition === "apto" ? "Devolvido ao estoque" : "Devolvido para descarte"} em {formatDay(row.itemReturn.returnedAt)} · {row.itemReturn.quantity} un.</p>}
          {row.returnException && <p>Troca sem devolução. {row.returnException}</p>}
          {row.reason && <p>{row.reason}</p>}
          {photoUrl && <div className="replacement-photo">
            <img src={photoUrl} alt="Foto enviada como justificativa da troca" loading="lazy" />
            <a className="text-action" href={photoUrl} target="_blank" rel="noopener">Ver foto em tamanho original</a>
          </div>}
          {row.decisionNote && <p><strong>Justificativa:</strong> {row.decisionNote}</p>}
          {row.requestedItem && <p><strong>Item informado:</strong> {row.requestedItem}</p>}
          {identify && <>
            <ActionForm action={identifyItem.bind(null, companyId, row.id)} label="Vincular ao catálogo">
              <Choose label="Item correspondente" name="equipment" values={catalog} />
              <ItemSizeSelect grids={catalogGrids} selected={row.size} hint={row.size ? `O colaborador pediu ${row.size}.` : undefined} />
            </ActionForm>
            <Link className="text-action" href={`/${companyId}/epis?edit=novo`}>Cadastrar um novo item</Link>
          </>}
          {approve && <>
            <ActionForm action={decideRequest.bind(null, companyId, row.id, "approve")} label="Aprovar" />
            <ActionForm action={decideRequest.bind(null, companyId, row.id, "reject")} label="Rejeitar" destructive>
              <label className="field">Justificativa<textarea name="note" required maxLength={500} rows={2} /></label>
            </ActionForm>
          </>}
          {!own && availability && (!availability.ready || !row.contractId) && destinations.length > 0 &&
            <ActionForm action={transferEquipmentRequest.bind(null, companyId, row.id)} label="Encaminhar pedido">
              <Choose label="Contrato de destino" name="contract" values={destinations.map((contract) =>
                ({ id: contract.id, name: `${stockContractLabel(contract)} · ${contract.unit.name}` }))} />
            </ActionForm>}
          {(own || canAdminister(scope)) && ["WAITING_CATALOG", "PENDING_APPROVAL", "WAITING_DELIVERY"].includes(row.status) &&
            <ActionForm action={decideRequest.bind(null, companyId, row.id, "cancel")} label="Cancelar solicitação" destructive />}
        </details>
      </article>);
    })}</div> : <div className="panel"><p className="empty">Nenhuma solicitação encontrada.</p></div>}
  </>;
}

async function DeliveryCorrection({ scope, id, remove }: { scope: AccessScope; id: string; remove: boolean }) {
  const { companyId } = scope;
  if (!canAdminister(scope)) notFound();
  const row = await db.delivery.findUnique({
    where: { companyId_id: { companyId, id }, voidedAt: null },
    include: {
      employee: { select: { id: true, name: true } }, equipment: { select: { id: true, name: true } },
      proof: { select: { deliveryId: true } }, receipt: { select: { historical: true, verificationCode: true, acceptanceId: true } },
      retirements: { select: { id: true }, take: 1 }, request: { select: { openedAt: true } },
      _count: { select: { replacementRequests: true } },
    },
  });
  if (!row || signedReceipt(row.receipt)) notFound();
  const fields = deliveryCorrectionFields(row);
  const [people, items] = !remove && fields.assignment ? await Promise.all([
    db.employee.findMany({
      where: { companyId, OR: [{ active: true }, { id: row.employeeId }] },
      select: { id: true, name: true, registration: true, unit: { select: { name: true } } }, orderBy: { name: "asc" },
    }),
    db.equipment.findMany({
      where: { companyId, OR: [{ active: true }, { id: row.equipmentId }] },
      select: { id: true, name: true }, orderBy: { name: "asc" },
    }),
  ]) : [[], []];
  const title = remove ? "Apagar entrega" : "Editar entrega";
  return <>
    <Heading title={title} description={`${withSize(row.equipment.name, row.size)} · ${row.employee.name}`}
      action={<Link className="button" href={`/${companyId}/entregas`}>Voltar ao Histórico</Link>} />
    <Editor title={remove ? "Confirmar exclusão" : "Dados da entrega"}>
      {remove ? <ActionForm action={voidDelivery.bind(null, companyId, id)} label="Apagar entrega" destructive>
        <dl className="delivery-summary">
          <div><dt>Data da entrega</dt><dd>{formatDay(row.deliveredAt)}</dd></div>
          <div><dt>Quantidade</dt><dd>{row.quantity}</dd></div>
        </dl>
        <p>O registro sairá de {deliveryHistoryTitle} e de {personalEquipmentTitle}. {row.warehouseId ?
          "A quantidade será devolvida ao estoque de origem." : "O saldo do estoque será preservado."}</p>
        {row.requestId && <p>A solicitação vinculada voltará para atendimento, quando aplicável.</p>}
        <label className="field">Motivo da exclusão<textarea name="note" rows={3} maxLength={500} required /></label>
      </ActionForm> : <ActionForm action={editDelivery.bind(null, companyId, id)} continueLabel="Salvar e continuar">
        <div className="form-grid">
          {fields.assignment && <>
            <Choose label="Colaborador" name="employee" selected={row.employeeId} values={people.map((person) => ({
              id: person.id, name: `${person.name} · ${person.registration} · ${person.unit.name}`,
            }))} />
            <Choose label="Item" name="equipment" selected={row.equipmentId} values={items} />
          </>}
          {!row.warehouseId && <label className="field">{contractNumberLabel}{!row.historicalContractId && " (registro antigo sem contrato)"}
            <input name="contractNumber" maxLength={120} defaultValue={row.contractNumber ?? ""} required={Boolean(row.historicalContractId)} />
          </label>}
          <label className="field">Data da entrega<input type="date" name="deliveredAt" defaultValue={inputDay(row.deliveredAt)}
            max={inputDay(todayInBrazil())} min={row.request ? inputDay(brazilDay(row.request.openedAt)) : undefined} required /></label>
          <label className="field">Quantidade<input type="number" name="quantity" min={1} max={1_000_000}
            defaultValue={row.quantity} readOnly={!fields.quantity} required /></label>
        </div>
        {!fields.quantity && <p>A quantidade está vinculada a uma solicitação, troca, devolução, conferência ou retirada de uso.</p>}
        {fields.quantity && row.warehouseId && <p>Alterar a quantidade ajusta o saldo do contrato.
          {row.receipt && !row.receipt.historical && " O colaborador precisará confirmar o recebimento da quantidade corrigida."}</p>}
        <DeliveryProofField replacing={Boolean(row.proof)} />
        <label className="field">Motivo da correção<textarea name="note" rows={3} maxLength={500} required /></label>
      </ActionForm>}
    </Editor>
  </>;
}

export async function Deliveries({ scope, create, requestId, registered, paper = false, employeeId = "", personal = false, retired = false, refused = false, confirmed = 0,
  correction = "", remove = "", query = {} }: {
  scope: AccessScope; create: boolean; requestId: string; registered: string; paper?: boolean; employeeId?: string; personal?: boolean; retired?: boolean; refused?: boolean; confirmed?: number;
  correction?: string; remove?: string; query?: Query;
}) {
  const { companyId } = scope;
  const root = `/${companyId}/entregas`;
  const own = personal || scope.role === "EMPLOYEE";
  if (own && !hasPersonalEquipment(scope)) notFound();
  const operator = !own && handlesStock(scope);
  const admin = operator && canAdminister(scope);
  if (correction || remove) return <DeliveryCorrection scope={scope} id={remove || correction} remove={Boolean(remove)} />;
  if (create || requestId || paper) {
    if (!operator) notFound();
    if (paper && requestId) notFound();
    const request = requestId ? await db.equipmentRequest.findFirst({
      where: { ...requestWhere(scope), id: requestId },
      include: { employee: true, equipment: true, itemReturn: { select: { returnedAt: true } },
        delivery: { select: { id: true, voidedAt: true } },
        replacementFor: { select: { id: true, warehouseId: true, deliveredAt: true, quantity: true, returnedQuantity: true, replacedWithoutReturn: true,
          conferenceMissing: true, retiredQuantity: true, size: true,
          equipment: { select: { name: true, category: true, reusable: true } } } } },
    }) : null;
    // Retorno ao estoque na troca: só com lote de origem identificado e elegível, em contrato ativo, e se a quantidade da troca
    // couber nas unidades ainda em uso (unidades retiradas de uso vão para descarte).
    const source = request?.replacementFor;
    const sourceLot = source && request && request.quantity <= inUseQuantity(source) ? await deliveryOriginLot(db, companyId, source.warehouseId, source.id) : null;
    // EPI de uso individual (protetor auricular, luva...) não volta ao estoque: só uniforme ou EPI marcado como reutilizável.
    const personalUse = Boolean(source && !itemReturnsToStock(source.equipment));
    const reusableSource = !personalUse && Boolean(sourceLot && source?.warehouseId && await db.stock.count({ where: { companyId, warehouseId: source.warehouseId, lotId: sourceLot,
      warehouse: { active: true }, lot: availableLotWhere(todayInBrazil()) } }));
    if (request?.status === "COMPLETED" && request.delivery && !request.delivery.voidedAt) return <>
      <Heading title="Pedido atendido" action={<Link className="button" href={`/${companyId}/solicitacoes`}>Voltar às solicitações</Link>} />
      <section className="panel editor">
        <div className="form-stack">
          <p role="status">Este pedido já foi atendido.</p>
          <div><Link className="button primary" href={`${root}?entrega=${encodeURIComponent(request.delivery.id)}`}>Ver entrega registrada</Link></div>
        </div>
      </section>
    </>;
    if (requestId && (!request?.equipment || request.status !== "WAITING_DELIVERY")) notFound();
    const today = todayInBrazil();
    const [people, warehouses, stocks, items] = await Promise.all([
      request ? [] : db.employee.findMany({
        where: { ...employeesWhere(scope), active: true, unit: { active: true } },
        select: { id: true, name: true, unitId: true, contractId: true, contractLinks: { select: { warehouseId: true } }, unit: { select: { name: true } }, ...employeeSizeSelect }, orderBy: { name: "asc" },
      }),
      paper ? [] : db.warehouse.findMany({
        where: { companyId, ...contractStockWhere(scope), ...(request?.contractId && { AND: [{ id: request.contractId }] }), active: true,
          unit: { ...unitsWhere(scope), active: true, ...(request && { id: request.unitId }) } },
        orderBy: { name: "asc" }, select: { id: true, name: true, contractNumber: true, unitId: true },
      }),
      paper ? [] : db.stock.findMany({
        where: { companyId, quantity: { gt: 0 },
          warehouse: { ...contractStockWhere(scope), ...(request?.contractId && { AND: [{ id: request.contractId }] }), active: true,
            unit: { ...unitsWhere(scope), active: true, ...(request && { id: request.unitId }) } },
          lot: { ...availableLotWhere(today), ...(request?.equipmentId && { equipmentId: request.equipmentId }), ...(request?.size && { size: request.size }) } },
        select: { warehouseId: true, quantity: true, lot: { select: { size: true, equipment: { select: { id: true, name: true, certificate: true, caExpiresAt: true, sizeGrid: true } } } } },
        orderBy: { lot: { equipment: { name: "asc" } } },
      }),
      paper ? db.equipment.findMany({ where: { companyId, active: true }, select: { id: true, name: true, certificate: true, sizeGrid: true }, orderBy: { name: "asc" } }) : [],
    ]);
    if (!request && employeeId && !people.some(({ id }) => id === employeeId)) notFound();
    // CA vencido na entrega: só aviso (o estoque comprado enquanto o CA valia ainda pode ser entregue).
    const expiredOn = (item: { caExpiresAt: Date | null }) => caExpired(item, today) && item.caExpiresAt ? formatDay(item.caExpiresAt) : null;
    const totals = new Map<string, { warehouseId: string; item: typeof items[number] & { caExpiredOn: string | null; sizeGrid: string }; quantity: number; sizes: Record<string, number> }>();
    for (const { warehouseId, lot: { equipment, size }, quantity } of stocks) {
      const key = JSON.stringify([warehouseId, equipment.id]);
      const row = totals.get(key) ?? { warehouseId, quantity: 0, sizes: {},
        item: { id: equipment.id, name: equipment.name, certificate: equipment.certificate, caExpiredOn: expiredOn(equipment), sizeGrid: equipment.sizeGrid } };
      row.quantity += quantity;
      if (size) row.sizes[size] = (row.sizes[size] ?? 0) + quantity;
      totals.set(key, row);
    }
    const canSubmit = request ? [...totals.values()].some(({ quantity }) => quantity >= request.quantity) :
      people.length && (paper || warehouses.length > 0);
    return <>
      <Heading title={paper ? "Registrar entregas anteriores" : request ? "Atender pedido" : "Nova entrega"}
        description={paper ? "Registre itens já entregues ao colaborador sem movimentar o estoque." : undefined}
        action={<Link className="button" href={request ? `/${companyId}/solicitacoes?fila=prontos` :
          create && employeeId ? `/${companyId}/colaboradores` : root}>Voltar</Link>} />
      {canSubmit ? <Editor title={paper ? "Item já entregue" : "Dados da entrega"}>
        <ActionForm action={registerDelivery.bind(null, companyId, randomUUID(), requestId || null, paper)}
          label={paper ? "Salvar e continuar" : request ? "Confirmar entrega" : "Salvar"}
          continueLabel={paper || request ? undefined : "Salvar e continuar"} reset={!request}>
          <DeliveryFields key={employeeId} companyId={companyId} people={people} warehouses={warehouses} stocks={[...totals.values()]} items={items}
            paper={paper} employeeId={employeeId} requireLinkedContract={contractScoped(scope)} today={inputDay(today)}
            earliest={inputDay(plusDays(today, -deliveryMaxPastDays))} request={request ? {
            name: request.employee.name, equipment: withSize(request.equipment!.name, request.size), needsSize: Boolean(request.equipment!.sizeGrid && !request.size), caExpiredOn: expiredOn(request.equipment!), unitId: request.unitId,
            quantity: request.quantity, minDate: inputDay(brazilDay(request.openedAt)),
            itemReturn: request.replacementFor ? {
              equipment: withSize(request.replacementFor.equipment.name, request.replacementFor.size), earliest: inputDay(request.replacementFor.deliveredAt),
              recordedDate: request.itemReturn ? inputDay(request.itemReturn.returnedAt) : undefined,
              exception: request.returnException ?? undefined, reusable: reusableSource, reusableNote: personalUse ? personalUseReturn : undefined,
            } : undefined,
          } : undefined} />
        </ActionForm>
      </Editor> : <section className="panel"><p className="empty">{request ?
        <>Nenhum contrato da unidade tem saldo suficiente. <Link className="text-action" href={`/${companyId}/estoque?acao=entrada`}>Registrar entrada</Link></> : !people.length ?
        "Nenhum colaborador ativo está disponível no seu escopo." :
        <>A unidade precisa de um contrato para registrar entregas. <Link className="text-action" href={`/${companyId}/estoque?acao=contrato`}>Cadastrar contrato</Link></>}</p></section>}
    </>;
  }

  if (admin && typeof query.informar === "string") {
    const row = await db.delivery.findFirst({ where: { AND: [operationalDeliveryWhere(scope), { id: query.informar.slice(0, 120) }] },
      include: { employee: { select: { name: true, registration: true } }, equipment: { select: { name: true } } } });
    if (!row) notFound();
    const contracts = await db.warehouse.findMany({ where: { companyId, contractNumber: { not: null }, ...contractStockWhere(scope), unit: unitsWhere(scope) },
      select: { contractNumber: true, active: true, unit: { select: { name: true } } }, orderBy: { contractNumber: "asc" } });
    const free = !row.warehouseId && !row.historicalContractId && !row.contractNumber;
    return <>
      <Heading title="Informar contrato" description="Ficha de papel sem contrato" action={<Link className="button" href={root}>Voltar ao histórico</Link>} />
      <Editor title={`${withSize(row.equipment.name, row.size)} · ${row.employee.name}`}>
        <dl className="delivery-summary">
          <div><dt>Matrícula</dt><dd>{row.employee.registration}</dd></div>
          <div><dt>Data da entrega</dt><dd>{formatDay(row.deliveredAt)}</dd></div>
          <div><dt>Quantidade</dt><dd>{row.quantity}</dd></div>
          <div><dt>Contrato</dt><dd>{row.contractNumber ?? "Não informado"}</dd></div>
        </dl>
        {free ? <ActionForm action={assignDeliveryContract.bind(null, companyId, row.id)} label="Salvar contrato">
          <label className="field">{contractNumberLabel}<select name="contractNumber" required defaultValue="">
            <option value="">Selecione</option>
            {contracts.map((contract) => <option key={contract.contractNumber} value={contract.contractNumber!}>
              {contract.contractNumber} · {contract.unit.name}{contract.active ? "" : " (encerrado)"}</option>)}
          </select></label>
          <label className="field">Motivo<textarea name="note" rows={2} maxLength={500} required /></label>
          <p><small>Só o contrato é preenchido. Colaborador, item, quantidade, data e recebimento não mudam.</small></p>
        </ActionForm> : query.informado === "1" ? <p className="feedback success" role="status">Contrato informado.</p> :
          <p className="empty">Esta entrega já tem contrato.</p>}
      </Editor>
    </>;
  }
  if (operator && typeof query.devolver === "string") {
    return <DeliveryReturnDialog scope={scope} deliveryId={query.devolver.slice(0, 120)} back={returnBackPath(companyId, query.voltar)} />;
  }
  const filters = await deliveryHistoryFilters(query, operator, companyId);
  const deliveryId = operator && typeof query.entrega === "string" ? query.entrega.slice(0, 120) : "";
  const historyRows = await db.delivery.findMany({
    where: { AND: [own ? personalDeliveryWhere(scope) : operationalDeliveryWhere(scope), ...filters.where], ...(deliveryId && { id: deliveryId }) },
    include: {
      employee: { select: { id: true, name: true, registration: true, active: true } }, equipment: { select: { id: true, name: true, certificate: true, sizeGrid: true } },
      stock: { select: { warehouse: { select: { name: true, contractNumber: true, active: true } }, lot: { select: { expiresAt: true } } } },
      historicalContract: { select: { active: true } },
      actor: { select: { scopes: { where: { companyId }, select: { name: true, employeeId: true } } } },
      independentReturns: { select: { id: true, quantity: true, returnedAt: true, condition: true }, orderBy: { returnedAt: "asc" } },
      proof: { select: { deliveryId: true } },
      receipt: { select: { confirmedAt: true, historical: true, verificationCode: true, acceptanceId: true } },
      retirements: { select: { id: true, quantity: true, reason: true, note: true, retiredAt: true, photo: { select: { retirementId: true } } }, orderBy: { retiredAt: "asc" } },
      returns: { select: { requestId: true, returnedAt: true, quantity: true, condition: true }, orderBy: { returnedAt: "asc" } },
      replacementRequests: { where: { status: { in: ["WAITING_CATALOG", "PENDING_APPROVAL", "WAITING_DELIVERY"] } },
        select: { id: true }, take: 1 },
    },
    orderBy: filters.orderBy,
  });
  // Filtro inválido (ex.: datas invertidas): mostra o erro e nenhuma linha, como em Relatórios.
  const rows = filters.error ? [] : historyRows.filter((row) => (filters.receipt !== "pendente" || remainingItemQuantity(row) > 0) &&
    (!filters.selfRegistered || row.actor.scopes[0]?.employeeId === row.employee.id));
  const personalRows = own ? rows : [];
  const personalContracts = own ? await db.warehouse.findMany({ where: { companyId, ...employeeContractsWhere(scope.employee!),
    active: true, unit: { active: true } }, include: { unit: { select: { name: true } } }, orderBy: { name: "asc" } }) : [];
  const confirmedRows = personalRows.filter((row) => row.receipt || !row.warehouseId);
  // Em uso: entregas recebidas, inclusive as anteriores registradas por ficha.
  const current = itemsInUse(confirmedRows);
  const pending = itemsInUse(personalRows.filter((row) => row.warehouseId && !row.receipt && !row.receiptClosureReason));
  const pendingIds = new Set(pending.map((row) => row.id));
  // Retirados de uso: só os do contrato atual do colaborador (os de contratos antigos não aparecem).
  const currentContractIds = new Set(personalContracts.map(({ id }) => id));
  const outOfUse = personalRows.filter((row) => row.retirements.length > 0 && currentContractIds.has(row.warehouseId ?? row.historicalContractId ?? ""));
  const today = todayInBrazil();
  const replacementContracts = personalContracts.map((contract) => ({ id: contract.id, name: `${stockContractLabel(contract)} · ${contract.unit.name}` }));
  const replacementContract = (row: (typeof rows)[number]) =>
    replacementContracts.find(({ id }) => id === (row.warehouseId ?? row.historicalContractId))?.id ?? "";
  const replacement = (row: (typeof rows)[number]) => row.replacementRequests.length ?
    <Link className="text-action" href={`/${companyId}/minhas-solicitacoes`}>Troca solicitada</Link> : !remainingItemQuantity(row) ? null :
    !replacementContracts.length ? null : <ReplacementDialog action={requestReplacement.bind(null, companyId, row.id, randomUUID())}
      item={withSize(row.equipment.name, row.size)} quantity={remainingItemQuantity(row)} suggested={row.retiredQuantity || undefined}
      contracts={replacementContracts} selected={replacementContract(row)} sizes={gridSizes(row.equipment.sizeGrid)} size={row.size} />;
  const term = own ? await activeReceiptTerm(db, companyId) : null;
  const personalSummary = own ? await personalEquipmentSummary(scope) : null;
  const retirementPhotoUrl = (retirementId: string) => `/fotos-de-retirada/${companyId}/${encodeURIComponent(retirementId)}`;
  /** Recusa do recebimento ("Não confirmar"): retirada feita antes de qualquer confirmação. */
  const refusal = (row: (typeof rows)[number]) => !row.receipt && row.warehouseId ? row.retirements[0] : undefined;
  const receiptCell = (row: (typeof rows)[number], canConfirm: boolean) => {
    if (row.receiptClosureReason) return <span className="badge">{administrativelyClosedReceipt}</span>;
    if (row.receipt) return <div className="receipt-status">
      <span className="badge active">{row.receipt.historical ? historicalReceiptLabel :
        `Confirmado em ${dateTimeInBrazil.format(row.receipt.confirmedAt)}`}</span>
      {(row.receipt.acceptanceId || row.receipt.verificationCode) && <Link className="text-action" href={receiptSignaturePath(companyId, row.id)}>Ver comprovante de aceite</Link>}
    </div>;
    if (row.returnedQuantity === row.quantity) return returnedLabel([...row.returns, ...row.independentReturns]);
    if (!remainingItemQuantity(row)) return "Substituído sem devolução";
    if (!row.warehouseId) return <span className="badge">Entrega anterior</span>;
    // "Não confirmar": recebimento recusado pelo colaborador, com o motivo e o relato.
    if (refusal(row)) return <div className="receipt-status"><span className="badge deadline-warning">{refusedReceiptLabel}</span>
      <small>{retirementLabels[refusal(row)!.reason]}: {refusal(row)!.note}</small></div>;
    if (!canConfirm) return "Aguardando confirmação";
    const action = confirmReceipt.bind(null, companyId, row.id);
    if (!term) return <ActionForm action={action} label="Confirmo que recebi" />;
    return receiptDialog(action, [row]);
  };
  /** Janela do termo vigente para uma ou várias entregas: o aceite cobre exatamente os itens exibidos. */
  function receiptDialog(action: (state: FormResult, data: FormData) => Promise<FormResult>, list: (typeof rows)[number][], label?: string) {
    const preview = receiptPreview(companyId, term!, list[0].employee, list);
    return <ReceiptDialog action={action} fingerprint={receiptHash(JSON.stringify(preview))} label={label}
      title={receiptTitle} content={term!.content} version={term!.version} consent={receiptConsent} employee={list[0].employee}
      items={preview.items.map((item) => ({ ...item, date: formatDay(new Date(item.deliveredAt)) }))}
      logo={isCompany(companyId) && <Brand company={companyId} variant="color" />} />;
  }
  const returnAction = (row: (typeof rows)[number]) => {
    if (!operator || !remainingItemQuantity(row) || row.replacementRequests.length) return null;
    const contractActive = row.stock ? row.stock.warehouse.active : row.historicalContract?.active ?? true;
    if (!contractActive) return <p className="return-unavailable"><small>Devolução indisponível: contrato encerrado.</small></p>;
    return <Link className="text-action" aria-label={`Registrar devolução de ${row.equipment.name} para ${row.employee.name}`}
      href={`${root}?devolver=${encodeURIComponent(row.id)}&voltar=${encodeURIComponent(`${root}?q=${row.employee.registration}`)}`}>Devolver</Link>;
  };
  const itemCard = (row: (typeof rows)[number], allowActions: boolean) =>
    <article className={`panel personal-equipment-card${pendingIds.has(row.id) ? " awaiting-receipt" : ""}`} key={row.id} id={`entrega-${row.id}`}>
      <h3>{row.equipment.name}{row.size && <span className="badge size-badge">Tam. {row.size}</span>}</h3>
      <dl>
        <div><dt>Quantidade</dt><dd>{inUseQuantity(row)}{row.retiredQuantity > 0 &&
          <small className="dd-note">{row.retiredQuantity === 1 ? "1 retirada de uso" : `${row.retiredQuantity} retiradas de uso`}</small>}</dd></div>
        <div><dt>CA</dt><dd>{caText(row.equipment.certificate)}</dd></div>
        <div><dt>Contrato</dt><dd>{row.contractNumber ?? (row.stock ? stockContractLabel(row.stock.warehouse) : "Não informado")}</dd></div>
        <div><dt>Data da entrega</dt><dd>{formatDay(row.deliveredAt)}</dd></div>
        {row.stock?.lot.expiresAt && <div><dt>Validade do produto</dt><dd>
          {formatDay(row.stock.lot.expiresAt)} {row.stock.lot.expiresAt < today && <span className="badge deadline-danger">Vencido</span>}
        </dd></div>}
      </dl>
      {allowActions && pendingIds.has(row.id) ? <div className="personal-item-decision">
        {receiptCell(row, true)}
        {/* Não confirmar: registra o motivo e tira o item da confirmação (vai para "Retirados de uso", onde a troca continua disponível). */}
        <details className="record-details personal-item-action">
          <summary className="button">Não confirmar</summary>
          <ActionForm action={retireDelivery.bind(null, companyId, row.id, randomUUID())} label="Não confirmar o recebimento" destructive>
            <input type="hidden" name="naoConfirmado" value="1" />
            <Choose label="Motivo" name="retirementReason" values={refusalReasons} />
            <label className="field">O que aconteceu?<textarea name="note" rows={2} maxLength={500} required /></label>
          </ActionForm>
        </details>
      </div> : <>
        {receiptCell(row, true)}
        {/* Uma ação só: "Retirar de uso", com "Precisa de troca" entre os motivos (sem troca já aberta e com contrato ativo). */}
        {allowActions && <div className="personal-item-actions">
          {row.replacementRequests.length > 0 && <Link className="text-action" href={`/${companyId}/minhas-solicitacoes`}>Troca solicitada</Link>}
          <ReplacementDialog action={retireOrReplace.bind(null, companyId, row.id, randomUUID())} item={withSize(row.equipment.name, row.size)}
            quantity={inUseQuantity(row)} contracts={row.replacementRequests.length ? [] : replacementContracts}
            selected={replacementContract(row)} reasons={usageRetirementReasons} sizes={gridSizes(row.equipment.sizeGrid)} size={row.size} />
        </div>}
      </>}
    </article>;
  return <>
    <Heading title={own ? personalEquipmentTitle : deliveryHistoryTitle} description={own ? "Entregas de EPIs e uniformes" : "Entregas registradas e confirmação de recebimento"}
      action={operator && <div className="operation-actions">
        <Link className="button" href={`${root}?edit=ficha`}>Registrar entregas anteriores</Link>
        <Link className="button primary" href={`${root}?edit=novo`}>Nova entrega</Link>
      </div>} />
    {operator && registered && <p className="feedback success operation-feedback" role="status">{deliveryFeedback[registered]}</p>}
    {operator && <>
      <form className="filter-bar" action={root} aria-label="Filtros do histórico">
        {filters.contract && <input type="hidden" name="contrato" value={filters.contract} />}
        <label className="field filter-wide">Item, colaborador, matrícula ou contrato
          <input name="q" type="search" defaultValue={filters.search} maxLength={100} />
        </label>
        <MoreFilters active={[filters.begin, filters.end, filters.receipt, filters.selfRegistered, filters.order !== "registro-recente"].filter(Boolean).length}>
          <label className="field">Entrega de<input type="date" name="inicio" defaultValue={filters.begin ? inputDay(filters.begin) : ""} /></label>
          <label className="field">Entrega até<input type="date" name="fim" defaultValue={filters.end ? inputDay(filters.end) : ""} /></label>
          <Choose label="Recebimento" name="recebimento" optional empty="Todos" selected={filters.receipt}
            values={Object.entries(historyReceipts).map(([id, name]) => ({ id, name }))} />
          <label className="field">Ordenar por
            <select name="ordem" defaultValue={filters.order}>
              {Object.entries(historyOrders).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label className="check"><input type="checkbox" name="registro" value="proprio" defaultChecked={filters.selfRegistered} />
            Somente registradas pelo próprio destinatário</label>
        </MoreFilters>
        <div className="filter-actions">
          {deliveryId || filters.where.length > 0 || filters.error || filters.order !== "registro-recente" ?
            <Link className="text-action" href={root}>Limpar filtros</Link> : null}
          <button className="button" type="submit">Filtrar</button>
        </div>
      </form>
      {filters.error && <p className="feedback error operation-feedback" role="alert">{filters.error}</p>}
    </>}
    {own && <>
      <nav className="personal-jump operation-actions" aria-label="Seções dos meus EPIs">
        <a className="button" href="#itens-em-uso">Em uso</a>
        {pending.length > 0 && <a className="button" href="#itens-a-confirmar">A confirmar · {pending.length}</a>}
        <a className="button" href="#itens-esperados">Itens esperados</a>
        <a className="button" href="#historico-pessoal">Histórico</a>
      </nav>
      {retired && <p className="feedback success operation-feedback" role="status">Item retirado de uso. A entrega ficou registrada no histórico.</p>}
      {refused && <p className="feedback success operation-feedback" role="status">Recebimento não confirmado. O motivo ficou registrado no histórico.</p>}
      {confirmed > 0 && <p className="feedback success operation-feedback" role="status">{confirmed === 1 ? "Recebimento confirmado." : `${confirmed} recebimentos confirmados.`} Os itens estão em "Itens em uso".</p>}
      {pending.length > 0 && <section aria-labelledby="itens-a-confirmar">
        <h2 className="section-title" id="itens-a-confirmar">Aguardando confirmação</h2>
        {pending.length > 1 && (() => {
          const confirmable = pending.filter((row) => !row.retirements.length && remainingItemQuantity(row) > 0);
          if (confirmable.length < 2) return null;
          const action = confirmReceipts.bind(null, companyId, confirmable.map(({ id }) => id));
          const label = `Confirmar todos (${confirmable.length})`;
          return <div className="operation-actions">{term ? receiptDialog(action, confirmable, label) : <ActionForm action={action} label={label} />}</div>;
        })()}
        <div className="personal-equipment">{pending.map((row) => itemCard(row, true))}</div>
      </section>}
      <section aria-labelledby="itens-em-uso">
        <h2 className="section-title" id="itens-em-uso">Itens em uso</h2>
        {current.length ? <div className="personal-equipment">{current.map((row) => itemCard(row, true))}</div> :
          <div className="panel"><p className="empty">Você não tem itens em uso.</p></div>}
      </section>
      <section aria-labelledby="itens-esperados">
        <h2 className="section-title" id="itens-esperados">Itens esperados</h2>
        {personalSummary?.missing.length ? <ul className="panel personal-expected">
          {personalSummary.missing.map((rule) => <li key={rule.equipmentId}>
            <span><strong>{rule.equipment.name}</strong> <small>· CA {caText(rule.equipment.certificate)}</small></span>
            <span className="badge deadline-warning">{missingText(rule.missing)}</span></li>)}
        </ul> : <p className="panel empty">{!personalSummary?.configured ? "Itens esperados ainda não configurados." :
          !personalSummary.applicable ? "Nenhum item esperado para sua função pelas regras cadastradas." : "Nenhum item esperado em falta no registro atual."}</p>}
      </section>
      {/* Colaborador informa as medidas em Meu cadastro; quem tem outro perfil (R.O., gestor) informa aqui. */}
      {scope.role !== "EMPLOYEE" && <MySizes scope={scope} />}
      {outOfUse.length > 0 && <>
        <h2 className="section-title">Retirados de uso</h2>
        <div className="personal-equipment">
          {outOfUse.map((row) => <article className="panel personal-equipment-card personal-retired-card" key={row.id} id={`retirado-${row.id}`}>
            <h3>{withSize(row.equipment.name, row.size)}</h3>
            <p>CA {caText(row.equipment.certificate)}</p>
            {/* Cada retirada com a sua quantidade: o colaborador pode retirar só parte das unidades da entrega. */}
            <ul className="retirement-list">{row.retirements.map((item) => <li key={item.id}>
              {refusal(row) ? "Recebimento não confirmado" : `${item.quantity} un.`} · {retirementLabels[item.reason]} · {dateTimeInBrazil.format(item.retiredAt)}
              {item.note && <><br /><small>{item.note}</small></>}
              {item.photo && <> · <a className="text-action" href={retirementPhotoUrl(item.id)} target="_blank" rel="noopener">Ver foto da retirada</a></>}
            </li>)}</ul>
            {replacement(row)}
          </article>)}
        </div>
      </>}
      <h2 className="section-title" id="historico-pessoal">{deliveryHistoryTitle}</h2>
    </>}
    <Records cardsOnMobile columns={["Item", "CA", ...(own ? [] : ["Colaborador"]), contractNumberLabel, "Quantidade", "Data da entrega",
      // O colaborador vê só o que é dele; quem registrou, quando lançou e o anexo ficam para a gestão.
      ...(own ? [] : ["Registrado em", "Responsável"]), "Recebimento", ...(own ? [] : ["Anexo"]), ...(operator ? ["Ações"] : [])]}
      rows={rows.map((row) => [row.id, withSize(row.equipment.name, row.size), caText(row.equipment.certificate), ...(own ? [] : [row.employee.name]), row.contractNumber ?? (row.stock ? stockContractLabel(row.stock.warehouse) : "—"), row.quantity,
        <time className="delivery-day" dateTime={inputDay(row.deliveredAt)}>{formatDay(row.deliveredAt)}</time>,
        ...(own ? [] : [<time className="record-stamp" dateTime={row.createdAt.toISOString()}>{dateTimeInBrazil.format(row.createdAt)}</time>,
          <>{row.actor.scopes[0]?.name ?? "—"}{row.actor.scopes[0]?.employeeId === row.employee.id &&
            <><br /><small className="self-registered">Registrada pelo próprio destinatário</small></>}</>]),
        <>{receiptCell(row, own && !pendingIds.has(row.id))}
          {/* Retirada de uso pelo colaborador: motivo, data e foto (se houver) para a gestão. */}
          {/* A recusa do recebimento já aparece no estado do recebimento. */}
          {!own && !refusal(row) && row.retirements.map((item) => <p className="retirement-info" key={item.id}>
            <small>Retirado de uso · {item.quantity} un. · {retirementLabels[item.reason]} · {dateTimeInBrazil.format(item.retiredAt)}
              {item.note && <> · {item.note}</>}</small>
            {item.photo && <><br /><a className="text-action" href={retirementPhotoUrl(item.id)} target="_blank" rel="noopener">Ver foto da retirada</a></>}</p>)}
          {!own && canCloseReceipt(scope) && !row.employee.active && !row.receipt && !row.receiptClosureReason && row.warehouseId && !row.retirements.length && remainingItemQuantity(row) > 0 &&
            <details className="record-details"><summary>Encerrar recebimento</summary>
              <ActionForm action={closeUnconfirmedReceipt.bind(null, companyId, row.id)} label="Encerrar administrativamente" destructive>
                <Choose label="Motivo" name="reason" values={Object.entries(receiptClosureReasons).map(([id, name]) => ({ id, name }))} />
              </ActionForm>
            </details>}</>,
        ...(own ? [] : [row.proof ? <a className="text-action" href={`/comprovantes/${companyId}/${row.id}`}>Baixar</a> : "—"]),
        // Ações de quem cuida do estoque: devolução (a antiga coluna "Situação do item" saiu) e, para o administrador, editar/apagar.
        ...(operator ? [<>{admin && (row.conferenceRevision || row.receiptClosureReason ? <>Registro preservado
          {!row.warehouseId && !row.historicalContractId && !row.contractNumber && <><br />
            <Link className="text-action" href={`${root}?informar=${encodeURIComponent(row.id)}`}>Informar contrato</Link></>}</> : signedReceipt(row.receipt) ? "Assinado" : <RowActions id={`delivery-actions-${row.id}`}
          label={`Ações de ${row.equipment.name} para ${row.employee.name} em ${formatDay(row.deliveredAt)}`}>
          <Link className="text-action" href={`${root}?edit=${encodeURIComponent(row.id)}`}>Editar</Link>
          {row.returnedQuantity === 0 && row.replacedWithoutReturn === 0 && <Link className="text-action danger" href={`${root}?apagar=${encodeURIComponent(row.id)}`}>Apagar</Link>}
        </RowActions>)}
          {returnAction(row) ? <div className="delivery-return-action">{returnAction(row)}</div> : !admin && "—"}</>] : [])])} />
  </>;
}
