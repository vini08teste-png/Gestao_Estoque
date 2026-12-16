import { loadViewer } from "@/lib/auth";
import { handlesStock } from "@/lib/equipment-access";

/** Teste do catálogo: busca fotos sugeridas para um CA numa API de busca de imagens (SerpApi ou Brave). */
type ImageResult = { image: string; thumbnail: string; title: string; source: string; page: string };

const response = (value: object, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
const text = (value: unknown, max = 160) => typeof value === "string" ? value.trim().slice(0, max) : "";
const secureUrl = (value: unknown) => {
  const url = text(value, 2000);
  return /^https:\/\/[^\s]+$/i.test(url) ? url : "";
};

class SearchError extends Error {}

async function read(url: string, init: RequestInit = {}) {
  // Uma busca nova na SerpApi pode levar mais de 10 s; repetidas saem do cache dela em segundos.
  const result = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(25000) });
  if (result.status === 401 || result.status === 403) throw new SearchError("A chave da API de imagens foi recusada.");
  if (result.status === 429) throw new SearchError("O limite de buscas da API de imagens foi atingido.");
  if (!result.ok) throw new SearchError(`A API de imagens respondeu com HTTP ${result.status}.`);
  return result.json();
}

async function serpApi(query: string, key: string): Promise<ImageResult[]> {
  const data = await read("https://serpapi.com/search.json?" + new URLSearchParams({ engine: "google_images", q: query, gl: "br", hl: "pt-br", safe: "active", api_key: key }));
  const rows: unknown[] = Array.isArray(data?.images_results) ? data.images_results : [];
  return rows.map((row) => {
    const value = row as Record<string, unknown>;
    return { image: secureUrl(value.original), thumbnail: secureUrl(value.thumbnail), title: text(value.title), source: text(value.source), page: secureUrl(value.link) };
  });
}

async function brave(query: string, key: string): Promise<ImageResult[]> {
  const data = await read("https://api.search.brave.com/res/v1/images/search?" + new URLSearchParams({ q: query, country: "BR", search_lang: "pt-br", count: "20", safesearch: "strict" }),
    { headers: { Accept: "application/json", "X-Subscription-Token": key } });
  const rows: unknown[] = Array.isArray(data?.results) ? data.results : [];
  return rows.map((row) => {
    const value = row as { title?: unknown; source?: unknown; url?: unknown; thumbnail?: { src?: unknown }; properties?: { url?: unknown } };
    return { image: secureUrl(value.properties?.url), thumbnail: secureUrl(value.thumbnail?.src), title: text(value.title), source: text(value.source), page: secureUrl(value.url) };
  });
}

export async function GET(request: Request) {
  const viewer = await loadViewer();
  if (!viewer || viewer.mustChangePassword) return response({ error: "Entre novamente para buscar fotos." }, 401);
  const { searchParams } = new URL(request.url);
  const scope = viewer.scopes.find((entry) => entry.companyId === searchParams.get("empresa"));
  if (!scope || !handlesStock(scope)) return response({ error: "Seu perfil não permite buscar fotos nesta empresa." }, 403);
  const query = searchParams.get("q")?.replace(/\s+/g, " ").trim() ?? "";
  if (query.length < 4 || query.length > 160) return response({ error: "Informe o CA antes de buscar fotos." }, 400);

  const serpKey = process.env.SERPAPI_API_KEY?.trim();
  const braveKey = process.env.BRAVE_SEARCH_API_KEY?.trim();
  if (!serpKey && !braveKey) return response({ error: "A busca automática precisa de uma chave: configure SERPAPI_API_KEY ou BRAVE_SEARCH_API_KEY." }, 501);
  try {
    const rows = serpKey ? await serpApi(query, serpKey) : await brave(query, braveKey!);
    return response({ provider: serpKey ? "Google Imagens (SerpApi)" : "Brave Search", results: rows.filter((row) => row.thumbnail).slice(0, 12) });
  } catch (error) {
    return response({ error: error instanceof SearchError ? error.message : "A API de imagens não respondeu a tempo." }, 502);
  }
}
