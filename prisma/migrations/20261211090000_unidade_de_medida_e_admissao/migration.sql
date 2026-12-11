-- Unidade de medida do item (como na ficha em papel) e data de admissão do colaborador. Aditiva.
ALTER TABLE "Equipment" ADD COLUMN "measureUnit" TEXT NOT NULL DEFAULT 'UN';
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_measureUnit" CHECK ("measureUnit" IN ('UN', 'PAR', 'KIT', 'CJ', 'CX', 'M'));
ALTER TABLE "Employee" ADD COLUMN "admissionDate" DATE;
