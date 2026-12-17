"use client";

import { useEffect, useRef, useState } from "react";
import { employeeSizeFor, gridSizes, isSizeGrid, sizeGrids, validSize, type EmployeeSizes } from "@/lib/sizes";

/**
 * Acompanha o item escolhido no formulário (campo "equipment", select ou rádio) ou a grade do item novo (campo "sizeGrid")
 * e devolve a grade de tamanhos dele. Assim os campos de tamanho só mostram os tamanhos que fazem sentido para o item.
 */
function useFormItemGrid(grids: Record<string, string>) {
  const anchor = useRef<HTMLDivElement>(null);
  const [grid, setGrid] = useState("");
  useEffect(() => {
    const form = anchor.current?.closest("form");
    if (!form) return;
    const read = () => {
      const creating = (form.elements.namedItem("createEquipment") as HTMLInputElement | null)?.value === "on";
      const chosen = new FormData(form).get("equipment");
      const value = creating ? (form.elements.namedItem("sizeGrid") as HTMLSelectElement | null)?.value ?? "" :
        grids[typeof chosen === "string" ? chosen : ""] ?? "";
      setGrid(isSizeGrid(value) ? value : "");
    };
    read();
    form.addEventListener("change", read);
    // O seletor troca entre "item existente" e "novo item" sem evento de change: observa a troca de campos.
    const observer = new MutationObserver(read);
    observer.observe(form, { childList: true, subtree: true });
    const reset = () => setTimeout(read);
    form.addEventListener("reset", reset);
    return () => { form.removeEventListener("change", read); form.removeEventListener("reset", reset); observer.disconnect(); };
  }, [grids]);
  return { anchor, grid };
}

/**
 * Quantidade da entrada de estoque. Item sem tamanho: um campo só.
 * Item com tamanho: um campo por tamanho (ex.: PP 0 · P 5 · M 10), para lançar a caixa inteira de uma vez.
 */
export function SizedQuantityField({ grids }: { grids: Record<string, string> }) {
  const { anchor, grid } = useFormItemGrid(grids);
  const [total, setTotal] = useState(0);
  return <div ref={anchor} className="sized-quantity-anchor">
    {grid ? <fieldset className="size-quantities" key={grid}
      onInput={(event) => setTotal([...event.currentTarget.querySelectorAll("input")].reduce((sum, input) => sum + (Number(input.value) || 0), 0))}>
      <legend>Quantidade por tamanho <small>({sizeGrids[grid as keyof typeof sizeGrids].label})</small></legend>
      <div className="size-quantity-grid">
        {gridSizes(grid).map((size) => <label key={size} className="size-quantity">
          <span>{size}</span>
          <input name={`size:${size}`} type="number" min={0} max={1_000_000} inputMode="numeric" aria-label={`Quantidade do tamanho ${size}`} />
        </label>)}
      </div>
      <small>Preencha só os tamanhos recebidos.{total > 0 && <> Total: <strong>{total} un.</strong></>}</small>
    </fieldset> : <label className="field">Quantidade<input name="quantity" type="number" min={1} max={1_000_000} required /></label>}
  </div>;
}

/** Tamanho que só aparece quando o item escolhido tem grade, e só com os tamanhos dela. */
export function ItemSizeSelect({ grids, selected = "", hint, label = "Tamanho", person }: {
  grids: Record<string, string>; selected?: string; hint?: string; label?: string;
  /** Medidas do colaborador: sem "selected", o tamanho dele para a grade do item vem preenchido. */
  person?: Partial<EmployeeSizes>;
}) {
  const { anchor, grid } = useFormItemGrid(grids);
  const initial = validSize(grid, selected) ? selected : employeeSizeFor(grid, person);
  return <div ref={anchor} className="sized-quantity-anchor">
    {grid && <label className="field">{label}
      <select name="size" key={grid + initial} defaultValue={initial} required>
        <option value="">Selecione o tamanho</option>
        {gridSizes(grid).map((size) => <option key={size} value={size}>{size}</option>)}
      </select>
      {hint && <small>{hint}</small>}
    </label>}
  </div>;
}
