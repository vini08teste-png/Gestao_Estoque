BEGIN;
CREATE TABLE "StockTransfer" (
  "companyId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "originId" TEXT NOT NULL,
  "destinationId" TEXT NOT NULL,
  "equipmentId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "requesterId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "approverId" TEXT REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "executorId" TEXT REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "executedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  CONSTRAINT "StockTransfer_pkey" PRIMARY KEY ("companyId", "id"),
  CONSTRAINT "StockTransfer_origin_destination" CHECK ("originId" <> "destinationId" AND "quantity" > 0),
  CONSTRAINT "StockTransfer_execution" CHECK (("executorId" IS NULL) = ("executedAt" IS NULL) AND ("approverId" IS NULL OR "executedAt" IS NOT NULL)),
  CONSTRAINT "StockTransfer_companyId_originId_fkey" FOREIGN KEY ("companyId", "originId") REFERENCES "Warehouse" ("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "StockTransfer_companyId_destinationId_fkey" FOREIGN KEY ("companyId", "destinationId") REFERENCES "Warehouse" ("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "StockTransfer_companyId_equipmentId_fkey" FOREIGN KEY ("companyId", "equipmentId") REFERENCES "Equipment" ("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "StockTransfer_companyId_originId_executedAt_idx" ON "StockTransfer" ("companyId", "originId", "executedAt");
CREATE INDEX "StockTransfer_companyId_destinationId_executedAt_idx" ON "StockTransfer" ("companyId", "destinationId", "executedAt");
ALTER TABLE "StockMovement" ADD COLUMN "transferId" TEXT;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_companyId_transferId_fkey"
  FOREIGN KEY ("companyId", "transferId") REFERENCES "StockTransfer" ("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "StockMovement_companyId_transferId_idx" ON "StockMovement" ("companyId", "transferId");
COMMIT;
