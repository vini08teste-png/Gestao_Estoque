"use client";

import { useState, type ReactNode } from "react";
import { Icon } from "@/components/icon";

// Filtros secundários de uma barra .filter-bar. No computador ficam sempre visíveis, na mesma grade dos
// outros campos; no celular ficam recolhidos atrás de "Mais filtros" para a lista aparecer sem rolar a tela.
export function MoreFilters({ children, active = 0 }: { children: ReactNode; active?: number }) {
  const [open, setOpen] = useState(active > 0);
  return <>
    <button type="button" className="filter-more-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
      Mais filtros{active > 0 && <span className="badge">{active}</span>}<Icon name="expand_more" />
    </button>
    <div className="filter-more" data-open={open ? "" : undefined}>{children}</div>
  </>;
}
