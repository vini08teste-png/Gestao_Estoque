"use client";

import Link from "next/link";
import type { SyntheticEvent } from "react";
import { Icon } from "@/components/icon";

function positionLabel(event: SyntheticEvent<HTMLAnchorElement>) {
  const link = event.currentTarget;
  const { top, height } = link.getBoundingClientRect();
  link.style.setProperty("--nav-label-top", `${top + height / 2}px`);
}

export function WorkspaceNavLink({ href, active, icon, label, pending }: {
  href: string; active: boolean; icon: string; label: string;
  pending?: { count: number; label: string };
}) {
  return <Link href={href} aria-current={active ? "page" : undefined}
    onMouseEnter={positionLabel} onFocus={positionLabel}>
    <Icon name={icon} /><span className="nav-label">{label}</span>
    {pending && pending.count > 0 && <span className="nav-count">
      <span aria-hidden="true">{pending.count > 99 ? "99+" : pending.count}</span><span className="sr-only">{pending.count} {pending.label}</span>
    </span>}
  </Link>;
}
