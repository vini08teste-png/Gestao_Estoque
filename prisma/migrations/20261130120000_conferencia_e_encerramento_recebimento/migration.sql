BEGIN;
ALTER TABLE "Delivery"
  ADD COLUMN "conferenceRevision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "conferenceMissing" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "conferenceUnregistered" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "receiptClosureReason" TEXT,
  ADD CONSTRAINT "Delivery_conference_balance" CHECK (
    "conferenceRevision" >= 0 AND "conferenceMissing" >= 0 AND
    ("conferenceRevision" > 0 OR "conferenceMissing" = 0) AND
    "conferenceMissing" <= "quantity" - "returnedQuantity" - "replacedWithoutReturn"
  ),
  ADD CONSTRAINT "Delivery_receipt_closure_reason" CHECK ("receiptClosureReason" IN ('desligamento', 'sem-contato', 'outro'));
COMMIT;
