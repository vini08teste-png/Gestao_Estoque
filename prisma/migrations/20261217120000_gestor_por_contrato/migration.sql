-- Gestor por contratos: acesso a contratos específicos, mesmo em unidades diferentes.
-- Tabela nova e vazia: nenhum acesso atual muda.
CREATE TABLE "ScopeContract" (
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,

    CONSTRAINT "ScopeContract_pkey" PRIMARY KEY ("companyId","userId","warehouseId")
);

CREATE INDEX "ScopeContract_companyId_warehouseId_idx" ON "ScopeContract"("companyId", "warehouseId");

ALTER TABLE "ScopeContract" ADD CONSTRAINT "ScopeContract_companyId_userId_fkey" FOREIGN KEY ("companyId", "userId") REFERENCES "UserScope"("companyId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ScopeContract" ADD CONSTRAINT "ScopeContract_companyId_warehouseId_fkey" FOREIGN KEY ("companyId", "warehouseId") REFERENCES "Warehouse"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
