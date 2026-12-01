import "server-only";
import type { Prisma } from "@/generated/prisma/client";

export const returnConditions = {
  apto: "Apto — volta ao estoque disponível",
  indisponivel: "Indisponível para reutilização — não volta ao estoque",
} as const;

export const closedContractReturn = "Não é possível registrar uma devolução porque o contrato de origem está encerrado.";

/**
 * Lote de origem de uma entrega com baixa. Só é identificado quando todas as unidades saíram de um único lote;
 * caso contrário, a origem não é presumida.
 */
export async function deliveryOriginLot(client: Pick<Prisma.TransactionClient, "stockMovement">, companyId: string,
  warehouseId: string | null, deliveryId: string) {
  if (!warehouseId) return null;
  const movements = await client.stockMovement.findMany({ where: { companyId, warehouseId, deliveryId }, select: { lotId: true, delta: true } });
  const net = new Map<string, number>();
  for (const { lotId, delta } of movements) net.set(lotId, (net.get(lotId) ?? 0) - delta);
  const lots = [...net].filter(([, quantity]) => quantity > 0);
  return lots.length === 1 ? lots[0][0] : null;
}
