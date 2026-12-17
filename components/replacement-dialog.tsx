"use client";

import { startTransition, useActionState, useId, useRef, useState } from "react";
import { ReplacementPhotoField } from "@/components/replacement-photo-field";
import { replacementReason } from "@/lib/equipment";
import type { FormResult } from "@/lib/forms";

/**
 * Sem "reasons": pedido de troca (itens já retirados de uso).
 * Com "reasons": a única ação do item em uso, "Retirar de uso". "Precisa de troca" é um dos motivos e envia o pedido de troca;
 * os demais retiram o item. Sem contratos para a troca (ou com troca já aberta), só os motivos de retirada aparecem.
 */
export function ReplacementDialog({ action, item, quantity, suggested, contracts, selected, reasons, sizes = [], size = "" }: {
  action: (state: FormResult, data: FormData) => Promise<FormResult>;
  item: string;
  /** Máximo de unidades (troca ou retirada). */
  quantity: number;
  /** Quantidade já preenchida (ex.: as unidades retiradas). Sem ela, o campo vem vazio, salvo quando só há 1 un. */
  suggested?: number;
  contracts: { id: string; name: string }[];
  selected: string;
  reasons?: { id: string; name: string }[];
  /** Item com tamanho: a troca pode vir em outro tamanho (ex.: a camisa ficou pequena). Começa no tamanho entregue. */
  sizes?: readonly string[];
  size?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [contractId, setContractId] = useState(selected);
  const [reason, setReason] = useState(reasons ? "" : replacementReason.id);
  const [result, submit, pending] = useActionState(action, {});
  const heading = reasons ? "Retirar de uso" : "Solicitar troca";
  const replacing = reason === replacementReason.id;
  // Nunca preencher com o total: o colaborador escolhe quantas unidades (com 1 un., já vem 1).
  const initial = suggested && suggested <= quantity ? suggested : quantity === 1 ? 1 : undefined;

  return <>
    <button type="button" className="button" onClick={() => dialog.current?.showModal()}>{heading}</button>
    <dialog ref={dialog} className="panel ui-dialog" aria-labelledby={title}
      onCancel={(event) => { if (pending) event.preventDefault(); }}>
      <form action={submit} onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        const data = new FormData(event.currentTarget);
        startTransition(() => submit(data));
      }}>
        <header className="ui-dialog-heading">
          <h2 id={title}>{heading}</h2>
          <p>{item}</p>
        </header>
        <div className="ui-dialog-content replacement-dialog-fields-stack">
          {reasons && <label className="field">Motivo
            <select name="retirementReason" required value={reason} onChange={(event) => setReason(event.target.value)}>
              <option value="">Selecione</option>
              {contracts.length > 0 && <option value={replacementReason.id}>{replacementReason.name}</option>}
              {reasons.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>}
          {replacing ? <>
            <div className="replacement-dialog-fields">
              <label className="field">Contrato
                {contracts.length === 1 ? <>
                  <input type="hidden" name="contract" value={contracts[0].id} />
                  <span className="replacement-contract">{contracts[0].name}</span>
                </> : <select name="contract" required value={contractId} onChange={(event) => setContractId(event.target.value)}>
                  <option value="">Selecione um contrato</option>
                  {contracts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                </select>}
                {contracts.length > 1 && contractId && <small>{contracts.find(({ id }) => id === contractId)?.name}</small>}
              </label>
              <label className="field">Quantidade
                <input name="quantity" type="number" min={1} max={quantity} defaultValue={initial} required inputMode="numeric" />
              </label>
              {sizes.length > 0 && <label className="field">Tamanho da troca
                <select name="size" defaultValue={sizes.includes(size) ? size : ""} required>
                  <option value="">Selecione</option>
                  {sizes.map((value) => <option key={value} value={value}>{value}{value === size ? " (o mesmo)" : ""}</option>)}
                </select>
              </label>}
            </div>
            <label className="field">Justificativa da troca
              <textarea name="reason" rows={2} maxLength={500} placeholder="Descreva o motivo ou anexe uma foto." />
            </label>
            <ReplacementPhotoField />
            <p className="replacement-dialog-note">Entregue o item antigo para descarte ao receber a substituição.</p>
          </> : reason && <>
            {quantity > 1 ? <label className="field">Quantidade a retirar
              <input name="quantity" type="number" min={1} max={quantity} defaultValue={initial} required inputMode="numeric" />
              <small>Você tem {quantity} un. em uso.</small>
            </label> : <input type="hidden" name="quantity" value={1} />}
            <label className="field">Justificativa da retirada
              <textarea name="note" rows={2} maxLength={500} required />
            </label>
            <ReplacementPhotoField name="retirementPhoto" label="Foto do item (opcional)" />
            <p className="replacement-dialog-note">As unidades retiradas saem da lista de itens em uso e ficam registradas no histórico.</p>
          </>}
        </div>
        <footer className="ui-dialog-footer">
          {result.error && <p className="feedback error" role="alert">{result.error}</p>}
          <div className="operation-actions">
            <button className="button" type="button" disabled={pending} onClick={() => dialog.current?.close()}>Cancelar</button>
            <button className="button primary" type="submit" disabled={pending}>
              {pending ? "Enviando…" : replacing ? "Enviar pedido de troca" : "Confirmar retirada"}</button>
          </div>
        </footer>
      </form>
    </dialog>
  </>;
}
