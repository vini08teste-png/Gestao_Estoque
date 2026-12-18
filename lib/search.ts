import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { db } from "./db";

/** Texto para comparar sem acento e sem maiúsculas: "José da Conceição" → "jose da conceicao". */
export const foldText = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("pt-BR");

// translate() troca cada letra acentuada (maiúscula e minúscula) pela letra sem acento; lower() depois só lida com ASCII,
// então funciona em qualquer codificação ou idioma do banco. Sem extensão do Postgres.
const accented = "ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ";
const plain = [...accented].map(foldText).join("");
const pattern = (search: string) => `%${foldText(search).replace(/[\\%_]/g, "\\$&")}%`;
const folded = (column: Prisma.Sql) => Prisma.sql`lower(translate(${column}, ${accented}, ${plain}))`;

/** Colaboradores da empresa cujo nome, matrícula ou empresa contratada contém a busca, ignorando acentos. */
export async function employeeIdsMatching(companyId: string, search: string) {
  const like = pattern(search);
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Employee" WHERE "companyId" = ${companyId} AND (
      ${folded(Prisma.sql`name`)} LIKE ${like} OR ${folded(Prisma.sql`registration`)} LIKE ${like}
      OR ${folded(Prisma.sql`coalesce("contractorCompany", '')`)} LIKE ${like})`;
  return rows.map(({ id }) => id);
}

/** Itens do cadastro cujo nome contém a busca, ignorando acentos ("oculos" acha "ÓCULOS"). */
export async function equipmentIdsMatching(companyId: string, search: string) {
  const like = pattern(search);
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Equipment" WHERE "companyId" = ${companyId} AND ${folded(Prisma.sql`name`)} LIKE ${like}`;
  return rows.map(({ id }) => id);
}
