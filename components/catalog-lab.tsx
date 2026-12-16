"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ClipboardEvent } from "react";

type Certificate = { name: string; manufacturer: string; reference: string; expires: string; status: string };
type Origin = "busca" | "google" | "envio";
type Picture = { src: string; fallback?: string; origin: Origin };
type SearchResult = { image: string; thumbnail: string; title: string; source: string; page: string };
type Draft = { name: string; maker: string; expires: string; status: string };
type SavedItem = Draft & { id: string; companyId: string; ca: string; picture: Picture };

const storageKey = "epi.catalog-lab.items.v1";
const origins: Record<Origin, string> = { busca: "Busca automática", google: "Google + colar", envio: "Foto enviada" };
const emptyDraft: Draft = { name: "", maker: "", expires: "", status: "" };
const displayDay = (value: string) => value.split("-").reverse().join("/");
const validCa = (value: string) => /^\d{1,10}$/.test(value.trim()) && Number(value) > 0;
const today = () => new Date().toISOString().slice(0, 10);

/** Reduz a foto no navegador (lado maior de 640 px, JPEG) para caber no armazenamento local do teste. */
async function shrink(file: Blob) {
  if (!file.type.startsWith("image/")) throw new Error("Escolha um arquivo de imagem.");
  if (file.size > 15 * 1024 * 1024) throw new Error("A imagem passa de 15 MB.");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("O navegador não conseguiu preparar a imagem.");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.82);
}

/** Mostra a foto; se o endereço falhar, tenta a miniatura. Use com key={src} para recomeçar quando a foto mudar. */
function Photo({ picture, alt }: { picture?: Picture; alt: string }) {
  const [failed, setFailed] = useState(0);
  const src = !picture ? "" : failed === 0 ? picture.src : failed === 1 && picture.fallback ? picture.fallback : "";
  if (!src) return <div className="catalog-photo-empty">{picture ? "A imagem não carregou neste endereço." : "Sem foto"}</div>;
  return <img src={src} alt={alt} referrerPolicy="no-referrer" loading="lazy" onError={() => setFailed((value) => value + 1)} />;
}

function caBadge(item: Pick<Draft, "expires" | "status">) {
  const expired = item.expires && item.expires < today();
  return <span className={`badge ${expired || /vencid/i.test(item.status) ? "deadline-danger" : "active"}`}>
    {expired ? "CA vencido" : item.status || "CA sem situação"}</span>;
}

export function CatalogLab({ companies, items, provider }: {
  companies: { id: string; name: string }[];
  items: { companyId: string; id: string; name: string; ca: string }[];
  provider: string;
}) {
  const [companyId, setCompanyId] = useState(companies[0].id);
  const [ca, setCa] = useState("");
  const [lookup, setLookup] = useState<{ exportedOn: string; results: Certificate[] }>();
  const [consulting, setConsulting] = useState(false);
  const [message, setMessage] = useState("");
  const [draft, setDraft] = useState(emptyDraft);
  const [results, setResults] = useState<SearchResult[]>();
  const [searching, setSearching] = useState(false);
  const [searchMessage, setSearchMessage] = useState("");
  const [address, setAddress] = useState("");
  const [picture, setPicture] = useState<Picture>();
  const [pictureMessage, setPictureMessage] = useState("");
  const [saved, setSaved] = useState<SavedItem[]>([]);
  const [status, setStatus] = useState("");
  const requestId = useRef(0);
  const companyItems = items.filter((item) => item.companyId === companyId);
  // CA entre aspas para achar o número exato, mais o tipo do item (primeira palavra do nome, ex.: LUVA).
  // O nome oficial inteiro é longo e genérico: deixa a busca lenta e traz fotos piores.
  const kind = draft.name.split(/[^\p{L}\p{N}]+/u).find(Boolean) ?? "";
  const query = `"CA ${Number(ca) || ca.trim()}" ${kind}`.trim();
  const googleUrl = "https://www.google.com/search?" + new URLSearchParams({ tbm: "isch", q: query });
  const counts = saved.reduce((total, item) => ({ ...total, [item.picture.origin]: total[item.picture.origin] + 1 }), { busca: 0, google: 0, envio: 0 });

  useEffect(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      if (Array.isArray(stored)) setSaved(stored.filter((item) => item && typeof item.id === "string" && typeof item.picture?.src === "string").slice(0, 40));
    } catch { /* O navegador pode bloquear o armazenamento local; o teste segue sem histórico. */ }
  }, []);

  function persist(next: SavedItem[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setSaved(next);
      return true;
    } catch {
      setStatus("O navegador ficou sem espaço para as fotos. Apague alguns itens do catálogo de teste.");
      return false;
    }
  }

  function reset(nextCa = "") {
    requestId.current++;
    setCa(nextCa);
    setLookup(undefined);
    setConsulting(false);
    setMessage("");
    setDraft(emptyDraft);
    setResults(undefined);
    setSearching(false);
    setSearchMessage("");
    setAddress("");
    setPicture(undefined);
    setPictureMessage("");
    setStatus("");
  }

  function applyEntry(entry: Certificate) {
    const maker = [entry.manufacturer, entry.reference].filter(Boolean).join(" · ");
    setDraft({ name: entry.name.toLocaleUpperCase("pt-BR"), maker, expires: entry.expires, status: entry.status });
  }

  async function consult(value: string) {
    if (!validCa(value)) {
      setMessage("Informe um número de CA válido.");
      return;
    }
    const id = ++requestId.current;
    setConsulting(true);
    setMessage("");
    setLookup(undefined);
    try {
      const response = await fetch("/api/ca-catalogo?" + new URLSearchParams({ empresa: companyId, ca: value.trim() }), { cache: "no-store" });
      const result = await response.json();
      if (id !== requestId.current) return;
      if (!response.ok) return setMessage(`${result.error} Para o teste, você pode digitar o nome do item.`);
      setLookup(result);
      if (result.results.length === 1) applyEntry(result.results[0]);
    } catch {
      if (id === requestId.current) setMessage("Não foi possível consultar a base de CA. Para o teste, você pode digitar o nome do item.");
    } finally {
      if (id === requestId.current) setConsulting(false);
    }
  }

  async function searchPhotos() {
    const id = requestId.current;
    setSearching(true);
    setSearchMessage("");
    setResults(undefined);
    try {
      const response = await fetch("/api/teste-catalogo/imagens?" + new URLSearchParams({ empresa: companyId, q: query }), { cache: "no-store" });
      const result = await response.json();
      if (id !== requestId.current) return;
      if (!response.ok) return setSearchMessage(result.error);
      setResults(result.results);
      setSearchMessage(result.results.length ? `${result.results.length} fotos de ${result.provider}. Escolha a que mostra este item.` : "A busca não trouxe fotos para este CA.");
    } catch {
      if (id === requestId.current) setSearchMessage("A busca de fotos não respondeu.");
    } finally {
      if (id === requestId.current) setSearching(false);
    }
  }

  async function takeFile(file: Blob | undefined, origin: Origin) {
    if (!file) return;
    setPictureMessage("Preparando a foto…");
    try {
      setPicture({ src: await shrink(file), origin });
      setPictureMessage("");
    } catch (error) {
      setPictureMessage(error instanceof Error ? error.message : "Não foi possível abrir a imagem.");
    }
  }

  function takeAddress(value: string) {
    const url = value.trim();
    if (!/^https:\/\/\S+$/i.test(url) || url.length > 2000) return setPictureMessage("Cole o endereço completo da imagem, começando com https://.");
    setPicture({ src: url, origin: "google" });
    setPictureMessage("");
  }

  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const file = [...event.clipboardData.files].find((entry) => entry.type.startsWith("image/"));
    if (file) {
      event.preventDefault();
      void takeFile(file, "google");
      return;
    }
    const pasted = event.clipboardData.getData("text").trim();
    if (/^https:\/\/\S+$/i.test(pasted)) {
      event.preventDefault();
      setAddress(pasted);
      takeAddress(pasted);
    }
  }

  function save() {
    if (!validCa(ca) || !draft.name.trim() || !picture) return;
    const item: SavedItem = { ...draft, name: draft.name.trim(), id: crypto.randomUUID(), companyId, ca: String(Number(ca)), picture };
    if (persist([item, ...saved.filter((entry) => !(entry.companyId === companyId && entry.ca === item.ca))].slice(0, 40))) {
      reset();
      setStatus(`${item.name} entrou no catálogo de teste (${origins[item.picture.origin]}).`);
    }
  }

  return <main className="content catalog-lab">
    <header className="page-heading"><div><h1>Teste de catálogo de itens</h1>
      <p>Consulte o CA, teste três jeitos de achar a foto e monte um catálogo de teste. Ele fica só neste navegador: nada vai para o banco.</p></div>
      <Link className="button" href={`/${companyId}`}>Voltar ao sistema</Link>
    </header>

    <section className="panel barcode-panel" aria-labelledby="catalog-item">
      <h2 id="catalog-item">1 · Item pelo CA</h2>
      <div className="form-grid">
        {companies.length > 1 && <label className="field">Empresa
          <select value={companyId} onChange={(event) => { reset(); setCompanyId(event.target.value); }}>
            {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
          </select></label>}
        {companyItems.length > 0 && <label className="field">Item já cadastrado (opcional)
          <select value="" onChange={(event) => { const item = companyItems.find(({ id }) => id === event.target.value); if (item) { reset(item.ca); void consult(item.ca); } }}>
            <option value="">Escolha para usar o CA dele</option>
            {companyItems.map((item) => <option key={item.id} value={item.id}>{item.name} · CA {item.ca}</option>)}
          </select></label>}
        <div className="field">
          <label htmlFor="catalog-ca">Número do CA</label>
          <div className="ca-catalog-control">
            <input id="catalog-ca" value={ca} inputMode="numeric" maxLength={10} placeholder="Ex.: 12345"
              onChange={(event) => reset(event.target.value.replace(/\D/g, ""))}
              onKeyDown={(event) => { if (event.key === "Enter") void consult(ca); }} />
            <button type="button" className="button" disabled={consulting} onClick={() => void consult(ca)}>{consulting ? "Consultando…" : "Consultar CA"}</button>
          </div>
        </div>
      </div>
      {message && <p className="feedback error" role="alert">{message}</p>}
      {lookup && <ul className="barcode-results">
        <li><p role="status">Base oficial de CAs de {displayDay(lookup.exportedOn)}.
          {lookup.results.length > 1 && " Há mais de uma opção para este CA: escolha a que corresponde ao item."}</p></li>
        {lookup.results.length > 1 && lookup.results.map((entry, index) => <li key={index}>
          <strong>{entry.name}</strong>
          <p>{entry.manufacturer}{entry.reference && ` · ${entry.reference}`} · {entry.status} · Validade {displayDay(entry.expires)}</p>
          <button type="button" className="text-action" onClick={() => applyEntry(entry)}>Usar estes dados</button>
        </li>)}
      </ul>}
      {(lookup || message) && <div className="form-grid">
        <label className="field">Nome do item<input value={draft.name} maxLength={120}
          onChange={(event) => setDraft({ ...draft, name: event.target.value.toLocaleUpperCase("pt-BR") })} /></label>
        <label className="field">Fabricante e modelo<input value={draft.maker} maxLength={160} onChange={(event) => setDraft({ ...draft, maker: event.target.value })} /></label>
        <label className="field">Validade do CA<input type="date" value={draft.expires} onChange={(event) => setDraft({ ...draft, expires: event.target.value })} /></label>
      </div>}
    </section>

    <div className="barcode-grid catalog-methods" aria-label="Jeitos de achar a foto">
      <section className="panel barcode-panel" aria-labelledby="catalog-search">
        <h2 id="catalog-search">A · Busca automática</h2>
        <p>O sistema procura {validCa(ca) ? <strong>{query}</strong> : "o CA + o tipo do item"} e mostra fotos para escolher.
          {provider ? ` Fonte: ${provider}.` : " Ainda sem chave de API configurada."}</p>
        <button type="button" className="button primary" disabled={!validCa(ca) || searching} onClick={() => void searchPhotos()}>
          {searching ? "Buscando…" : "Buscar fotos"}</button>
        {searchMessage && <p role="status">{searchMessage}</p>}
        {results && results.length > 0 && <div className="catalog-photo-results">{results.map((result, index) =>
          <button type="button" key={index} aria-pressed={picture?.src === (result.image || result.thumbnail)} title={result.title}
            onClick={() => setPicture({ src: result.image || result.thumbnail, fallback: result.thumbnail, origin: "busca" })}>
            <img src={result.thumbnail} alt={result.title || `Foto sugerida ${index + 1}`} referrerPolicy="no-referrer" loading="lazy" />
            <span>{result.source || result.title}</span>
          </button>)}</div>}
      </section>

      <section className="panel barcode-panel" aria-labelledby="catalog-google">
        <h2 id="catalog-google">B · Google + colar</h2>
        <p>Abre o Google Imagens já com o CA. Na foto certa, use &quot;Copiar imagem&quot; ou &quot;Copiar endereço da imagem&quot; e cole aqui.</p>
        <a className="button" aria-disabled={!validCa(ca)} href={validCa(ca) ? googleUrl : undefined}
          target="_blank" rel="noopener noreferrer">Abrir Google Imagens</a>
        <label className="field">Cole a imagem ou o endereço dela
          <textarea className="catalog-paste" rows={2} value={address} disabled={!validCa(ca)} placeholder="Ctrl+V aqui"
            onPaste={paste} onChange={(event) => setAddress(event.target.value)} /></label>
        <button type="button" className="text-action" disabled={!address.trim()} onClick={() => takeAddress(address)}>Usar endereço colado</button>
      </section>

      <section className="panel barcode-panel" aria-labelledby="catalog-upload">
        <h2 id="catalog-upload">C · Foto do celular ou arquivo</h2>
        <p>Tire a foto do item no celular ou escolha um arquivo. A foto é reduzida antes de entrar no teste.</p>
        <label className="field">Foto do item<input type="file" accept="image/*" disabled={!validCa(ca)}
          onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void takeFile(file, "envio"); }} /></label>
      </section>
    </div>

    <section className="panel barcode-panel" aria-labelledby="catalog-preview">
      <h2 id="catalog-preview">2 · Prévia do item no catálogo</h2>
      {pictureMessage && <p role="status">{pictureMessage}</p>}
      <article className="panel catalog-card catalog-preview">
        <Photo key={picture?.src ?? "sem-foto"} picture={picture} alt={draft.name || "Foto do item"} />
        <strong>{draft.name || "Nome do item"}</strong>
        <p>{validCa(ca) ? `CA ${Number(ca)}` : "CA"}{draft.expires && ` · validade ${displayDay(draft.expires)}`}</p>
        {draft.maker && <p>{draft.maker}</p>}
        <div className="catalog-card-tags">{draft.status && caBadge(draft)}{picture && <span className="badge">{origins[picture.origin]}</span>}</div>
      </article>
      <div className="form-actions">
        <button type="button" className="button primary" disabled={!validCa(ca) || !draft.name.trim() || !picture} onClick={save}>Salvar no catálogo de teste</button>
        <p aria-live="polite" className="barcode-message">{status}</p>
      </div>
    </section>

    <section className="panel barcode-panel" aria-labelledby="catalog-saved">
      <div className="section-row catalog-saved-heading">
        <div><h2 id="catalog-saved">3 · Catálogo de teste</h2>
          <p>{saved.length ? `${saved.length} ${saved.length === 1 ? "item" : "itens"} · busca automática ${counts.busca} · Google + colar ${counts.google} · foto enviada ${counts.envio}` :
            "Os itens salvos aparecem aqui, com a forma usada para achar a foto."}</p></div>
        {saved.length > 0 && <button type="button" className="text-action" onClick={() => { if (persist([])) setStatus("Catálogo de teste apagado."); }}>Apagar todos</button>}
      </div>
      {saved.length > 0 && <div className="catalog-cards">{saved.map((item) => <article className="panel catalog-card" key={item.id}>
        <Photo picture={item.picture} alt={item.name} />
        <strong>{item.name}</strong>
        <p>CA {item.ca}{item.expires && ` · validade ${displayDay(item.expires)}`}</p>
        {item.maker && <p>{item.maker}</p>}
        <div className="catalog-card-tags">{caBadge(item)}<span className="badge">{origins[item.picture.origin]}</span></div>
        <button type="button" className="text-action" onClick={() => persist(saved.filter(({ id }) => id !== item.id))}>Tirar do teste</button>
      </article>)}</div>}
    </section>
  </main>;
}
