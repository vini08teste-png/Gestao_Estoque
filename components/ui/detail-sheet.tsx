"use client";

import { useId, useRef, type ReactNode } from "react";

export function DetailSheet({ label, caption, children }: { label: string; caption?: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();

  return <>
    <button className="button" type="button" onClick={() => dialog.current?.showModal()}>{label}</button>
    <dialog ref={dialog} aria-labelledby={title} className="panel ui-dialog ui-dialog-sheet">
      <header className="ui-dialog-heading"><h2 id={title}>{label}</h2>{caption && <p>{caption}</p>}</header>
      <div className="ui-dialog-content">{children}</div>
      <footer className="ui-dialog-footer">
        <button className="button" type="button" onClick={() => dialog.current?.close()}>Fechar</button>
      </footer>
    </dialog>
  </>;
}
