import type { Role } from "@/generated/prisma/enums";

export const roles: Record<Role, string> = {
  ADMIN: "Administrador",
  MANAGER: "Gestor",
  SUPERVISOR: "Responsável Operacional (R.O.)",
  WAREHOUSE: "Operador de estoque",
  EMPLOYEE: "Colaborador",
};

/** Perfis oferecidos ao criar ou trocar um acesso. O operador de estoque é redundante com o R.O.: some da lista,
 * mas quem já tem esse perfil continua funcionando até o administrador escolher outro. */
export const assignableRoles = (current?: Role) =>
  (Object.keys(roles) as Role[]).filter((role) => role !== "WAREHOUSE" || current === "WAREHOUSE");

export const companyBrands = {
  tsa: { label: "TSA", color: "#a51e22" },
  lynx: { label: "TSA Lynx", color: "#303d82" },
};

export const inventoryTitle = "Estoque";
export const personalEquipmentTitle = "Meus EPIs";
export const personalRequestsTitle = "Meus pedidos";
export const deliveryHistoryTitle = "Histórico de entregas";
export const contractNumberLabel = "Número do contrato";

export function employeeCompanyName(company: string, contractorCompany?: string | null) {
  return contractorCompany?.trim() || company;
}

export function stockContractLabel(stock: { contractNumber: string | null; name: string }) {
  return stock.contractNumber ?? `${stock.name} · Contrato não informado`;
}
export const itemCatalogTitle = "Cadastro de itens";
/** Vitrine dos itens com foto, só para o colaborador (o cadastro e a foto ficam em "Cadastro de itens"). */
export const itemShowcaseTitle = "Catálogo de itens";

export const operationRequestTab = (role: Role) => role === "SUPERVISOR" ? "Da equipe" : role === "ADMIN" ? "Da operação" : "Para atender";

export function isCompany(id: string): id is keyof typeof companyBrands {
  return Object.hasOwn(companyBrands, id);
}
