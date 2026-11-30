INSERT INTO "EmployeeContract" ("companyId", "employeeId", "warehouseId", "manages")
SELECT e."companyId", e.id, e."contractId", true
FROM "Employee" e
JOIN "UserScope" s ON s."companyId" = e."companyId" AND s."employeeId" = e.id
WHERE s.role = 'SUPERVISOR' AND e."contractId" IS NOT NULL
ON CONFLICT ("companyId", "employeeId", "warehouseId") DO NOTHING;
