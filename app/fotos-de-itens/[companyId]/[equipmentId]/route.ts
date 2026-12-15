import { createHash } from "node:crypto";
import { replacementPhotoTypes } from "@/lib/attachment-limits";
import { loadViewer } from "@/lib/auth";
import { db } from "@/lib/db";

/** Foto do item do catálogo. Qualquer pessoa com acesso à empresa pode ver: é a foto do produto, sem dado pessoal. */
const privateHeaders = { "Cache-Control": "private, no-store" };
const unavailable = () => new Response(null, { status: 404, headers: privateHeaders });

export async function GET(_: Request, { params }: { params: Promise<{ companyId: string; equipmentId: string }> }) {
  const { companyId, equipmentId } = await params;
  const viewer = await loadViewer();
  if (viewer?.mustChangePassword || !viewer?.scopes.some((entry) => entry.companyId === companyId)) return unavailable();
  const photo = await db.equipmentPhoto.findUnique({
    where: { companyId_equipmentId: { companyId, equipmentId } },
    select: { mime: true, content: true, sha256: true },
  });
  if (!photo) return unavailable();
  if (!Object.hasOwn(replacementPhotoTypes, photo.mime) ||
      createHash("sha256").update(photo.content).digest("hex") !== photo.sha256) {
    return new Response(null, { status: 500, headers: privateHeaders });
  }
  const extension = replacementPhotoTypes[photo.mime as keyof typeof replacementPhotoTypes];
  return new Response(Uint8Array.from(photo.content), {
    headers: {
      // O endereço leva ?v=<início do hash>: quando a foto muda, o endereço muda, então pode ficar guardada no navegador.
      "Cache-Control": "private, max-age=86400",
      "Content-Type": photo.mime,
      "Content-Disposition": `inline; filename="foto-do-item.${extension}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
