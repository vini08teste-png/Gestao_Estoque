import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CatalogLab } from "@/components/catalog-lab";
import { requireViewer } from "@/lib/auth";
import { db } from "@/lib/db";
import { handlesStock } from "@/lib/equipment-access";

export const metadata: Metadata = { title: "Teste de catálogo de itens" };

/** Tela de teste, fora do menu: consulta o CA e compara três jeitos de achar a foto do item. Nada é gravado no banco. */
export default async function CatalogTestPage() {
  const viewer = await requireViewer();
  const scopes = viewer.scopes.filter(handlesStock);
  if (!scopes.length) notFound();
  const items = await db.equipment.findMany({
    where: { companyId: { in: scopes.map(({ companyId }) => companyId) }, category: "EPI", active: true, certificate: { not: null } },
    select: { companyId: true, id: true, name: true, certificate: true }, orderBy: { name: "asc" }, take: 500,
  });
  const provider = process.env.SERPAPI_API_KEY?.trim() ? "Google Imagens (SerpApi)" : process.env.BRAVE_SEARCH_API_KEY?.trim() ? "Brave Search" : "";
  return <CatalogLab companies={scopes.map(({ companyId, company }) => ({ id: companyId, name: company.name }))} provider={provider}
    items={items.flatMap(({ certificate, ...item }) => certificate && /^\d{1,10}$/.test(certificate.trim()) ? [{ ...item, ca: String(Number(certificate)) }] : [])} />;
}
