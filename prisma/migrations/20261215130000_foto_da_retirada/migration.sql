-- Foto opcional na retirada de uso do item (mesmas regras da foto da troca).
CREATE TABLE "RetirementPhoto" (
    "companyId" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "content" BYTEA NOT NULL,

    CONSTRAINT "RetirementPhoto_pkey" PRIMARY KEY ("companyId", "deliveryId"),
    CONSTRAINT "RetirementPhoto_companyId_deliveryId_fkey" FOREIGN KEY ("companyId", "deliveryId")
        REFERENCES "DeliveryRetirement" ("companyId", "deliveryId") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "RetirementPhoto_valid_content" CHECK (
        "mime" IN ('image/jpeg', 'image/png', 'image/webp')
        AND "sha256" ~ '^[0-9a-f]{64}$'
        AND octet_length("content") BETWEEN 1 AND 3145728
    )
);
