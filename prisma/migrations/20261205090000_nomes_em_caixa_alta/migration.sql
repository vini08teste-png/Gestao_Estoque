-- Padroniza os nomes de colaboradores em caixa alta, incluindo letras acentuadas
-- (translate garante o resultado mesmo se a collation do banco não tratar acentos em upper()).
UPDATE "Employee"
SET "name" = upper(translate(regexp_replace(btrim("name"), '\s+', ' ', 'g'),
  'áàâãäéèêëíìîïóòôõöúùûüçñ', 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ'))
WHERE "name" <> upper(translate(regexp_replace(btrim("name"), '\s+', ' ', 'g'),
  'áàâãäéèêëíìîïóòôõöúùûüçñ', 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ'));
