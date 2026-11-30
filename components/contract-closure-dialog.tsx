"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, type ReactNode } from "react";

export function ContractClosureDialog({ back, contract, children }: { back: string; contract: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const router = useRouter();
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);
  return <dialog ref={dialog} className="panel ui-dialog contract-closure-dialog" aria-labelledby={title}
    onClose={() => router.replace(back)}>
    <header className="ui-dialog-heading"><h2 id={title}>Encerrar contrato</h2><p>{contract}</p></header>
    <div className="ui-dialog-content">{children}</div>
    <footer className="ui-dialog-footer"><Link className="button" href={back} replace>Voltar ao estoque</Link></footer>
  </dialog>;
}
