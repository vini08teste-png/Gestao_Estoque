"use client";

import { useEffect, useRef, useState } from "react";
import { withoutContractKey } from "@/lib/contract-requests";

export function EmployeeContractFields({ units, contracts, initialUnit, initialContract, fixedContract = false, links, openRequests = {} }: {
  units: { id: string; name: string; active: boolean }[];
  contracts: { id: string; unitId: string; contractNumber: string | null }[];
  initialUnit: string;
  initialContract: string;
  fixedContract?: boolean;
  links?: { warehouseId: string; manages: boolean }[];
  /** Solicitações abertas por contrato atualmente vinculado, para avisar sobre o cancelamento automático. */
  openRequests?: Record<string, number>;
}) {
  const [unitId, setUnitId] = useState(initialUnit);
  const [primary, setPrimary] = useState(initialContract);
  const [cancelled, setCancelled] = useState(0);
  const [deactivating, setDeactivating] = useState(false);
  const unitField = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    const form = unitField.current?.form;
    const reset = () => { setUnitId(initialUnit); setPrimary(initialContract); setCancelled(0); setDeactivating(false); };
    const update = () => {
      if (!form || !links) return;
      const active = form.elements.namedItem("active");
      if (active instanceof HTMLInputElement && active.type === "checkbox" && active.defaultChecked && !active.checked) {
        setDeactivating(true);
        setCancelled(Object.values(openRequests).reduce((total, count) => total + count, 0));
        return;
      }
      setDeactivating(false);
      const selected = new Set([String(new FormData(form).get("contract") ?? ""),
        ...[...form.querySelectorAll<HTMLInputElement>('input[name="additionalContract"]')].filter((box) => box.checked).map((box) => box.value)]);
      // Pedidos sem contrato não são atribuídos a nenhum contrato: só o desligamento os cancela.
      setCancelled(Object.entries(openRequests).reduce((total, [contract, count]) =>
        total + (contract === withoutContractKey || selected.has(contract) ? 0 : count), 0));
    };
    form?.addEventListener("reset", reset);
    form?.addEventListener("change", update);
    const frame = requestAnimationFrame(update);
    return () => { form?.removeEventListener("reset", reset); form?.removeEventListener("change", update); cancelAnimationFrame(frame); };
  }, [initialUnit, initialContract, links, openRequests, primary]);
  const available = contracts.filter((contract) => contract.unitId === unitId);
  if (fixedContract) return <div className="field">
    <span>Unidade e contrato</span>
    <span>{units.find(({ id }) => id === unitId)?.name} · {available.find(({ id }) => id === initialContract)?.contractNumber ?? "Sem contrato"}</span>
    <input type="hidden" name="unit" value={initialUnit} />
    <input type="hidden" name="contract" value={initialContract} />
  </div>;
  return <>
    <label className="field">Unidade<select ref={unitField} name="unit" defaultValue={initialUnit} required
      onChange={(event) => { setUnitId(event.target.value); setPrimary(""); }}>
      <option value="" disabled>Selecione</option>
      {units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}{!unit.active ? " (inativa)" : ""}</option>)}
    </select></label>
    <div className="field">
      <label htmlFor="employee-contract">Contrato</label>
      <select id="employee-contract" name="contract" value={primary} onChange={(event) => setPrimary(event.target.value)}>
        <option value="">{unitId ? "Sem contrato" : "Selecione a unidade"}</option>
        {available.map((contract) => <option key={contract.id} value={contract.id}>{contract.contractNumber}</option>)}
      </select>
    </div>
    {links && <fieldset className="inline-item-fields">
      <legend>Contratos vinculados</legend>
      <input type="hidden" name="contractLinks" value="1" />
      {contracts.length === 0 && <p>Nenhum contrato disponível.</p>}
      {contracts.map((contract) => <div key={contract.id}>
        <label className="check">
          <input type="checkbox" name="additionalContract" value={contract.id} disabled={contract.id === primary}
            key={String(contract.id === primary)} defaultChecked={contract.id === primary ||
              (contract.id !== initialContract && links.some(({ warehouseId }) => warehouseId === contract.id))} />
          {contract.contractNumber} · {units.find(({ id }) => id === contract.unitId)?.name}
        </label>
        <label className="check">
          <input type="checkbox" name="managedContract" value={contract.id} defaultChecked={links.some(({ warehouseId, manages }) => warehouseId === contract.id && manages)} />
          R.O. no contrato {contract.contractNumber}
        </label>
      </div>)}
      <small>A permissão por contrato é aplicada quando a conta tem o perfil Responsável Operacional.</small>
      {initialContract && primary !== initialContract && <small>O contrato principal anterior foi desmarcado. Marque-o novamente se o colaborador continuar vinculado a ele.</small>}
    </fieldset>}
    {cancelled > 0 && <p className="feedback contract-change-warning" role="status">
      {deactivating ? `Este colaborador possui ${cancelled === 1 ? "1 solicitação aberta. Ela será cancelada" : `${cancelled} solicitações abertas. Elas serão canceladas`} automaticamente com o desligamento.` :
        cancelled === 1 ? "Este colaborador possui 1 solicitação aberta no contrato anterior. Ela será cancelada automaticamente após a transferência." :
        `Este colaborador possui ${cancelled} solicitações abertas no contrato anterior. Elas serão canceladas automaticamente após a transferência.`}
    </p>}
  </>;
}
