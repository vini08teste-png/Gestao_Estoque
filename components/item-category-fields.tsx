"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ItemCategory } from "@/generated/prisma/enums";
import { measureUnits } from "@/lib/measure-units";
import { sizeGridKeys, sizeGrids } from "@/lib/sizes";

type Certificate = { name: string; manufacturer: string; reference: string; expires: string; status: string };
const displayDay = (value: string) => value.split("-").reverse().join("/");
/** CA: só números (aceita colar "CA 12.345", que vira "12345"). */
const caDigits = (value: string) => value.replace(/\D/g, "").slice(0, 10);
const todayInput = () => new Intl.DateTimeFormat("fr-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

export function ItemCategoryFields({ companyId, initial, certificate, expires, name, makerModel, measureUnit = "UN", reusable = false,
  itemId, takenCertificates = [], sizeGrid = "" }: {
  companyId: string;
  initial: ItemCategory;
  certificate?: string;
  expires?: string;
  name?: string;
  makerModel?: string;
  measureUnit?: string;
  /** EPI que pode voltar ao estoque quando devolvido (ex.: capacete). */
  reusable?: boolean;
  /** Item em edição (não conta como CA repetido). */
  itemId?: string;
  /** CAs já usados por outros itens, para avisar repetição. */
  takenCertificates?: { id: string; name: string; certificate: string }[];
  /** Grade de tamanhos do item ("" = sem tamanho). */
  sizeGrid?: string;
}) {
  const [category, setCategory] = useState(initial);
  const [caValue, setCaValue] = useState(certificate ?? "");
  const [expiryValue, setExpiryValue] = useState(expires ?? "");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [lookup, setLookup] = useState<{ exportedOn: string; results: Certificate[] }>();
  const [applied, setApplied] = useState(false);
  const requestId = useRef(0);
  const suggestions = useRef(new Map<HTMLInputElement, string>());
  const fieldId = useId();
  const caInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const makerInput = useRef<HTMLInputElement>(null);
  const expiryInput = useRef<HTMLInputElement>(null);

  function resetLookup() {
    requestId.current++;
    setMessage("");
    setLookup(undefined);
    setPending(false);
    setApplied(false);
  }

  function changeCertificate() {
    for (const [input, value] of suggestions.current) {
      if (input.value === value) input.value = "";
    }
    suggestions.current.clear();
    resetLookup();
  }

  useEffect(() => {
    const form = nameInput.current?.form;
    const reset = () => { suggestions.current.clear(); resetLookup(); };
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, []);

  function useCertificate(entry: Certificate, overwrite = false) {
    const maker = [entry.manufacturer, entry.reference].filter(Boolean).join(" · ");
    const values = [
      [nameInput.current, entry.name.toLocaleUpperCase("pt-BR")], [makerInput.current, maker.length <= 120 ? maker : entry.manufacturer],
      [expiryInput.current, entry.expires],
    ] as const;
    for (const [input, value] of values) {
      if (input && value && value.length <= 120 && (overwrite || !input.value.trim())) {
        input.value = value;
        suggestions.current.set(input, value);
      }
    }
    setExpiryValue(expiryInput.current?.value ?? "");
    setApplied(true);
  }

  async function consult() {
    const ca = caInput.current?.value.trim() ?? "";
    if (!/^\d{1,10}$/.test(ca) || !Number(ca)) {
      resetLookup();
      setMessage("Informe um número de CA válido.");
      caInput.current?.focus();
      return;
    }
    const id = ++requestId.current;
    setPending(true);
    setLookup(undefined);
    setMessage("");
    setApplied(false);
    try {
      const response = await fetch("/api/ca-catalogo?" + new URLSearchParams({ empresa: companyId, ca }), { cache: "no-store" });
      const result = await response.json();
      if (id !== requestId.current) return;
      if (!response.ok) {
        setMessage(result.error);
        return;
      }
      setLookup(result);
      if (result.results.length === 1) useCertificate(result.results[0]);
    } catch {
      if (id === requestId.current) setMessage("Não foi possível consultar a base. Você pode preencher o cadastro manualmente.");
    } finally {
      if (id === requestId.current) setPending(false);
    }
  }

  const repeated = caValue ? takenCertificates.find((other) => other.id !== itemId && caDigits(other.certificate) === caValue) : undefined;

  return <>
    <label className="field">Tipo de item
      <select name="category" value={category} onChange={(event) => { changeCertificate(); setCategory(event.target.value as ItemCategory); }}>
        <option value="EPI">EPI</option>
        <option value="UNIFORM">Uniforme</option>
      </select>
    </label>
    {category === "EPI" && <>
      <div className="field">
        <label htmlFor={fieldId}>CA</label>
        <div className="ca-catalog-control">
          <input id={fieldId} ref={caInput} name="certificate" defaultValue={certificate} maxLength={20}
            inputMode="numeric" pattern="[0-9]{1,10}" title="Somente números (até 10 dígitos)" aria-describedby={`${fieldId}-ca-help`}
            onChange={(event) => { setCaValue(caDigits(event.target.value)); changeCertificate(); }}
            onBlur={({ currentTarget }) => { currentTarget.value = caDigits(currentTarget.value); }} required />
          <button type="button" className="button" disabled={pending} onClick={consult}>{pending ? "Consultando…" : "Consultar CA"}</button>
        </div>
        <small id={`${fieldId}-ca-help`}>Somente números. Se colar &quot;CA 12.345&quot;, fica &quot;12345&quot;.</small>
      </div>
      {message && <p className="feedback error ca-catalog-results" role="alert">{message}</p>}
      {lookup && <div className="ca-catalog-results">
        <p role="status">Base de {displayDay(lookup.exportedOn)}. {applied ? "Confira os campos antes de salvar." :
          "Há mais de uma opção para este CA. Escolha a que corresponde ao equipamento."}</p>
        <ul>
          {lookup.results.map((entry, index) => <li key={index}>
            <strong>{entry.name}</strong>
            <p>{entry.manufacturer}{entry.reference && ` · ${entry.reference}`}</p>
            <p>{entry.status} · Validade do CA {displayDay(entry.expires)}</p>
            <button type="button" className="text-action" onClick={() => useCertificate(entry, true)}>Usar estes dados</button>
          </li>)}
        </ul>
      </div>}
      <label className="field">Validade do CA<input ref={expiryInput} name="caExpiresAt" type="date" defaultValue={expires} required
        onChange={(event) => setExpiryValue(event.target.value)} /></label>
      {/* Avisos (não bloqueiam o cadastro): CA vencido e CA já usado em outro item. */}
      {expiryValue && expiryValue < todayInput() && <p className="feedback warning item-rule-note" role="note">
        <strong>CA vencido em {displayDay(expiryValue)}.</strong> O colaborador não poderá pedir este item e não será possível registrar entrada no estoque.
      </p>}
      {repeated && <p className="feedback warning item-rule-note" role="note">
        <strong>O CA {caValue} já está no item {repeated.name}.</strong> Confira se não é o mesmo item cadastrado duas vezes.
      </p>}
      <label className="check item-rule-note"><input type="checkbox" name="reusable" defaultChecked={reusable} />
        Pode voltar ao estoque quando devolvido (ex.: capacete, cinto). EPI de uso individual, como protetor auricular e luva, não volta.</label>
    </>}
    <label className="field">Nome do item<input ref={nameInput} name="name" defaultValue={name} maxLength={120} required
      onBlur={({ currentTarget }) => { currentTarget.value = currentTarget.value.toLocaleUpperCase("pt-BR"); }} /></label>
    <label className="field">Fabricante e modelo<input ref={makerInput} name="makerModel" defaultValue={makerModel} maxLength={120} required /></label>
    <label className="field">Unidade de medida<select name="measureUnit" defaultValue={measureUnit}>
      {Object.entries(measureUnits).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    <label className="field">Tamanhos<select name="sizeGrid" defaultValue={sizeGrid} aria-describedby={`${fieldId}-size-help`}>
      <option value="">Sem tamanho</option>
      {sizeGridKeys.map((grid) => <option key={grid} value={grid}>{sizeGrids[grid].label}: {sizeGrids[grid].sizes[0]} a {sizeGrids[grid].sizes.at(-1)}</option>)}
    </select><small id={`${fieldId}-size-help`}>Com tamanho, o estoque, os pedidos e as entregas ficam separados por tamanho.</small></label>
  </>;
}
