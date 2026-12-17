"use client";

import { useId, useState } from "react";
import { DeliveryProofField } from "@/components/delivery-proof-field";
import { EquipmentPicker } from "@/components/equipment-picker";
import { deliveryMaxPastDays } from "@/lib/equipment";
import { contractNumberLabel, stockContractLabel } from "@/lib/organization";
import { ItemSizeSelect } from "@/components/sized-quantity-field";
import { employeeSizeFor, sizeRank, type EmployeeSizes } from "@/lib/sizes";

type Person = { id: string; name: string; unitId: string; contractId: string | null; unit: { name: string }; contractLinks: { warehouseId: string }[] } & Partial<EmployeeSizes>;
type Warehouse = { id: string; name: string; contractNumber: string | null; unitId: string };
type Item = { id: string; name: string; certificate?: string | null; caExpiredOn?: string | null; sizeGrid?: string };
/** sizes: saldo por tamanho (item com grade). */
type StockOption = { warehouseId: string; item: Item; quantity: number; sizes?: Record<string, number> };

export function DeliveryFields({ companyId, people, warehouses, stocks, items, today, earliest, request, paper, employeeId, requireLinkedContract }: {
  companyId: string;
  people: Person[];
  warehouses: Warehouse[];
  stocks: StockOption[];
  items: Item[];
  today: string;
  // Data mais antiga aceita numa entrega do dia a dia; entregas antigas vão por "Registrar entregas anteriores".
  earliest?: string;
  /** needsSize: pedido antigo, aberto antes de o item ter tamanhos — o responsável escolhe o tamanho. */
  request?: { name: string; equipment: string; caExpiredOn?: string | null; quantity: number; unitId: string; minDate: string; needsSize?: boolean;
    itemReturn?: { equipment: string; earliest: string; recordedDate?: string; exception?: string; reusable?: boolean; reusableNote?: string } };
  paper: boolean;
  employeeId: string;
  requireLinkedContract: boolean;
}) {
  const [person, setPerson] = useState(employeeId || (people.length === 1 ? people[0].id : ""));
  const [selectedWarehouse, setWarehouse] = useState("");
  const [selectedItem, setItem] = useState("");
  const [selectedSize, setSize] = useState<string | null>(null);
  const [originalDate, setOriginalDate] = useState("");
  // Mantido entre registros de "Salvar e continuar", como a data, para lançar várias fichas do mesmo contrato.
  const [paperContract, setPaperContract] = useState("");
  const [deliveryDate, setDeliveryDate] = useState(today);
  const [withoutReturn, setWithoutReturn] = useState(false);
  const personFieldId = useId();
  const warehouseFieldId = useId();
  const itemFieldId = useId();
  const recipient = people.find(({ id }) => id === person);
  const unit = request?.unitId ?? recipient?.unitId;
  const unitWarehouses = warehouses.filter(({ unitId, id }) => recipient && (requireLinkedContract || recipient.contractLinks.length)
    ? recipient.contractId === id || recipient.contractLinks.some(({ warehouseId }) => warehouseId === id)
    : unitId === unit);
  const warehouseBalances = new Map(stocks.map(({ warehouseId, quantity }) => [warehouseId, quantity]));
  const defaultWarehouses = request ? unitWarehouses.filter(({ id }) => (warehouseBalances.get(id) ?? 0) >= request.quantity) : unitWarehouses;
  const preferredWarehouse = defaultWarehouses.find(({ id }) => id === recipient?.contractId)?.id;
  const warehouse = selectedWarehouse || preferredWarehouse || (defaultWarehouses.length === 1 ? defaultWarehouses[0].id : "");
  const warehouseStock = stocks.filter(({ warehouseId }) => warehouseId === warehouse);
  const itemOptions = warehouseStock.map(({ item }) => item);
  const itemId = selectedItem || (itemOptions.length === 1 ? itemOptions[0].id : "");
  const chosenStock = warehouseStock.find(({ item }) => item.id === itemId);
  // Item com tamanho: escolhe o tamanho (vem a medida do colaborador, se houver saldo dela) e o saldo passa a ser o do tamanho.
  const sizeOptions = chosenStock?.item.sizeGrid ? Object.entries(chosenStock.sizes ?? {}).filter(([, quantity]) => quantity > 0)
    .sort(([a], [b]) => sizeRank(chosenStock.item.sizeGrid, a) - sizeRank(chosenStock.item.sizeGrid, b)) : [];
  const personSize = employeeSizeFor(chosenStock?.item.sizeGrid, recipient);
  const size = selectedSize ?? (sizeOptions.some(([value]) => value === personSize) ? personSize : sizeOptions.length === 1 ? sizeOptions[0][0] : "");
  const quantityAvailable = chosenStock?.item.sizeGrid ? (size ? chosenStock.sizes?.[size] : undefined) : chosenStock?.quantity;
  // CA vencido: a entrega é permitida (estoque comprado enquanto o CA valia), mas com aviso.
  const caExpiredOn = request ? request.caExpiredOn : warehouseStock.find(({ item }) => item.id === itemId)?.item.caExpiredOn;
  const caWarning = caExpiredOn && <p className="feedback warning" role="note">
    <strong>CA vencido em {caExpiredOn}.</strong> Só entregue unidades compradas enquanto o CA estava válido; se não for o caso, entregue outro modelo com CA válido.
  </p>;
  const emptyWarehouse = Boolean(warehouse && !request && !warehouseStock.length);
  const minDelivery = paper ? undefined : [request?.minDate, earliest].filter(Boolean).sort().at(-1);

  return <>
    {request ? (
      <dl className="delivery-summary">
        <div><dt>Colaborador</dt><dd>{request.name}</dd></div>
        <div><dt>Item</dt><dd>{request.equipment}</dd></div>
        <div><dt>Quantidade</dt><dd>{request.quantity}</dd></div>
      </dl>
    ) : (
      <div className="field">
        <label htmlFor={personFieldId}>Colaborador</label>
        <select id={personFieldId} name="employee" value={person} onChange={(event) => { setPerson(event.target.value); setWarehouse(""); setItem(""); setSize(null); }} required>
          <option value="">Selecione o colaborador</option>
          {people.map(({ id, name, unit }) => <option value={id} key={id}>{name} · {unit.name}</option>)}
        </select>
      </div>
    )}
    {!paper && <div className="field">
      <label htmlFor={warehouseFieldId}>{contractNumberLabel}</label>
      <select id={warehouseFieldId} name="warehouse" value={warehouse} onChange={(event) => { setWarehouse(event.target.value); setItem(""); setSize(null); }}
        aria-describedby={emptyWarehouse ? warehouseFieldId + "-help" : undefined} required disabled={!unit}>
        <option value="" disabled>{!unit ? "Selecione primeiro o colaborador" : unitWarehouses.length ? "Selecione o contrato" : "Nenhum contrato ativo nesta unidade"}</option>
        {unitWarehouses.map((entry) => <option value={entry.id} key={entry.id}
          disabled={request ? (warehouseBalances.get(entry.id) ?? 0) < request.quantity : false}>
          {stockContractLabel(entry)}{request && ` · Saldo ${warehouseBalances.get(entry.id) ?? 0}`}
        </option>)}
      </select>
      {emptyWarehouse && <small id={warehouseFieldId + "-help"}>Registre uma entrada para disponibilizar itens neste contrato.</small>}
    </div>}
    {paper && <label className="field">{contractNumberLabel}<input name="contractNumber" maxLength={120} required
        value={paperContract} onChange={(event) => setPaperContract(event.target.value)} />
      <small>Informe o número de um contrato cadastrado, mesmo que já esteja encerrado.</small></label>}
    {paper ? <EquipmentPicker companyId={companyId} items={items} /> : !request && <div className="field">
      <label htmlFor={itemFieldId}>Item</label>
      <select id={itemFieldId} name="equipment" value={itemId} onChange={(event) => { setItem(event.target.value); setSize(null); }}
        aria-describedby={quantityAvailable === undefined ? undefined : itemFieldId + "-help"} required disabled={!warehouse}>
        <option value="" disabled>{!warehouse ? "Selecione primeiro o contrato" : itemOptions.length ? "Selecione o EPI ou uniforme" : "Nenhum item disponível"}</option>
        {itemOptions.map(({ id, name, certificate }) => <option value={id} key={id}>{name}{certificate ? ` · CA ${certificate}` : ""}</option>)}
      </select>
      {quantityAvailable !== undefined && !chosenStock?.item.sizeGrid && <small id={itemFieldId + "-help"}>Saldo disponível neste contrato: {quantityAvailable} un.</small>}
    </div>}
    {!paper && (!request || request.needsSize) && chosenStock?.item.sizeGrid && <label className="field">Tamanho
      <select name="size" value={size} onChange={(event) => setSize(event.target.value)} required>
        <option value="" disabled>{sizeOptions.length ? "Selecione o tamanho" : "Nenhum tamanho com saldo"}</option>
        {sizeOptions.map(([value, quantity]) => <option key={value} value={value}>{value} · {quantity} un.</option>)}
      </select>
      {!(personSize && size && size !== personSize) && <small>{personSize ? sizeOptions.some(([value]) => value === personSize) ? `Medida do colaborador: ${personSize}.` :
        `Medida do colaborador: ${personSize} — sem saldo deste tamanho no contrato.` : "O colaborador ainda não informou esta medida."}</small>}
    </label>}
    {!paper && personSize && size && size !== personSize && <p className="feedback warning" role="note">
      <strong>O colaborador veste {personSize}.</strong> Você escolheu {size}: confira antes de entregar.
    </p>}
    {paper && <ItemSizeSelect grids={Object.fromEntries(items.flatMap(({ id, sizeGrid }) => sizeGrid ? [[id, sizeGrid]] : []))}
      person={recipient} hint={recipient ? "Vem a medida do colaborador, quando informada." : undefined} />}
    {!paper && caWarning}
    <div className="form-grid">
      {!request && <label className="field">Quantidade<input name="quantity" type="number" min={1}
        max={Math.min(quantityAvailable ?? 1_000_000, 1_000_000)} defaultValue={1} required /></label>}
      <label className="field">Data da entrega<input name="deliveredAt" type="date"
        {...(paper ? { value: originalDate, onChange: (event) => setOriginalDate(event.target.value) } :
          request?.itemReturn ? { value: deliveryDate, onChange: (event) => setDeliveryDate(event.target.value) } : { defaultValue: today })}
        min={paper ? request?.minDate : minDelivery} max={today} required />
        {!paper && earliest && <small>Até {deliveryMaxPastDays} dias atrás. Entregas mais antigas: use "Registrar entregas anteriores".</small>}</label>
    </div>
    {request?.itemReturn && <fieldset className="inline-item-fields">
      <legend>Devolução do item antigo</legend>
      <p>{request.itemReturn.equipment} · {request.quantity} un.</p>
      {request.itemReturn.recordedDate ? <p>Recebido em <time dateTime={request.itemReturn.recordedDate}>
        {request.itemReturn.recordedDate.split("-").reverse().join("/")}</time>.</p> :
        request.itemReturn.exception ? <p>Troca sem devolução. {request.itemReturn.exception}</p> : <>
          <label className="check"><input type="checkbox" name="withoutReturn" checked={withoutReturn}
            onChange={(event) => setWithoutReturn(event.target.checked)} />Item antigo indisponível para devolução</label>
          {withoutReturn ? <label className="field">Justificativa da troca sem devolução
            <textarea name="returnException" maxLength={500} rows={2} required />
          </label> : <label className="field">Data da devolução
            <input name="returnedAt" type="date" min={request.itemReturn.earliest} max={deliveryDate || today} required />
            <small>Preencha após receber o item antigo.</small>
          </label>}
          {!withoutReturn && <fieldset className="inline-item-fields">
            <legend>Condição avaliada do item antigo</legend>
            <label className="check"><input type="radio" name="returnCondition" value="descarte" required /> Descarte</label>
            <label className="check"><input type="radio" name="returnCondition" value="apto" required disabled={!request.itemReturn.reusable} />
              Apto para reutilização (avaliado e autorizado; volta ao lote de origem)</label>
            {!request.itemReturn.reusable && <small>{request.itemReturn.reusableNote ?? "O retorno ao estoque não está disponível: o lote original não foi identificado, está vencido ou bloqueado, o item foi retirado de uso ou o contrato está encerrado."}</small>}
          </fieldset>}
        </>}
    </fieldset>}
    <DeliveryProofField />
  </>;
}
