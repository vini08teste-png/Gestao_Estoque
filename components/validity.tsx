import { formatDay } from "@/lib/equipment";

/**
 * Data de validade com o selo "Vencida" (antes de hoje) ou "A vencer" (até o maior prazo de alerta da empresa).
 * Sem data: "—". O rótulo opcional diferencia validades na mesma célula (ex.: "CA" e "Produto").
 */
export function Validity({ value, today, deadline, label }: { value: Date | null; today: Date; deadline: Date; label?: string }) {
  if (!value) return <span aria-label="Sem informação">—</span>;
  return <div className="validity">
    {label && <small>{label}</small>}
    <time dateTime={value.toISOString().slice(0, 10)}>{formatDay(value)}</time>
    {value < today ? <span className="badge deadline-danger">Vencida</span> :
      value <= deadline ? <span className="badge deadline-warning">A vencer</span> : null}
  </div>;
}
