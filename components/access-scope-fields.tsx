"use client";

import { useState } from "react";
import type { Role } from "@/generated/prisma/enums";
import { assignableRoles, employeeCompanyName, roles } from "@/lib/organization";

export function AccessScopeFields({ employees, companyName, units, contracts, defaults }: {
  employees: { id: string; name: string; contractorCompany: string | null; unit: { name: string } }[];
  companyName: string;
  units: { id: string; name: string }[];
  contracts: { id: string; contractNumber: string; unitId: string }[];
  defaults: { role: Role; employeeId: string; allUnits: boolean; unitIds: string[]; contractIds: string[] };
}) {
  const [role, setRole] = useState(defaults.role);
  const [allUnits, setAllUnits] = useState(defaults.allUnits);
  const [selectedUnits, setSelectedUnits] = useState(defaults.unitIds);
  const [mode, setMode] = useState<"units" | "contracts">(defaults.contractIds.length && !defaults.allUnits ? "contracts" : "units");
  const [selectedContracts, setSelectedContracts] = useState(defaults.contractIds);
  const byContract = role === "MANAGER" && mode === "contracts";
  const chosenUnits = new Set(contracts.filter(({ id }) => selectedContracts.includes(id)).map(({ unitId }) => unitId));
  const needsEmployee = role === "EMPLOYEE" || role === "SUPERVISOR";
  const chooseUnits = role === "MANAGER" || role === "WAREHOUSE";

  return <>
    <div className="form-grid">
      <label className="field">Perfil de trabalho
        <select name="role" value={role} onChange={(event) => setRole(event.target.value as Role)}>
          {assignableRoles(defaults.role).map((id) => <option key={id} value={id}>{roles[id]}{id === "WAREHOUSE" ? " (perfil antigo, troque por Gestor ou R.O.)" : ""}</option>)}
        </select>
      </label>
      <label className="field">Colaborador vinculado{needsEmployee ? "" : " (opcional)"}
        <select name="employee" defaultValue={defaults.employeeId} required={needsEmployee}>
          <option value="">{needsEmployee ? "Selecione a pessoa" : "Sem vínculo pessoal"}</option>
          {employees.map((person) => <option key={person.id} value={person.id}>
            {person.name} · {employeeCompanyName(companyName, person.contractorCompany)} · {person.unit.name}</option>)}
        </select>
        <small>{role === "SUPERVISOR" ? "A pessoa acompanha as equipes dos contratos sob sua responsabilidade."
          : role === "EMPLOYEE" ? "Usa a unidade do cadastro para abrir pedidos pessoais."
          : "Vincule o cadastro da pessoa para liberar Meus EPIs e os pedidos pessoais."}</small>
      </label>
    </div>
    {role === "MANAGER" && <fieldset className="unit-choices">
      <legend>O que este gestor administra</legend>
      <div className="access-mode" role="radiogroup" aria-label="O que este gestor administra">
        <label className="check"><input type="radio" name="managerMode" value="units" checked={mode === "units"} onChange={() => setMode("units")} />
          <span><strong>Unidades inteiras</strong><small>Todos os contratos e colaboradores das unidades marcadas, inclusive contratos novos.</small></span></label>
        <label className="check"><input type="radio" name="managerMode" value="contracts" checked={mode === "contracts"} onChange={() => setMode("contracts")} />
          <span><strong>Contratos específicos</strong><small>Só os contratos marcados, mesmo que fiquem em unidades diferentes.</small></span></label>
      </div>
      {byContract && <>
        <div className="contract-tree">{units.filter((unit) => contracts.some(({ unitId }) => unitId === unit.id)).map((unit) => <div key={unit.id}>
          <strong>{unit.name}</strong>
          {contracts.filter(({ unitId }) => unitId === unit.id).map((contract) => <label className="check" key={contract.id}>
            <input type="checkbox" name="contracts" value={contract.id} checked={selectedContracts.includes(contract.id)}
              onChange={(event) => {
                const checked = event.target.checked;
                setSelectedContracts((ids) => checked ? [...ids, contract.id] : ids.filter((id) => id !== contract.id));
              }} /> {contract.contractNumber}
          </label>)}
        </div>)}</div>
        <p className="access-summary" role="status">{selectedContracts.length
          ? `${selectedContracts.length === 1 ? "1 contrato" : `${selectedContracts.length} contratos`} em ${chosenUnits.size === 1 ? "1 unidade" : `${chosenUnits.size} unidades`}. O gestor verá só esses contratos e as pessoas deles.`
          : "Marque pelo menos um contrato."}</p>
      </>}
    </fieldset>}
    {chooseUnits && !byContract && <fieldset className="unit-choices">
      <legend>Unidades autorizadas</legend>
      <p>{role === "WAREHOUSE" ? "O acesso vale para todos os contratos de estoque das unidades selecionadas."
        : "Selecione as unidades onde o gestor poderá operar."}</p>
      <label className="check"><input type="checkbox" name="allUnits" checked={allUnits}
        onChange={(event) => setAllUnits(event.target.checked)} /> Todas as unidades</label>
      {!allUnits && <div className="unit-checkboxes">
        {units.map((unit) => <label className="check" key={unit.id}>
          <input type="checkbox" name="units" value={unit.id} checked={selectedUnits.includes(unit.id)}
            onChange={(event) => {
              const checked = event.target.checked;
              setSelectedUnits((ids) => checked ? [...ids, unit.id] : ids.filter((id) => id !== unit.id));
            }} /> {unit.name}
        </label>)}
      </div>}
    </fieldset>}
  </>;
}
