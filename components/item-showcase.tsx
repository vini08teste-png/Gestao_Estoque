import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/icon";
import { PageHeading } from "@/components/ui/page-heading";
import type { AccessScope } from "@/lib/auth";
import { db } from "@/lib/db";
import { caExpired, formatDay, inputDay, itemPhotoUrl, todayInBrazil } from "@/lib/equipment";
import { measureUnitLabel } from "@/lib/measure-units";
import { itemShowcaseTitle } from "@/lib/organization";

/**
 * Catálogo de itens do colaborador: os itens ativos da empresa, com foto, CA e validade, para reconhecer e pedir.
 * Só leitura. A foto e os dados são mantidos pelo estoque em "Cadastro de itens".
 */
export async function ItemShowcase({ scope, query }: { scope: AccessScope; query: string }) {
  if (scope.role !== "EMPLOYEE") notFound();
  const { companyId } = scope;
  const base = `/${companyId}`;
  const contains = { contains: query, mode: "insensitive" } as const;
  const items = await db.equipment.findMany({
    where: { companyId, active: true, ...(query && { OR: [{ name: contains }, { certificate: contains }, { makerModel: contains }] }) },
    select: { id: true, name: true, category: true, makerModel: true, certificate: true, caExpiresAt: true, measureUnit: true,
      photo: { select: { sha256: true } } },
    orderBy: { name: "asc" },
  });
  const today = todayInBrazil();
  return <>
    <PageHeading title={itemShowcaseTitle} description="Veja os EPIs e uniformes da empresa e peça o que precisar." />
    <form action={`${base}/catalogo`} className="filters showcase-search" role="search" aria-label="Buscar no catálogo">
      <label className="field">Item, CA ou fabricante<input name="q" type="search" maxLength={80} defaultValue={query} placeholder="Ex.: luva ou 28011" /></label>
      <button className="button" type="submit">Buscar</button>
      {query && <Link className="text-action" href={`${base}/catalogo`}>Limpar busca</Link>}
    </form>
    <p className="showcase-count" role="status">{items.length} {items.length === 1 ? "item" : "itens"}{query && ` para "${query}"`}</p>
    {items.length ? <ul className="showcase-grid">
      {items.map((item) => {
        const photo = itemPhotoUrl(companyId, item);
        const expired = caExpired(item, today);
        return <li key={item.id}>
          <article className={expired ? "panel showcase-card is-expired" : "panel showcase-card"} aria-labelledby={`item-${item.id}`}>
            <div className="showcase-photo">
              {photo ? <a href={photo} target="_blank" rel="noopener" aria-label={`Abrir a foto de ${item.name}`}>
                <img src={photo} alt={`Foto de ${item.name}`} loading="lazy" />
              </a> : <span className="showcase-no-photo"><Icon name="shield" /><span>Sem foto</span></span>}
            </div>
            <div className="showcase-body">
              <h2 id={`item-${item.id}`}>{item.name}</h2>
              <p className="showcase-meta">{item.category === "UNIFORM" ? "Uniforme" : "EPI"} · {measureUnitLabel(item.measureUnit)}</p>
              <p>{item.certificate ? <>CA <strong>{item.certificate}</strong>{item.caExpiresAt && <> · válido até{" "}
                <time dateTime={inputDay(item.caExpiresAt)}>{formatDay(item.caExpiresAt)}</time></>}</> : "Sem CA"}
                {expired && <> <span className="badge deadline-danger">CA vencido</span></>}</p>
              {item.makerModel && <p className="showcase-meta showcase-maker" title={item.makerModel}>{item.makerModel}</p>}
              {/* Item com CA vencido não pode ser pedido (o pedido também recusa no servidor). */}
              {expired ? <p className="showcase-blocked">Não pode ser pedido. Avise o responsável pelos EPIs.</p> :
                <Link className="button" href={`${base}/minhas-solicitacoes?edit=novo&item=${encodeURIComponent(item.id)}`}
                  aria-label={`Solicitar ${item.name}`}>Solicitar</Link>}
            </div>
          </article>
        </li>;
      })}
    </ul> : <p className="panel empty">{query ? "Nenhum item encontrado. Tente outra palavra ou o número do CA." : "Nenhum item no catálogo."}</p>}
    <p className="showcase-footer">Não achou o que precisa? <Link className="text-action" href={`${base}/minhas-solicitacoes?edit=novo`}>Fazer um pedido</Link> e descreva o item.</p>
  </>;
}
