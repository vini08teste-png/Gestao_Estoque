-- LGPD: remove a data de admissão, que deixou de ser usada (coluna sem dados).
ALTER TABLE "Employee" DROP COLUMN IF EXISTS "admissionDate";
