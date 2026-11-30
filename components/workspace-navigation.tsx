"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/icon";

export function WorkspaceNavGroup({ label, collapsible, active, children }: {
  label: string; collapsible?: boolean; active: boolean; children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(active);
  if (!collapsible) return <div className="nav-group">
    <p className="nav-group-label">{label}</p><div className="nav-group-links">{children}</div>
  </div>;

  return <div className="nav-group" data-collapsed={!open}>
    <button className="nav-group-label nav-group-toggle" type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      {label}<Icon name="expand_more" />
    </button>
    <div className="nav-group-links" id={id}>{children}</div>
  </div>;
}

export function WorkspaceMobileMenu({ brand, children, profile = false, current = false }: {
  brand: ReactNode; children: ReactNode; profile?: boolean; current?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 741px)");
    const closeOnDesktop = () => { if (desktop.matches) dialog.current?.close(); };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  function showMenu() {
    dialog.current?.showModal();
    setOpen(true);
  }

  return <>
    <button ref={trigger} className={profile ? "employee-nav-link" : "mobile-menu-trigger button"} type="button" aria-controls="epi-mobile-menu"
      aria-expanded={open} aria-haspopup="dialog" aria-current={current ? "page" : undefined} aria-label={profile ? "Perfil" : "Abrir menu"} onClick={showMenu}>
      {profile ? <><Icon name="manage_accounts" /><span>Perfil</span></> : <span className="mobile-menu-lines" aria-hidden="true" />}
    </button>
    <dialog ref={dialog} id="epi-mobile-menu" className="mobile-menu-drawer" aria-label={profile ? "Perfil" : "Menu principal"}
      onClose={() => { setOpen(false); trigger.current?.focus(); }} onClick={(event) => {
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey &&
            event.target instanceof Element && event.target.closest("a[href]")) dialog.current?.close();
      }}>
      <div className="mobile-menu-heading">
        {brand}<button className="button" type="button" autoFocus aria-label={profile ? "Fechar perfil" : "Fechar menu"} onClick={() => dialog.current?.close()}>×</button>
      </div>
      {children}
    </dialog>
  </>;
}
