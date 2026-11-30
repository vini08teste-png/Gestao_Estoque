"use client";

import { startTransition, useActionState, useId, useRef, useState } from "react";
import { ReplacementPhotoField } from "@/components/replacement-photo-field";
import type { FormResult } from "@/lib/forms";

export function ReplacementDialog({ action, item, quantity, contracts, selected }: {
  action: (state: FormResult, data: FormData) => Promise<FormResult>;
  item: string;
  quantity: number;
  contracts: { id: string; name: string }[];
  selected: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [contractId, setContractId] = useState(selected);
  const [result, submit, pending] = useActionState(action, {});

  return <>
    <button type="button" className="button" onClick={() => dialog.current?.showModal()}>Solicitar troca</button>
    <dialog ref={dialog} className="panel replacement-dialog" aria-labelledby={title}
      onCancel={(event) => { if (pending) event.preventDefault(); }}>
      <form action={submit} onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        const data = new FormData(event.currentTarget);
        startTransition(() => submit(data));
      }}>
        <header className="replacement-dialog-heading">
          <h2 id={title}>Solicitar troca</h2>
          <p>{item}</p>
        </header>
        <div className="replacement-dialog-content">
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
              <input name="quantity" type="number" min={1} max={quantity} defaultValue={quantity} required />
            </label>
          </div>
          <label className="field">Justificativa da troca
            <textarea name="reason" rows={2} maxLength={500} placeholder="Descreva o motivo ou anexe uma foto." />
          </label>
          <ReplacementPhotoField />
          <p className="replacement-dialog-note">Entregue o item antigo para descarte ao receber a substituição.</p>
        </div>
        <footer className="replacement-dialog-footer">
          {result.error && <p className="feedback error" role="alert">{result.error}</p>}
          <div className="operation-actions">
            <button className="button" type="button" disabled={pending} onClick={() => dialog.current?.close()}>Cancelar</button>
            <button className="button primary" type="submit" disabled={pending}>{pending ? "Enviando…" : "Enviar pedido de troca"}</button>
          </div>
        </footer>
      </form>
    </dialog>
  </>;
}
