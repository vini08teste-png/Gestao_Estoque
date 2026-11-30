BEGIN;
ALTER TABLE "Delivery" ADD COLUMN "trackedUsage" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Delivery" ALTER COLUMN "trackedUsage" SET DEFAULT true;
ALTER TABLE "Delivery" ADD COLUMN "replacedWithoutReturn" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_usage_balance"
  CHECK ("replacedWithoutReturn" >= 0 AND "returnedQuantity" + "replacedWithoutReturn" <= "quantity");
ALTER TABLE "EquipmentRequest" ADD COLUMN "returnException" TEXT;
COMMIT;
