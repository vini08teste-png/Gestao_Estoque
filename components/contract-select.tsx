"use client";

import { useId, useMemo, useRef, useState } from "react";

/** Com até essa quantidade, um menu comum resolve. Acima, vira um campo de busca. */
const plainUpTo = 40;
const maxShown = 50;
const normalize = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("pt-BR");

/**
 * Escolha de um contrato. Poucos contratos: menu comum. Centenas ou milhares: digita parte do número
 * (ou da unidade) e escolhe na lista. O valor vai no formulário pelo campo oculto `name`.
 */
export function ContractSelect({ name, label, options, selected, placeholder, submitOnChoose = false, hideLabel = false }: {
  name: string; label: string; options: [string, string][]; selected: string; placeholder: string;
  submitOnChoose?: boolean; hideLabel?: boolean;
}) {
  const listId = useId();
  const hidden = useRef<HTMLInputElement>(null);
  const current = options.find(([id]) => id === selected);
  const [value, setValue] = useState(current?.[0] ?? "");
  const [text, setText] = useState(current?.[1] ?? "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const needle = normalize(text.trim());
  const matches = useMemo(() => (needle && text !== options.find(([id]) => id === value)?.[1]
    ? options.filter(([, display]) => normalize(display).includes(needle)) : options), [needle, options, text, value]);
  const caption = hideLabel ? <span className="sr-only">{label}</span> : label;

  if (options.length <= plainUpTo) return <label className={hideLabel ? undefined : "field"}>{caption}
    <select name={name} defaultValue={selected} aria-label={hideLabel ? label : undefined}>
      <option value="">{placeholder}</option>
      {options.map(([id, display]) => <option key={id} value={id}>{display}</option>)}
    </select></label>;

  const choose = (id: string, display: string) => {
    setValue(id); setText(display); setOpen(false);
    if (hidden.current) hidden.current.value = id;
    if (submitOnChoose) queueMicrotask(() => hidden.current?.form?.requestSubmit());
  };
  const shown = matches.slice(0, maxShown);

  return <div className={`contract-select${hideLabel ? "" : " field"}`}>
    <label htmlFor={`${listId}-input`} className={hideLabel ? "sr-only" : undefined}>{label}</label>
    <input ref={hidden} type="hidden" name={name} value={value} />
    <input id={`${listId}-input`} type="search" role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
      autoComplete="off" placeholder={`${placeholder} · digite para buscar`} value={text}
      onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
      onChange={(event) => {
        setText(event.target.value); setOpen(true); setActive(0);
        if (!event.target.value) choose("", "");
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive((index) => Math.min(index + 1, shown.length - 1)); }
        if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); }
        if (event.key === "Enter" && open && shown[active]) { event.preventDefault(); choose(...shown[active]); }
        if (event.key === "Escape") setOpen(false);
      }} />
    {open && <ul className="contract-select-list" id={listId} role="listbox" aria-label={label}>
      <li role="option" aria-selected={!value} onMouseDown={(event) => { event.preventDefault(); choose("", ""); }}>{placeholder}</li>
      {shown.map(([id, display], index) => <li key={id} role="option" aria-selected={id === value} data-active={index === active || undefined}
        onMouseDown={(event) => { event.preventDefault(); choose(id, display); }}>{display}</li>)}
      {!matches.length && <li className="contract-select-empty" aria-disabled="true">Nenhum contrato encontrado.</li>}
      {matches.length > maxShown && <li className="contract-select-empty" aria-disabled="true">
        Mostrando {maxShown} de {matches.length}. Digite mais para refinar.</li>}
    </ul>}
  </div>;
}
