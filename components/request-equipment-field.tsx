"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "@/components/icon";

/** Item que o colaborador pode pedir, já com os textos prontos (CA, validade e foto) vindos do servidor. */
export type RequestOption = {
  id: string; name: string; certificate: string | null; validUntil: string | null; expired: boolean; maker: string | null; photo?: string;
  /** Grade do item (vazia = sem tamanho), o rótulo da grade e o tamanho do colaborador para ela (de Minhas medidas). */
  sizes?: readonly string[]; sizeLabel?: string; mySize?: string;
};

const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim();

export function RequestEquipmentField({ options: all, selected = "" }: { options: RequestOption[]; selected?: string }) {
  // Itens com CA vencido aparecem apagados no fim da lista e não podem ser escolhidos (o servidor também recusa).
  const options = [...all.filter(({ expired }) => !expired), ...all.filter(({ expired }) => expired)];
  // "selected" vem do Catálogo de itens ("Solicitar este item"); só vale se o item estiver na lista e puder ser pedido.
  const preselected = options.some(({ id, expired }) => id === selected && !expired);
  const [choice, setChoice] = useState(options.length ? preselected ? selected : "" : "__other");
  // Depois de escolher, a lista fecha e mostra só o item escolhido (com "Trocar item"): o formulário fica curto.
  const [picking, setPicking] = useState(!preselected);
  const [query, setQuery] = useState("");
  const searchId = useId();
  const legendId = useId();
  const list = useRef<HTMLDivElement>(null);
  const reopened = useRef(false);
  // "CA28011" vira "ca 28011". Cada palavra digitada precisa casar com o começo de uma palavra do item
  // (nome, fabricante ou CA): "luva" acha LUVA, mas não "Marluvas"; "280" acha o CA 28011.
  const search = normalize(query).replace(/\bca(?=\d)/g, "ca ");
  const terms = search ? search.split(" ") : [];
  const matches = (option: RequestOption) => {
    const words = normalize(`${option.name} ${option.maker ?? ""} ${option.certificate ? `ca ${option.certificate}` : "sem ca"}`).split(/[\s\-/.,()]+/);
    return terms.every((term) => words.some((word) => word.startsWith(term)));
  };
  // O item já escolhido continua na lista mesmo fora da busca.
  const shown = picking ? options.filter((option) => option.id === choice || matches(option)) : options.filter(({ id }) => id === choice);
  const other = choice === "__other";
  const chosen = options.find(({ id }) => id === choice);

  // Ao reabrir a lista ("Trocar item"), o item escolhido fica à vista e recebe o foco.
  useEffect(() => {
    if (!picking || !reopened.current) return;
    reopened.current = false;
    const box = list.current;
    const checked = box?.querySelector<HTMLInputElement>("input:checked");
    const card = checked?.closest<HTMLElement>(".request-item-option");
    if (box && card && box.scrollHeight > box.clientHeight) box.scrollTop = card.offsetTop - box.offsetTop - 8;
    checked?.focus({ preventScroll: box ? box.scrollHeight > box.clientHeight : false });
  }, [picking]);

  if (other) return <>
    <input type="hidden" name="equipment" value="__other" />
    <label className="field">Qual item você precisa?
      <input name="requestedItem" maxLength={160} placeholder="Ex.: Protetor facial para esmerilhamento" required />
    </label>
    {options.length > 0 && <button className="text-action catalog-alternative" type="button" onClick={() => setChoice("")}>Voltar ao catálogo</button>}
  </>;

  return <>
    {picking && <div className="field">
      <label htmlFor={searchId}>Buscar item</label>
      <input id={searchId} type="search" value={query} onChange={(event) => setQuery(event.target.value)}
        placeholder="Nome, CA ou fabricante (ex.: luva ou 28011)" autoComplete="off" />
    </div>}
    <fieldset className="request-items">
      <legend id={legendId}>Item</legend>
      {picking && <p className="request-item-count" role="status">
        {search ? `${shown.length} ${shown.length === 1 ? "item encontrado" : "itens encontrados"}` : `${options.length} ${options.length === 1 ? "item" : "itens"} no catálogo`}
      </p>}
      {shown.length ? <div className={picking ? "request-item-list" : "request-item-list chosen"} ref={list}>
        {shown.map((option) => <label key={option.id} className={option.expired ? "request-item-option is-expired" : "request-item-option"}
          // Toque ou clique escolhe e fecha a lista. Pelo teclado (setas), só marca: a lista continua aberta.
          onClick={(event) => { if (picking && !option.expired && event.detail > 0) { setChoice(option.id); setPicking(false); } }}>
          <input type="radio" name="equipment" value={option.id} checked={choice === option.id} onChange={() => setChoice(option.id)}
            disabled={option.expired} required />
          <span className="request-item-thumb">{option.photo ? <img src={option.photo} alt="" loading="lazy" /> : <Icon name="shield" />}</span>
          <span className="request-item-text">
            <strong>{option.name}</strong>
            <span>{option.certificate ? <>CA <b>{option.certificate}</b>{option.validUntil && <> · válido até {option.validUntil}</>}</> : "Sem CA"}
              {option.expired && <> <span className="badge deadline-danger">CA vencido</span></>}</span>
            {option.expired ? <span className="request-item-blocked">Não pode ser pedido. Avise o responsável pelos EPIs.</span> :
              option.maker && <span className="request-item-maker">{option.maker}</span>}
          </span>
        </label>)}
      </div> : <p className="request-item-empty">Nenhum item encontrado. Tente outra palavra ou o número do CA.</p>}
      {picking ? <button className="text-action catalog-alternative" type="button" onClick={() => setChoice("__other")}>Não encontrei o item</button> :
        <button className="button request-item-change" type="button" onClick={() => { reopened.current = true; setQuery(""); setPicking(true); }}>Trocar item</button>}
    </fieldset>
    {chosen?.sizes?.length ? <label className="field" key={chosen.id}>Tamanho
      <select name="size" defaultValue={chosen.mySize ?? ""} required>
        <option value="">Selecione</option>
        {chosen.sizes.map((size) => <option key={size} value={size}>{size}</option>)}
      </select>
      <small>{chosen.mySize ? `Preenchido com a sua medida (${chosen.sizeLabel}). Troque se precisar.` : "Dica: informe suas medidas em Meu cadastro para o tamanho vir preenchido."}</small>
    </label> : null}
  </>;
}
