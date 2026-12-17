-- Configurações na tela (só administrador). Os padrões são os mesmos valores que eram fixos no código: nada muda até alguém salvar.
ALTER TABLE "Company" ADD COLUMN "defaultStockMinimum" INTEGER NOT NULL DEFAULT 5;

CREATE TABLE "SystemSettings" (
    "id" TEXT NOT NULL DEFAULT 'sistema',
    "loginLimit" INTEGER NOT NULL DEFAULT 10,
    "loginWindowMinutes" INTEGER NOT NULL DEFAULT 15,
    "sessionHours" INTEGER NOT NULL DEFAULT 12,
    "employeeSessionDays" INTEGER NOT NULL DEFAULT 7,
    "passwordMin" INTEGER NOT NULL DEFAULT 6,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SystemSettings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SystemSettings_single_row" CHECK ("id" = 'sistema'),
    CONSTRAINT "SystemSettings_valid_values" CHECK ("loginLimit" BETWEEN 3 AND 50 AND "loginWindowMinutes" BETWEEN 5 AND 1440
      AND "sessionHours" BETWEEN 1 AND 72 AND "employeeSessionDays" BETWEEN 1 AND 30 AND "passwordMin" BETWEEN 6 AND 32)
);

ALTER TABLE "Company" ADD CONSTRAINT "Company_default_stock_minimum" CHECK ("defaultStockMinimum" BETWEEN 0 AND 1000000);
