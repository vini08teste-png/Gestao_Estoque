-- Retirada parcial: o colaborador escolhe quantas unidades da entrega retira de uso.
-- Cada retirada vira um registro próprio (com quantidade e foto) e a entrega guarda quantas unidades retiradas ainda estão com ele.

ALTER TABLE "Delivery" ADD COLUMN "retiredQuantity" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "DeliveryRetirement" ADD COLUMN "id" TEXT;
ALTER TABLE "DeliveryRetirement" ADD COLUMN "quantity" INTEGER;

-- Retiradas existentes valiam para a entrega inteira: a quantidade é o que ainda estava com o colaborador na hora da retirada
-- (entregue, menos faltas da conferência e devoluções registradas antes dela).
UPDATE "DeliveryRetirement" r
SET "id" = r."deliveryId",
    "quantity" = GREATEST(1, LEAST(d."quantity", d."quantity" - d."conferenceMissing"
      - COALESCE((SELECT SUM(x."quantity") FROM "DeliveryReturn" x
          WHERE x."companyId" = r."companyId" AND x."deliveryId" = r."deliveryId" AND x."recordedAt" < r."retiredAt"), 0)
      - COALESCE((SELECT SUM(x."quantity") FROM "IndependentReturn" x
          WHERE x."companyId" = r."companyId" AND x."deliveryId" = r."deliveryId" AND x."recordedAt" < r."retiredAt"), 0)))
FROM "Delivery" d
WHERE d."companyId" = r."companyId" AND d."id" = r."deliveryId";

ALTER TABLE "DeliveryRetirement" ALTER COLUMN "id" SET NOT NULL;
ALTER TABLE "DeliveryRetirement" ALTER COLUMN "quantity" SET NOT NULL;
ALTER TABLE "DeliveryRetirement" ADD CONSTRAINT "DeliveryRetirement_quantity_positive" CHECK ("quantity" > 0);

-- Entregas já retiradas: tudo o que ainda está com o colaborador conta como retirado.
UPDATE "Delivery" d
SET "retiredQuantity" = GREATEST(0, d."quantity" - d."returnedQuantity" - d."replacedWithoutReturn" - d."conferenceMissing")
WHERE EXISTS (SELECT 1 FROM "DeliveryRetirement" r WHERE r."companyId" = d."companyId" AND r."deliveryId" = d."id");

ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_retiredQuantity_valid" CHECK (
  "retiredQuantity" >= 0
  AND "retiredQuantity" <= "quantity" - "returnedQuantity" - "replacedWithoutReturn" - "conferenceMissing"
);

-- A foto passa a pertencer a cada retirada (antes, uma por entrega). As retiradas existentes usam o id da entrega.
ALTER TABLE "RetirementPhoto" ADD COLUMN "retirementId" TEXT;
UPDATE "RetirementPhoto" SET "retirementId" = "deliveryId";
ALTER TABLE "RetirementPhoto" ALTER COLUMN "retirementId" SET NOT NULL;
ALTER TABLE "RetirementPhoto" DROP CONSTRAINT "RetirementPhoto_companyId_deliveryId_fkey";
ALTER TABLE "RetirementPhoto" DROP CONSTRAINT "RetirementPhoto_pkey";
ALTER TABLE "RetirementPhoto" DROP COLUMN "deliveryId";

ALTER TABLE "DeliveryRetirement" DROP CONSTRAINT "DeliveryRetirement_pkey";
ALTER TABLE "DeliveryRetirement" ADD CONSTRAINT "DeliveryRetirement_pkey" PRIMARY KEY ("companyId", "id");
CREATE INDEX "DeliveryRetirement_companyId_deliveryId_idx" ON "DeliveryRetirement" ("companyId", "deliveryId");

ALTER TABLE "RetirementPhoto" ADD CONSTRAINT "RetirementPhoto_pkey" PRIMARY KEY ("companyId", "retirementId");
ALTER TABLE "RetirementPhoto" ADD CONSTRAINT "RetirementPhoto_companyId_retirementId_fkey" FOREIGN KEY ("companyId", "retirementId")
    REFERENCES "DeliveryRetirement" ("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
