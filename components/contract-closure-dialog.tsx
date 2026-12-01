"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, type ReactNode } from "react";

export function ContractClosureDialog({ back, contract, children, title = "Encerrar contrato", backLabel = "Voltar ao estoque" }: {
  back: string; contract: string; children: ReactNode; title?: string; backLabel?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const router = useRouter();
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);
  return <dialog ref={dialog} className="panel ui-dialog contract-closure-dialog" aria-labelledby={titleId}
    onClose={() => router.replace(back)}>
    <header className="ui-dialog-heading"><h2 id={titleId}>{title}</h2><p>{contract}</p></header>
    <div className="ui-dialog-content">{children}</div>
    <footer className="ui-dialog-footer"><Link className="button" href={back} replace>{backLabel}</Link></footer>
  </dialog>;
}
