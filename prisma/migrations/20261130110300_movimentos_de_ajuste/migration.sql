BEGIN;
ALTER TABLE "StockMovement" ADD COLUMN "adjustment" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StockMovement" DROP CONSTRAINT "StockMovement_delta_sign";
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_delta_sign"
  CHECK ("delta" > 0 OR ("delta" < 0 AND ("deliveryId" IS NOT NULL OR "transferId" IS NOT NULL OR "adjustment")));
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_exclusive_origin"
  CHECK (num_nonnulls("deliveryId", "transferId") + "adjustment"::int <= 1);
COMMIT;
