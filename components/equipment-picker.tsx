"use client";

import { useId, useState } from "react";
import { ItemCategoryFields } from "@/components/item-category-fields";

// `blocked` explica por que o item não pode ser escolhido aqui (ex.: CA vencido na entrada de estoque).
type PickerItem = { id: string; name: string; certificate?: string | null; blocked?: string };

export function EquipmentPicker({ companyId, items, selected }: { companyId: string; items: PickerItem[]; selected?: string }) {
  const [create, setCreate] = useState(false);
  const itemId = useId();
  const newItem = create || items.length === 0;
  const choosable = items.filter(({ blocked }) => !blocked);
  const blockedCount = items.length - choosable.length;
  const initial = choosable.some(({ id }) => id === selected) ? selected : choosable.length === 1 ? choosable[0].id : "";
  return <div className="equipment-picker">
    {newItem ? <>
      <input type="hidden" name="createEquipment" value="on" />
      <fieldset className="inline-item-fields">
        <legend>Novo item</legend>
        <div className="form-grid">
          <ItemCategoryFields companyId={companyId} initial="EPI" />
        </div>
      </fieldset>
    </> : <div className="field">
      <label htmlFor={itemId}>Item</label>
      <select id={itemId} name="equipment" defaultValue={initial} required
        aria-describedby={blockedCount ? itemId + "-help" : undefined}>
        <option value="">Selecione o EPI ou uniforme</option>
        {items.map(({ id, name, certificate, blocked }) => <option key={id} value={id} disabled={Boolean(blocked)}>
          {name}{certificate ? ` · CA ${certificate}` : ""}{blocked ? ` · ${blocked}` : ""}
        </option>)}
      </select>
      {blockedCount > 0 && <small id={itemId + "-help"}>
        {blockedCount === 1 ? "1 item está bloqueado" : `${blockedCount} itens estão bloqueados`}: não é permitido comprar EPI com CA vencido (NR-6). Atualize o CA no Cadastro de itens.
      </small>}
    </div>}
    {items.length > 0 && <button type="button" className="text-action" onClick={() => setCreate(!create)}>
      {newItem ? "Escolher item existente" : "Cadastrar novo item"}
    </button>}
  </div>;
}
