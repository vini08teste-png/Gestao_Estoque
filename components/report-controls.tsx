"use client";

import type { ReactNode } from "react";

export function ReportTypeSelect({ selected, options, individual }: {
  selected: string; options: [string, string][]; individual: string;
}) {
  return <div className="field"><label htmlFor="report-type">Relatório</label><select id="report-type" name="tipo" defaultValue={selected}
    onChange={({ currentTarget }) => {
      // Ficha e "O que comprar" têm campos próprios (colaborador; sem datas): troca a tela na hora.
      if ([selected, currentTarget.value].some((value) => value === individual || value === "compras")) currentTarget.form?.requestSubmit();
    }}>
    {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
  </select></div>;
}

export function DashboardUnitSelect({ units, selected }: { units: { id: string; name: string }[]; selected: string }) {
  return <div className="unit-filter">
    <label htmlFor="dashboard-unit">Unidade</label>
    <select id="dashboard-unit" name="unidade" defaultValue={selected} onChange={({ currentTarget }) => currentTarget.form?.requestSubmit()}>
      <option value="">Todas as unidades</option>
      {units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
    </select>
    <noscript><button className="button" type="submit">Aplicar</button></noscript>
  </div>;
}

export function PrintReportActions() {
  return <div className="operation-actions">
    <button className="button" type="button" onClick={() => window.print()}>Imprimir ficha</button>
    <button className="button primary" type="button" onClick={() => window.print()}>Salvar em PDF</button>
  </div>;
}

/** Filtros do relatório: qualquer mudança (contrato, período, agrupar) aplica na hora. */
export function ReportFilterForm({ action, children }: { action: string; children: ReactNode }) {
  return <form action={action} className="report-bar-filters" onChange={({ currentTarget, target }) => {
    // Datas escolhidas à mão só aplicam no botão, para não recarregar a cada dígito.
    // Busca de contrato (muitos contratos): aplica ao escolher na lista, não a cada letra.
    if (target instanceof HTMLInputElement && (target.type === "date" || target.type === "search")) return;
    currentTarget.requestSubmit();
  }}>
    {children}
  </form>;
}

export function PrintLink() {
  return <button className="text-action" type="button" onClick={() => window.print()}>Imprimir</button>;
}
