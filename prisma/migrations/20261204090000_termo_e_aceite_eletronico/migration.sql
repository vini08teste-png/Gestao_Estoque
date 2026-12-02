-- Termo de recebimento versionado por empresa e aceite eletrônico com selo, código curto e evidências.
-- Aditiva: aceites antigos (demonstração) continuam com os campos de DeliveryReceipt.
BEGIN;
CREATE TABLE "ReceiptTerm" (
  "companyId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "content" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "retiredAt" TIMESTAMP(3),
  CONSTRAINT "ReceiptTerm_pkey" PRIMARY KEY ("companyId", "version"),
  CONSTRAINT "ReceiptTerm_version" CHECK ("version" > 0),
  CONSTRAINT "ReceiptTerm_content" CHECK (char_length("content") BETWEEN 50 AND 20000),
  CONSTRAINT "ReceiptTerm_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ReceiptTerm_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "ReceiptAcceptance" (
  "companyId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "termVersion" INTEGER NOT NULL,
  "actorId" TEXT NOT NULL,
  "confirmedAt" TIMESTAMP(3) NOT NULL,
  "signedContent" TEXT NOT NULL,
  "signatureHash" TEXT NOT NULL,
  "seal" TEXT NOT NULL,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  CONSTRAINT "ReceiptAcceptance_pkey" PRIMARY KEY ("companyId", "id"),
  CONSTRAINT "ReceiptAcceptance_term_fkey" FOREIGN KEY ("companyId", "termVersion") REFERENCES "ReceiptTerm" ("companyId", "version") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ReceiptAcceptance_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ReceiptAcceptance_code_key" ON "ReceiptAcceptance" ("code");

ALTER TABLE "DeliveryReceipt" ADD COLUMN "acceptanceId" TEXT;
ALTER TABLE "DeliveryReceipt" ADD CONSTRAINT "DeliveryReceipt_acceptance_fkey" FOREIGN KEY ("companyId", "acceptanceId")
  REFERENCES "ReceiptAcceptance" ("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "DeliveryReceipt_companyId_acceptanceId_idx" ON "DeliveryReceipt" ("companyId", "acceptanceId");
COMMIT;
