-- Foto do item no catálogo: uma por item, guardada já reduzida (JPEG, PNG ou WebP de até 3 MB).
CREATE TABLE "EquipmentPhoto" (
    "companyId" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "content" BYTEA NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EquipmentPhoto_pkey" PRIMARY KEY ("companyId", "equipmentId"),
    CONSTRAINT "EquipmentPhoto_companyId_equipmentId_fkey" FOREIGN KEY ("companyId", "equipmentId")
        REFERENCES "Equipment" ("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EquipmentPhoto_valid_content" CHECK (
        "mime" IN ('image/jpeg', 'image/png', 'image/webp')
        AND "sha256" ~ '^[0-9a-f]{64}$'
        AND octet_length("content") BETWEEN 1 AND 3145728
    )
);
