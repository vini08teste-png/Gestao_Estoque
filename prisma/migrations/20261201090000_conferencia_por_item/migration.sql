-- Conferência inicial por colaborador e item.
-- Migração somente aditiva: a coluna "conferenceUnregistered" deixa de ser usada pelo aplicativo,
-- mas permanece no banco para que a versão anterior continue funcionando durante a publicação.
BEGIN;

ALTER TABLE "Delivery" ADD COLUMN "conferenceAt" TIMESTAMP(3);

UPDATE "Delivery" d
SET "conferenceAt" = e."checkedAt"
FROM (
  SELECT "companyId", "subjectId", MAX("occurredAt") AS "checkedAt"
  FROM "EquipmentEvent"
  WHERE kind IN ('EQUIPMENT_CHECKED', 'EQUIPMENT_CHECK_CORRECTED')
  GROUP BY "companyId", "subjectId"
) e
WHERE d."companyId" = e."companyId" AND d.id = e."subjectId" AND d."conferenceRevision" > 0;

UPDATE "Delivery" SET "conferenceAt" = "createdAt"
WHERE "conferenceRevision" > 0 AND "conferenceAt" IS NULL;

CREATE TABLE "UnregisteredEquipment" (
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "equipmentId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "actorId" TEXT NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UnregisteredEquipment_pkey" PRIMARY KEY ("companyId", "employeeId", "equipmentId"),
  CONSTRAINT "UnregisteredEquipment_quantity" CHECK ("quantity" > 0 AND "quantity" <= 1000),
  CONSTRAINT "UnregisteredEquipment_employee_fkey" FOREIGN KEY ("companyId", "employeeId")
    REFERENCES "Employee" ("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "UnregisteredEquipment_equipment_fkey" FOREIGN KEY ("companyId", "equipmentId")
    REFERENCES "Equipment" ("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "UnregisteredEquipment_actorId_fkey" FOREIGN KEY ("actorId")
    REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

COMMIT;
