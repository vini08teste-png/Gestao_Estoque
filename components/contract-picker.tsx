"use client";

import { useMemo, useState } from "react";

type Unit = { id: string; name: string };
type Contract = { id: string; contractNumber: string; unitId: string };

/** Até aqui, tudo aparece aberto (como uma lista simples). Acima, as unidades começam recolhidas. */
const openAllUpTo = 40;
/** Limite de contratos desenhados de uma vez numa busca: com milhares, peça para refinar. */
const maxShown = 300;

const normalize = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("pt-BR");
const byNumber = (a: Contract, b: Contract) => a.contractNumber.localeCompare(b.contractNumber, "pt-BR", { numeric: true });

/**
 * Seleção de contratos que funciona com centenas ou milhares de contratos:
 * busca por contrato ou unidade, unidades recolhidas com contagem e "Marcar todos", e os marcados sempre à vista.
 * Os marcados vão no formulário como campos ocultos "contracts".
 */
export function ContractPicker({ units, contracts, selected, onChange }: {
  units: Unit[]; contracts: Contract[]; selected: string[]; onChange: (ids: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const chosen = useMemo(() => new Set(selected), [selected]);
  // Agrupamento manual (sem Map.groupBy) para funcionar em celulares mais antigos.
  const byUnit = useMemo(() => {
    const groups = new Map<string, Contract[]>();
    for (const contract of [...contracts].sort(byNumber)) groups.set(contract.unitId, [...(groups.get(contract.unitId) ?? []), contract]);
    return groups;
  }, [contracts]);
  const unitName = useMemo(() => new Map(units.map(({ id, name }) => [id, name])), [units]);
  const contractById = useMemo(() => new Map(contracts.map((contract) => [contract.id, contract])), [contracts]);
  const needle = normalize(search.trim());
  const small = contracts.length <= openAllUpTo;

  const visible = units.filter(({ id }) => byUnit.has(id)).map((unit) => {
    const all = byUnit.get(unit.id)!;
    const unitMatches = needle && normalize(unit.name).includes(needle);
    const matches = !needle || unitMatches ? all : all.filter(({ contractNumber }) => normalize(contractNumber).includes(needle));
    return { unit, all, matches, marked: all.filter(({ id }) => chosen.has(id)).length };
  }).filter(({ matches }) => matches.length > 0);
  const matchCount = visible.reduce((sum, { matches }) => sum + matches.length, 0);
  let budget = maxShown;

  const toggle = (id: string, on: boolean) => onChange(on ? [...new Set([...selected, id])] : selected.filter((value) => value !== id));
  const setMany = (ids: string[], on: boolean) => {
    const set = new Set(selected);
    for (const id of ids) if (on) set.add(id); else set.delete(id);
    onChange([...set]);
  };
  const flip = (id: string) => setOpen((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const marked = selected.map((id) => contractById.get(id)).filter((contract): contract is Contract => Boolean(contract)).sort(byNumber);

  return <div className="contract-picker">
    {selected.map((id) => <input key={id} type="hidden" name="contracts" value={id} />)}
    {marked.length > 0 && <div className="picker-chips" aria-label="Contratos marcados">
      {marked.map((contract) => <button type="button" className="picker-chip" key={contract.id}
        aria-label={`Tirar ${contract.contractNumber}`} title={unitName.get(contract.unitId)} onClick={() => toggle(contract.id, false)}>
        {contract.contractNumber}<span aria-hidden="true">×</span></button>)}
      <button type="button" className="text-action" onClick={() => onChange([])}>Limpar</button>
    </div>}
    <label className="field picker-search">Buscar contrato ou unidade
      <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Ex.: L02 ou Parauapebas" autoComplete="off" />
    </label>
    {needle && <p className="picker-note" role="status">{matchCount ? `${matchCount === 1 ? "1 contrato encontrado" : `${matchCount} contratos encontrados`}` +
      (matchCount > maxShown ? `. Mostrando ${maxShown}; refine a busca.` : ".") : "Nenhum contrato encontrado."}</p>}
    <div className="picker-units">{visible.map(({ unit, all, matches, marked: count }) => {
      const expanded = small || Boolean(needle) || open.has(unit.id);
      const shown = expanded ? matches.slice(0, Math.max(budget, 0)) : [];
      budget -= shown.length;
      const allMarked = matches.every(({ id }) => chosen.has(id));
      return <section className="picker-unit" key={unit.id} aria-label={unit.name}>
        <div className="picker-unit-head">
          {small ? <strong>{unit.name}</strong> :
            <button type="button" className="picker-unit-toggle" aria-expanded={expanded} onClick={() => flip(unit.id)} disabled={Boolean(needle)}>
              <strong>{unit.name}</strong></button>}
          <small>{all.length === 1 ? "1 contrato" : `${all.length} contratos`}{count ? ` · ${count} ${count === 1 ? "marcado" : "marcados"}` : ""}</small>
          {matches.length > 1 && <button type="button" className="text-action" onClick={() => setMany(matches.map(({ id }) => id), !allMarked)}>
            {allMarked ? "Desmarcar todos" : needle && matches.length < all.length ? `Marcar os ${matches.length} encontrados` : "Marcar todos"}</button>}
        </div>
        {shown.length > 0 && <div className="picker-contracts">{shown.map((contract) => <label className="check" key={contract.id}>
          <input type="checkbox" checked={chosen.has(contract.id)} onChange={(event) => toggle(contract.id, event.target.checked)} /> {contract.contractNumber}
        </label>)}</div>}
      </section>;
    })}</div>
  </div>;
}
