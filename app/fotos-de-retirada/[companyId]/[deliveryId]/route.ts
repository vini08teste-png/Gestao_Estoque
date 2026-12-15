import { createHash } from "node:crypto";
import { replacementPhotoTypes } from "@/lib/attachment-limits";
import { loadViewer } from "@/lib/auth";
import { db } from "@/lib/db";
import { deliveryWhere } from "@/lib/equipment-access";

const privateHeaders = { "Cache-Control": "private, no-store" };
const unavailable = () => new Response(null, { status: 404, headers: privateHeaders });

/** Foto da retirada de uso: vê quem pode ver a entrega (o próprio colaborador e a gestão do escopo). */
export async function GET(_: Request, { params }: { params: Promise<{ companyId: string; deliveryId: string }> }) {
  const { companyId, deliveryId } = await params;
  const viewer = await loadViewer();
  const scope = viewer?.scopes.find((entry) => entry.companyId === companyId);
  if (viewer?.mustChangePassword || !scope) return unavailable();

  const photo = await db.retirementPhoto.findFirst({
    where: { companyId, deliveryId, retirement: { delivery: deliveryWhere(scope) } },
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
      ...privateHeaders,
      "Content-Type": photo.mime,
      "Content-Disposition": `inline; filename="foto-da-retirada.${extension}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
