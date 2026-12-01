-- Etapa final da refatoração operacional.
-- Migração somente aditiva: devoluções independentes e estoque mínimo por contrato.
BEGIN;

CREATE TABLE "IndependentReturn" (
  "companyId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "deliveryId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "returnedAt" DATE NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "condition" TEXT NOT NULL,
  "warehouseId" TEXT,
  "lotId" TEXT,
  CONSTRAINT "IndependentReturn_pkey" PRIMARY KEY ("companyId", "id"),
  CONSTRAINT "IndependentReturn_quantity" CHECK ("quantity" > 0),
  CONSTRAINT "IndependentReturn_condition" CHECK ("condition" IN ('apto', 'indisponivel')),
  CONSTRAINT "IndependentReturn_stock_target" CHECK (
    ("condition" = 'apto' AND "warehouseId" IS NOT NULL AND "lotId" IS NOT NULL) OR
    ("condition" = 'indisponivel' AND ("warehouseId" IS NULL) = ("lotId" IS NULL))
  ),
  CONSTRAINT "IndependentReturn_delivery_fkey" FOREIGN KEY ("companyId", "deliveryId")
    REFERENCES "Delivery" ("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "IndependentReturn_actorId_fkey" FOREIGN KEY ("actorId")
    REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "IndependentReturn_stock_fkey" FOREIGN KEY ("companyId", "warehouseId", "lotId")
    REFERENCES "Stock" ("companyId", "warehouseId", "lotId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "IndependentReturn_companyId_deliveryId_idx" ON "IndependentReturn" ("companyId", "deliveryId");

ALTER TABLE "StockMovement" ADD COLUMN "returnId" TEXT;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_companyId_returnId_fkey"
  FOREIGN KEY ("companyId", "returnId") REFERENCES "IndependentReturn" ("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "StockMovement_companyId_returnId_idx" ON "StockMovement" ("companyId", "returnId");
ALTER TABLE "StockMovement" DROP CONSTRAINT "StockMovement_exclusive_origin";
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_exclusive_origin"
  CHECK (num_nonnulls("deliveryId", "transferId", "returnId") + "adjustment"::int <= 1);
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_return_credit"
  CHECK ("returnId" IS NULL OR "delta" > 0);

CREATE TABLE "ContractStockMinimum" (
  "companyId" TEXT NOT NULL,
  "warehouseId" TEXT NOT NULL,
  "equipmentId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  CONSTRAINT "ContractStockMinimum_pkey" PRIMARY KEY ("companyId", "warehouseId", "equipmentId"),
  CONSTRAINT "ContractStockMinimum_quantity" CHECK ("quantity" >= 0 AND "quantity" <= 1000000),
  CONSTRAINT "ContractStockMinimum_warehouse_fkey" FOREIGN KEY ("companyId", "warehouseId")
    REFERENCES "Warehouse" ("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ContractStockMinimum_equipment_fkey" FOREIGN KEY ("companyId", "equipmentId")
    REFERENCES "Equipment" ("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

COMMIT;
