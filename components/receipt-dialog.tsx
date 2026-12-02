"use client";

import { useActionState, useId, useRef, useState, type ReactNode } from "react";
import type { FormResult } from "@/lib/forms";

type ReceiptItem = { deliveryId: string; description: string; quantity: number; certificate: string | null; date: string };

/** Janela do termo vigente: o colaborador lê o termo e os itens e assina o aceite eletrônico de uma ou várias entregas. */
export function ReceiptDialog({ action, fingerprint, title, consent, content, version, logo, employee, items, label }: {
  action: (state: FormResult, data: FormData) => Promise<FormResult>;
  fingerprint: string; title: string; consent: string; content: string; version: string; logo: ReactNode;
  employee: { name: string; registration: string };
  items: ReceiptItem[];
  label?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [accepted, setAccepted] = useState(false);
  const [result, submit, pending] = useActionState(action, {});
  return <>
    <button type="button" className="button primary" onClick={() => dialog.current?.showModal()}>{label ?? "Confirmar recebimento"}</button>
    <dialog ref={dialog} className="ui-dialog receipt-dialog panel" aria-labelledby={headingId}
      onClose={() => setAccepted(false)} onCancel={(event) => { if (pending) event.preventDefault(); }}>
      <form action={submit}>
        <header className="ui-dialog-heading receipt-dialog-heading">{logo}<div><h2 id={headingId}>{title}</h2>
          <p>{employee.name} · Matrícula {employee.registration} · Termo {version}</p></div></header>
        <div className="ui-dialog-content receipt-dialog-content" tabIndex={0}>
          <p className="receipt-term-text">{content}</p>
          <h3>{items.length === 1 ? "Equipamento desta entrega" : `Equipamentos destas ${items.length} entregas`}</h3>
          <table className="receipt-items">
            <thead><tr><th scope="col">Descrição</th><th scope="col">Qtd.</th><th scope="col">CA</th><th scope="col">Entrega</th></tr></thead>
            <tbody>{items.map((item) => <tr key={item.deliveryId}>
              <td>{item.description}</td><td>{item.quantity}</td><td>{item.certificate ?? "—"}</td><td>{item.date}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <footer className="ui-dialog-footer receipt-dialog-footer">
          <input type="hidden" name="receiptPreview" value={fingerprint} />
          <label className="check"><input type="checkbox" name="acceptReceipt" checked={accepted} required
            onChange={(event) => setAccepted(event.target.checked)} />{consent}</label>
          {result.error && <p className="feedback error" role="alert">{result.error}</p>}
          <div className="operation-actions">
            <button type="button" className="button" disabled={pending} onClick={() => dialog.current?.close()}>Cancelar</button>
            <button className="button primary" type="submit" disabled={!accepted || pending}>
              {pending ? "Confirmando…" : "Assinar e confirmar recebimento"}
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  </>;
}
