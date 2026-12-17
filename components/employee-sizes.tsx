import { saveMySizes } from "@/app/equipment-actions";
import { ActionForm } from "@/components/action-form";
import type { AccessScope } from "@/lib/auth";
import { db } from "@/lib/db";
import { ownEmployeeId } from "@/lib/equipment-access";
import { employeeSizeFields, employeeSizeSelect, sizeGridKeys, sizeGrids, type EmployeeSizes } from "@/lib/sizes";

export const loadEmployeeSizes = (companyId: string, id: string) =>
  db.employee.findUnique({ where: { companyId_id: { companyId, id } }, select: employeeSizeSelect });

/** "Camisa G · Calça 42 · Calçado 41" — só o que foi informado. */
export function sizesSummary(sizes: Partial<EmployeeSizes> | null | undefined) {
  if (!sizes) return "";
  return sizeGridKeys.flatMap((grid) => {
    const value = sizes[employeeSizeFields[grid]];
    return value ? [`${sizeGrids[grid].short} ${value}`] : [];
  }).join(" · ");
}

/** Medidas: só o próprio colaborador informa (ele sabe o seu tamanho). A gestão apenas consulta. */
export async function MySizes({ scope }: { scope: AccessScope }) {
  const id = ownEmployeeId(scope);
  if (!id) return null;
  const sizes = await loadEmployeeSizes(scope.companyId, id);
  if (!sizes) return null;
  const missing = sizeGridKeys.every((grid) => !sizes[employeeSizeFields[grid]]);
  return <section className="panel editor my-sizes" aria-labelledby="my-sizes-title">
    <div className="panel-heading"><h2 id="my-sizes-title">Minhas medidas</h2></div>
    <ActionForm action={saveMySizes.bind(null, scope.companyId)} label="Salvar medidas">
      <p>{missing ? "Informe seus tamanhos: eles já vêm preenchidos nos pedidos de uniforme, calçado e luva." :
        "Seus tamanhos vêm preenchidos nos pedidos. Atualize se mudar."}</p>
      <div className="form-grid">
        {sizeGridKeys.map((grid) => <label className="field" key={grid}>{sizeGrids[grid].short}
          <select name={employeeSizeFields[grid]} defaultValue={sizes[employeeSizeFields[grid]]}>
            <option value="">Não informado</option>
            {sizeGrids[grid].sizes.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>)}
      </div>
    </ActionForm>
  </section>;
}
