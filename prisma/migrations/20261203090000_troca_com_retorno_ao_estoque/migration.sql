-- Troca com devolução: o item antigo pode voltar ao estoque (apto) ou seguir para descarte.
-- Aditiva: registros existentes ficam como descarte; o código anterior continua inserindo sem condição.
BEGIN;
ALTER TABLE "DeliveryReturn" ADD COLUMN "condition" TEXT NOT NULL DEFAULT 'descarte';
ALTER TABLE "DeliveryReturn" ADD COLUMN "warehouseId" TEXT;
ALTER TABLE "DeliveryReturn" ADD COLUMN "lotId" TEXT;
ALTER TABLE "DeliveryReturn" ADD CONSTRAINT "DeliveryReturn_condition"
  CHECK ("condition" IN ('descarte', 'apto'));
ALTER TABLE "DeliveryReturn" ADD CONSTRAINT "DeliveryReturn_apto_lot"
  CHECK (("condition" = 'apto') = ("warehouseId" IS NOT NULL AND "lotId" IS NOT NULL)
    AND ("warehouseId" IS NULL) = ("lotId" IS NULL));
ALTER TABLE "DeliveryReturn" ADD CONSTRAINT "DeliveryReturn_stock_fkey" FOREIGN KEY ("companyId", "warehouseId", "lotId")
  REFERENCES "Stock" ("companyId", "warehouseId", "lotId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StockMovement" ADD COLUMN "tradeReturnId" TEXT;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_companyId_tradeReturnId_fkey"
  FOREIGN KEY ("companyId", "tradeReturnId") REFERENCES "DeliveryReturn" ("companyId", "requestId") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "StockMovement_companyId_tradeReturnId_idx" ON "StockMovement" ("companyId", "tradeReturnId");
ALTER TABLE "StockMovement" DROP CONSTRAINT "StockMovement_exclusive_origin";
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_exclusive_origin"
  CHECK (num_nonnulls("deliveryId", "transferId", "returnId", "tradeReturnId") + "adjustment"::int <= 1);
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_trade_return_credit"
  CHECK ("tradeReturnId" IS NULL OR "delta" > 0);
COMMIT;
