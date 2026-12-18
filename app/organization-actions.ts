"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { Prisma } from "@/generated/prisma/client";
import { canAdminister, loginAttemptKey, requireScope, type AccessScope } from "@/lib/auth";
import { db } from "@/lib/db";
import { canAddEmployees, canGrantSupervisorAccess, contractScoped, contractStockWhere, employeeHasDependencies, employeeRemovalSelect, employeesWhere, managedContracts, unitsWhere } from "@/lib/directory";
import { emailAddress, text, validEmail, type FormResult, personName } from "@/lib/forms";
import { finishSave } from "@/lib/form-navigation";
import { roles } from "@/lib/organization";
import { hashPassword, validPassword, verifyPassword } from "@/lib/password";
import { defaultSettings, passwordRule, settingKeys, settingRules, stockMinimumRule, type SystemSettings } from "@/lib/settings";
import type { Role } from "@/generated/prisma/enums";

class FormError extends Error {}

function required(data: FormData, name: string, label: string, max = 120) {
  const value = text(data, name);
  if (!value || value.length > max) throw new FormError(`Preencha ${label} com até ${max} caracteres.`);
  return value;
}

async function save(companyId: string, operation: (tx: Prisma.TransactionClient, actor: string, scope: AccessScope) => Promise<void>,
  allowed = canAdminister): Promise<FormResult> {
  const { scope, viewer } = await requireScope(companyId);
  if (!allowed(scope)) notFound();
  try {
    await db.$transaction(async (tx) => {
      const permitted = await tx.userScope.findUnique({
        where: { companyId_userId: { companyId, userId: viewer.id }, active: true },
        include: { company: true, units: { select: { unitId: true } }, contracts: { select: { warehouseId: true } },
          employee: { select: { id: true, unitId: true, contractId: true, active: true,
          contractLinks: { select: { warehouseId: true, manages: true } } } } },
      });
      if (!permitted || !allowed(permitted)) throw new FormError("Seu acesso foi alterado. Atualize a página.");
      await operation(tx, viewer.id, permitted);
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (error instanceof FormError) return { error: error.message };
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      switch (error.code) {
        case "P2002": return { error: "Já existe um cadastro com esses dados ou o colaborador já está vinculado a outro usuário." };
        case "P2003": return { error: "O registro tem vínculos incompatíveis com esta alteração. Confira a unidade e a equipe." };
        case "P2025": return { error: "Registro indisponível nesta empresa." };
        case "P2034": return { error: "Houve uma alteração simultânea. Atualize a página e tente novamente." };
      }
    }
    throw error;
  }
  revalidatePath("/", "layout");
  return { success: "Alterações salvas." };
}

function settingValue(data: FormData, name: string, rule: { label: string; min: number; max: number; unit: string }) {
  const raw = text(data, name);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < rule.min || value > rule.max) {
    throw new FormError(`${rule.label}: use de ${rule.min.toLocaleString("pt-BR")} a ${rule.max.toLocaleString("pt-BR")} ${rule.unit}.`);
  }
  return value;
}

export async function saveCompany(companyId: string, _: FormResult, data: FormData) {
  const result = await save(companyId, async (tx, actor) => {
    const name = required(data, "name", "o nome");
    const defaultStockMinimum = settingValue(data, "defaultStockMinimum", stockMinimumRule);
    const before = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { name: true, defaultStockMinimum: true } });
    await tx.company.update({ where: { id: companyId }, data: { name, defaultStockMinimum } });
    if (before.defaultStockMinimum !== defaultStockMinimum) await organizationEvent(tx, companyId, actor, companyId, "SETTINGS_CHANGED",
      { changes: [`${stockMinimumRule.label}: ${before.defaultStockMinimum} → ${defaultStockMinimum} ${stockMinimumRule.unit}`] });
  });
  return result; // Fica na tela da Empresa e mostra "Alterações salvas."
}

/** Regras de acesso (login, sessão e senha): só o administrador; valem para todas as empresas e ficam na auditoria de cada uma. */
export async function saveSystemSettings(companyId: string, _: FormResult, data: FormData) {
  return save(companyId, async (tx, actor) => {
    const after = Object.fromEntries(settingKeys.map((key) => [key, settingValue(data, key, settingRules[key])])) as SystemSettings;
    const row = await tx.systemSettings.findUnique({ where: { id: "sistema" } });
    const before = row ? Object.fromEntries(settingKeys.map((key) => [key, row[key]])) as SystemSettings : defaultSettings;
    const changes = settingKeys.filter((key) => before[key] !== after[key])
      .map((key) => `${settingRules[key].label}: ${before[key]} → ${after[key]} ${settingRules[key].unit}`);
    if (!changes.length) return;
    await tx.systemSettings.upsert({ where: { id: "sistema" }, create: { id: "sistema", ...after }, update: after });
    for (const { id } of await tx.company.findMany({ select: { id: true } })) {
      await organizationEvent(tx, id, actor, "sistema", "SETTINGS_CHANGED", { changes, origin: companyId });
    }
  });
}

/**
 * Publica uma nova versão do termo de recebimento. As confirmações seguintes passam a usar o termo com aceite eletrônico;
 * os aceites anteriores guardam a versão que foi lida. Só o administrador.
 */
export async function publishReceiptTerm(companyId: string, expectedVersion: number, _: FormResult, data: FormData) {
  const result = await save(companyId, async (tx, actor) => {
    const content = text(data, "content").replaceAll(String.fromCharCode(13), "").trim();
    if (content.length < 50 || content.length > 20_000) throw new FormError("Informe o texto do termo com 50 a 20.000 caracteres.");
    const latest = await tx.receiptTerm.findFirst({ where: { companyId }, orderBy: { version: "desc" }, select: { version: true, content: true, retiredAt: true } });
    if ((latest?.version ?? 0) !== expectedVersion) throw new FormError("O termo foi alterado por outra pessoa. Atualize a página.");
    if (latest && !latest.retiredAt && latest.content === content) throw new FormError("O texto é igual ao da versão vigente.");
    const version = (latest?.version ?? 0) + 1;
    await tx.receiptTerm.updateMany({ where: { companyId, retiredAt: null }, data: { retiredAt: new Date() } });
    await tx.receiptTerm.create({ data: { companyId, version, content, actorId: actor } });
    await organizationEvent(tx, companyId, actor, companyId, "RECEIPT_TERM_PUBLISHED", { version, previous: latest?.version ?? null });
  });
  if (!result.success) return result;
  redirect(`/${companyId}/empresa?termo=publicado`);
}

/** Desativa o termo vigente: as confirmações seguintes voltam a ser simples. Os aceites registrados não mudam. */
export async function retireReceiptTerm(companyId: string, version: number, _: FormResult) {
  const result = await save(companyId, async (tx, actor) => {
    const retired = await tx.receiptTerm.updateMany({ where: { companyId, version, retiredAt: null }, data: { retiredAt: new Date() } });
    if (retired.count !== 1) throw new FormError("O termo foi alterado por outra pessoa. Atualize a página.");
    await organizationEvent(tx, companyId, actor, companyId, "RECEIPT_TERM_RETIRED", { version });
  });
  if (!result.success) return result;
  redirect(`/${companyId}/empresa?termo=desativado`);
}

export async function saveAlertDays(companyId: string, _: FormResult, data: FormData) {
  const result = await save(companyId, async (tx) => {
    const alertDays = ["short", "medium", "long"].map((name) => Number(text(data, name)));
    const [short, medium, long] = alertDays;
    if (!alertDays.every(Number.isInteger) || short < 1 || long > 365 || short >= medium || medium >= long) {
      throw new FormError("Informe três prazos diferentes, em ordem crescente, entre 1 e 365 dias.");
    }
    await tx.company.update({ where: { id: companyId }, data: { alertDays } });
  });
  return result; // Fica em Alertas e mostra "Alterações salvas."
}

export async function saveUnit(companyId: string, id: string | null, _: FormResult, data: FormData) {
  const result = await save(companyId, async (tx, actor) => {
    // Espaços repetidos e maiúsculas/minúsculas não criam outra unidade: "Unidade  Contagem" = "UNIDADE CONTAGEM".
    const values = { name: required(data, "name", "o nome").replace(/\s+/g, " "), active: data.get("active") === "on" };
    if (await tx.unit.findFirst({ where: { companyId, name: { equals: values.name, mode: "insensitive" }, ...(id && { id: { not: id } }) }, select: { id: true } })) {
      throw new FormError("Já existe uma unidade com este nome.");
    }
    const before = id ? await tx.unit.findUnique({ where: { companyId_id: { companyId, id } }, select: { name: true, active: true } }) : null;
    const unit = id ? await tx.unit.update({ where: { companyId_id: { companyId, id } }, data: values }) : await tx.unit.create({ data: { companyId, ...values } });
    await organizationEvent(tx, companyId, actor, unit.id, id ? "UNIT_UPDATED" : "UNIT_CREATED", { before, after: values });
  });
  return finishSave(result, data, `/${companyId}/unidades`);
}

const contractChangeCancellation = "Cancelado automaticamente por mudança de contrato.";
const deactivationCancellation = "Cancelado automaticamente pelo desligamento do colaborador.";
const openRequestStatuses = ["WAITING_CATALOG", "PENDING_APPROVAL", "WAITING_DELIVERY"] as const;

/**
 * Cancela solicitações abertas na mesma transação da alteração do cadastro, com auditoria por pedido.
 * Pedidos já atendidos não são alcançados porque o atendimento muda a situação para concluída antes de registrar a entrega.
 */
async function cancelOpenRequests(tx: Prisma.TransactionClient, companyId: string, actor: string, employeeId: string,
  where: Prisma.EquipmentRequestWhereInput, reason: string, note: object) {
  const requests = await tx.equipmentRequest.findMany({ where: { AND: [where, { companyId, employeeId, status: { in: [...openRequestStatuses] } }] },
    select: { id: true, status: true, contractId: true } });
  for (const request of requests) {
    const cancelled = await tx.equipmentRequest.updateMany({ where: { companyId, id: request.id, status: request.status },
      data: { status: "CANCELLED", decisionNote: reason } });
    if (cancelled.count !== 1) throw new FormError("Uma solicitação deste colaborador mudou durante a alteração. Atualize a página e tente novamente.");
    await tx.equipmentEvent.create({ data: { companyId, actorId: actor, subjectId: request.id, kind: "CANCELLED", note: JSON.stringify({
      reason, automatic: true, employeeId, previousStatus: request.status, fromContractId: request.contractId, ...note,
    }) } });
  }
  return requests.length;
}

/**
 * Cancela as solicitações abertas dos contratos cujo vínculo com o colaborador foi encerrado.
 * Pedidos antigos sem contrato não são atribuídos a nenhum contrato: ficam para tratamento administrativo em Solicitações.
 */
async function cancelRequestsOfRemovedContracts(tx: Prisma.TransactionClient, companyId: string, actor: string, employeeId: string,
  before: Set<string>, after: Set<string>) {
  const removed = [...before].filter((contract) => !after.has(contract));
  if (!removed.length) return 0;
  const added = [...after].filter((contract) => !before.has(contract));
  return cancelOpenRequests(tx, companyId, actor, employeeId, { contractId: { in: removed } }, contractChangeCancellation, { toContractIds: added });
}

/** Desligamento: todas as solicitações abertas do colaborador são canceladas. */
const cancelRequestsOfDeactivation = (tx: Prisma.TransactionClient, companyId: string, actor: string, employeeId: string) =>
  cancelOpenRequests(tx, companyId, actor, employeeId, {}, deactivationCancellation, { deactivation: true });

export async function saveEmployee(companyId: string, id: string | null, _: FormResult, data: FormData) {
  let cancelledRequests = 0;
  const result = await save(companyId, async (tx, actor, scope) => {
    const unitId = required(data, "unit", "a unidade");
    const contractId = text(data, "contract") || null;
    if (contractScoped(scope) && (!contractId || !managedContracts(scope).includes(contractId))) {
      throw new FormError("Selecione um contrato que você gerencia.");
    }
    const contractorCompany = text(data, "contractorCompany");
    if (contractorCompany.length > 120) throw new FormError("Informe o nome da empresa com até 120 caracteres.");
    const values = {
      unitId,
      contractId,
      ...(data.has("contractorCompany") && { contractorCompany: contractorCompany || null }),
      registration: required(data, "registration", "a matrícula", 32).toUpperCase(),
      name: personName(required(data, "name", "o nome")),
      jobTitle: required(data, "jobTitle", "a função"),
      active: data.get("active") === "on",
    };
    // Unidade inativa só vale para quem já está nela (editar o cadastro antigo); novo vínculo exige unidade ativa.
    const unit = await tx.unit.findFirst({ where: { AND: [unitsWhere(scope), { id: unitId },
      { OR: [{ active: true }, ...(id ? [{ employees: { some: { id } } }] : [])] }] } });
    if (!unit) throw new FormError("Selecione uma unidade ativa no seu escopo.");
    if (contractId && !await tx.warehouse.findFirst({
      where: { companyId, unitId, id: contractId, OR: [
        { active: true, contractNumber: { not: null } },
        ...(id ? [{ employees: { some: { id } } }] : []),
      ] },
      select: { id: true },
    })) throw new FormError("Selecione um contrato ativo da mesma unidade.");
    const previous = id ? await tx.employee.findUnique({ where: { companyId_id: { companyId, id } }, include: { contractLinks: true } }) : null;
    const contractsBefore = new Set([...(previous?.contractId ? [previous.contractId] : []), ...(previous?.contractLinks.map(({ warehouseId }) => warehouseId) ?? [])]);
    let contractsAfter = new Set([...(contractId ? [contractId] : []), ...(previous?.contractLinks.map(({ warehouseId }) => warehouseId) ?? [])]);
    const person = id ? await tx.employee.update({ where: { companyId_id: { companyId, id } }, data: { ...values, supervisorId: null } }) :
      await tx.employee.create({ data: { companyId, ...values } });
    if (!id) await organizationEvent(tx, companyId, actor, person.id, "EMPLOYEE_CREATED", { registration: values.registration, name: values.name });
    if (previous && (previous.unitId !== unitId || previous.contractId !== contractId)) {
      await organizationEvent(tx, companyId, actor, person.id, "EMPLOYEE_LOCATION_CHANGED", {
        before: { unitId: previous.unitId, contractId: previous.contractId }, after: { unitId, contractId },
      });
    }
    if (canAdminister(scope) && data.has("contractLinks")) {
      const linked = [...new Set([...(contractId ? [contractId] : []), ...data.getAll("additionalContract")
        .filter((value): value is string => typeof value === "string" && Boolean(value))])];
      const managed = new Set(data.getAll("managedContract"));
      if ([...managed].some((value) => typeof value !== "string" || !linked.includes(value))) {
        throw new FormError("Vincule o contrato antes de marcar responsabilidade operacional para ele.");
      }
      const available = await tx.warehouse.findMany({ where: { companyId, id: { in: linked },
        OR: [{ active: true, unit: { active: true }, contractNumber: { not: null } },
          { employeeLinks: { some: { employeeId: person.id } } }, { id: contractId ?? "" }] },
        select: { id: true, active: true, unit: { select: { active: true } } } });
      if (available.length !== linked.length) throw new FormError("Selecione contratos disponíveis nesta empresa.");
      const oldLinks = new Map(previous?.contractLinks.map((link) => [link.warehouseId, link.manages]));
      if (available.some((contract) => (!contract.active || !contract.unit.active) &&
        ((managed.has(contract.id) && oldLinks.get(contract.id) !== true) || (values.active && previous?.active === false)))) {
        throw new FormError("Remova os contratos encerrados ou indisponíveis antes de criar responsabilidades ou reativar o cadastro.");
      }
      for (const warehouseId of new Set([...oldLinks.keys(), ...linked])) {
        const before = oldLinks.get(warehouseId) ?? null;
        const after = linked.includes(warehouseId) ? managed.has(warehouseId) : null;
        if (before !== after) await organizationEvent(tx, companyId, actor, person.id, "EMPLOYEE_CONTRACT_CHANGED", { contractId: warehouseId, before, after });
      }
      contractsAfter = new Set(linked);
      await tx.employeeContract.deleteMany({ where: { companyId, employeeId: person.id } });
      if (linked.length) await tx.employeeContract.createMany({ data: linked.map((warehouseId) => ({
        companyId, employeeId: person.id, warehouseId, manages: managed.has(warehouseId),
      })) });
      if (!linked.some((warehouseId) => managed.has(warehouseId))) {
        const supervisor = await tx.userScope.findFirst({ where: { companyId, employeeId: person.id, active: true, role: "SUPERVISOR" } });
        if (supervisor) throw new FormError("Marque pelo menos um contrato de responsabilidade operacional ou altere o perfil em Acessos e perfis.");
      }
    }
    if (previous?.active && !values.active) {
      // Desligar pelo "Editar" tem o mesmo efeito do "Apagar → Desativar": acesso desativado e registro na auditoria.
      const access = await tx.userScope.findFirst({ where: { companyId, employeeId: person.id }, select: { userId: true, active: true } });
      if (access?.userId === actor) throw new FormError("Outro administrador precisa alterar o cadastro vinculado à sua conta.");
      if (access?.active) await tx.userScope.update({ where: { companyId_userId: { companyId, userId: access.userId } }, data: { active: false } });
      await organizationEvent(tx, companyId, actor, person.id, "EMPLOYEE_DEACTIVATED", {
        before: { active: true, accessActive: access?.active ?? null }, after: { active: false, accessActive: access ? false : null },
      });
      cancelledRequests = await cancelRequestsOfDeactivation(tx, companyId, actor, person.id);
    } else if (previous && !previous.active && values.active) {
      await organizationEvent(tx, companyId, actor, person.id, "EMPLOYEE_REACTIVATED", { registration: values.registration });
      cancelledRequests = await cancelRequestsOfRemovedContracts(tx, companyId, actor, person.id, contractsBefore, contractsAfter);
    } else if (previous) cancelledRequests = await cancelRequestsOfRemovedContracts(tx, companyId, actor, person.id, contractsBefore, contractsAfter);
  }, id ? canAdminister : canAddEmployees);
  if (result.success && cancelledRequests) {
    const what = cancelledRequests === 1 ? "1 solicitação anterior foi cancelada." : `${cancelledRequests} solicitações anteriores foram canceladas.`;
    const message = `${data.get("active") === "on" ? "Contrato atualizado." : "Desligamento registrado."} ${what}`;
    if (data.get("continue") !== "on") redirect(`/${companyId}/colaboradores?${data.get("active") === "on" ? "" : "resultado=desativado&"}cancelados=${cancelledRequests}`);
    return { success: message };
  }
  return finishSave(result, data, `/${companyId}/colaboradores`);
}

export async function removeEmployee(companyId: string, id: string, mode: "delete" | "deactivate", _: FormResult) {
  let cancelled = 0;
  const result = await save(companyId, async (tx, actor) => {
    const key = { companyId_id: { companyId, id } };
    const employee = await tx.employee.findUnique({ where: key, select: employeeRemovalSelect });
    if (!employee) throw new FormError("Colaborador indisponível nesta empresa.");
    if (employee.scope?.userId === actor) throw new FormError("Outro administrador precisa alterar o cadastro vinculado à sua conta.");
    if (mode === "delete") {
      if (employeeHasDependencies(employee)) throw new FormError("Este cadastro tem vínculos. Reabra a confirmação para desativá-lo.");
      await tx.employee.delete({ where: key });
      await organizationEvent(tx, companyId, actor, id, "EMPLOYEE_REMOVED", { registration: employee.registration });
      return;
    }
    await tx.employee.update({ where: key, data: { active: false } });
    cancelled = await cancelRequestsOfDeactivation(tx, companyId, actor, id);
    if (employee.scope?.active) {
      await tx.userScope.update({
        where: { companyId_userId: { companyId, userId: employee.scope.userId } },
        data: { active: false },
      });
    }
    await organizationEvent(tx, companyId, actor, id, "EMPLOYEE_DEACTIVATED", {
      before: { active: employee.active, accessActive: employee.scope?.active ?? null },
      after: { active: false, accessActive: employee.scope ? false : null },
    });
  });
  if (result.success) redirect(`/${companyId}/colaboradores?resultado=${mode === "delete" ? "apagado" : "desativado"}${cancelled ? `&cancelados=${cancelled}` : ""}`);
  return result;
}

async function createUser(tx: Prisma.TransactionClient, email: string, password: FormDataEntryValue | null) {
  const rule = await passwordRule();
  if (typeof password !== "string" || !validPassword(password, rule.min)) {
    throw new FormError(`Um novo usuário precisa de uma senha inicial com ${rule.text} caracteres.`);
  }
  return tx.user.create({
    data: { email, passwordHash: await hashPassword(password), mustChangePassword: true }, select: { id: true },
  });
}

async function organizationEvent(tx: Prisma.TransactionClient, companyId: string, actorId: string,
  subjectId: string, kind: string, note: object) {
  await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId, kind, note: JSON.stringify(note) } });
}

export async function grantSupervisorAccess(companyId: string, employeeId: string, _: FormResult, data: FormData) {
  return save(companyId, async (tx, actor, scope) => {
    const employee = await tx.employee.findFirst({
      where: { ...employeesWhere(scope), id: employeeId, active: true },
      select: { id: true, name: true, contractId: true, contractLinks: true,
        scope: { select: { userId: true, active: true, role: true } } },
    });
    if (!employee) throw new FormError("Colaborador ativo indisponível nas suas unidades.");
    const access = employee.scope;
    if (access && (!access.active || !["EMPLOYEE", "SUPERVISOR"].includes(access.role))) {
      throw new FormError("Revise o perfil desta pessoa em Acessos e perfis.");
    }
    const eligible = await tx.warehouse.findMany({
      where: { companyId, active: true, ...contractStockWhere(scope), unit: { ...unitsWhere(scope), active: true },
        OR: [{ id: employee.contractId ?? "" }, { employeeLinks: { some: { employeeId } } }] },
      select: { id: true },
    });
    const allowed = new Set(eligible.map(({ id }) => id));
    const selected = new Set(data.getAll("managedContract"));
    if ([...selected].some((id) => typeof id !== "string" || !allowed.has(id))) {
      throw new FormError("Selecione apenas contratos ativos do colaborador nas suas unidades.");
    }
    const before = new Set(employee.contractLinks.filter(({ manages }) => manages).map(({ warehouseId }) => warehouseId));
    for (const { id } of eligible) {
      const after = selected.has(id);
      if (before.has(id) === after) continue;
      const key = { companyId, employeeId, warehouseId: id };
      await tx.employeeContract.upsert({ where: { companyId_employeeId_warehouseId: key },
        create: { ...key, manages: after }, update: { manages: after } });
      await organizationEvent(tx, companyId, actor, employeeId, "OPERATIONAL_RESPONSIBILITY_CHANGED",
        { contractId: id, before: before.has(id), after });
    }
    const hasAssignment = selected.size > 0 || [...before].some((id) => !allowed.has(id));
    if (!access && !hasAssignment) throw new FormError("Selecione pelo menos um contrato para conceder acesso.");
    const role = hasAssignment ? "SUPERVISOR" : "EMPLOYEE";
    if (access) {
      if (role === access.role) return;
      // A alteração vale somente para esta empresa: o vínculo de acesso é por empresa e os demais
      // campos (unidades, outras empresas, conta e histórico) permanecem como estavam.
      // Sem vínculo ativo de colaborador, a conta não recebe o portal pessoal: o acesso nesta empresa
      // fica desativado até que um administrador decida o perfil em Acessos e perfis.
      const workLinks = employee.contractLinks.filter(({ manages }) => !manages).map(({ warehouseId }) => warehouseId);
      const collaborator = role === "SUPERVISOR" || await tx.warehouse.count({ where: { companyId, active: true, unit: { active: true },
        id: { in: [...(employee.contractId ? [employee.contractId] : []), ...workLinks] } } }) > 0;
      await tx.userScope.update({
        where: { companyId_userId: { companyId, userId: access.userId } },
        data: { role, ...(!collaborator && { active: false }) },
      });
      await organizationEvent(tx, companyId, actor, employeeId, "ACCESS_CHANGED", {
        userId: access.userId, before: access.role, after: role, operationalAssignments: hasAssignment,
        ...(!collaborator && { accessActive: false, reason: "sem-vinculo-ativo-de-colaborador" }),
      });
      return;
    }
    const email = emailAddress(data);
    if (!validEmail(email)) throw new FormError("Informe um e-mail válido.");
    if (await tx.user.findUnique({ where: { email }, select: { id: true } })) {
      throw new FormError("Este e-mail já tem uma conta. Revise o vínculo em Acessos e perfis.");
    }
    const user = await createUser(tx, email, data.get("password"));
    await tx.userScope.create({
      data: { companyId, userId: user.id, employeeId, name: employee.name, role, allUnits: false },
    });
    await organizationEvent(tx, companyId, actor, employeeId, "ACCESS_CHANGED", { userId: user.id, before: null, after: role });
  }, canGrantSupervisorAccess);
}

export async function saveUser(companyId: string, id: string | null, _: FormResult, data: FormData) {
  const result = await save(companyId, async (tx, actor) => {
    const name = required(data, "name", "o nome");
    const role = text(data, "role") as Role;
    if (!Object.hasOwn(roles, role)) throw new FormError("Selecione um perfil.");
    if (role === "WAREHOUSE" && (!id || (await tx.userScope.findUnique({ where: { companyId_userId: { companyId, userId: id } }, select: { role: true } }))?.role !== "WAREHOUSE")) {
      throw new FormError("O perfil Operador de estoque não é mais oferecido. Use Gestor ou R.O.");
    }
    const active = data.get("active") === "on";
    const usesEmployee = role === "EMPLOYEE" || role === "SUPERVISOR";
    if (id === actor && (!active || role !== "ADMIN")) {
      throw new FormError("Outra conta administradora precisa alterar o seu próprio acesso.");
    }
    // Gestor: unidades inteiras (inclusive contratos novos) ou contratos específicos, mesmo em unidades diferentes.
    const byContract = role === "MANAGER" && data.get("managerMode") === "contracts";
    const allUnits = role === "ADMIN" || (!usesEmployee && !byContract && data.get("allUnits") === "on");
    const unitIds = allUnits || usesEmployee || byContract ? [] :
      [...new Set(data.getAll("units").filter((unit): unit is string => typeof unit === "string"))];
    const contractIds = byContract ? [...new Set(data.getAll("contracts").filter((value): value is string => typeof value === "string"))] : [];
    if (byContract && !contractIds.length) throw new FormError("Selecione pelo menos um contrato.");
    if (!allUnits && !usesEmployee && !byContract && !unitIds.length) throw new FormError("Selecione pelo menos uma unidade.");
    if (unitIds.length && await tx.unit.count({ where: { companyId, id: { in: unitIds } } }) !== unitIds.length) {
      throw new FormError("Selecione apenas unidades desta empresa.");
    }
    if (contractIds.length && await tx.warehouse.count({ where: { companyId, id: { in: contractIds } } }) !== contractIds.length) {
      throw new FormError("Selecione apenas contratos desta empresa.");
    }
    const employeeId = usesEmployee ? required(data, "employee", "o vínculo com um colaborador") : text(data, "employee") || null;
    const employee = employeeId ? await tx.employee.findUnique({ where: { companyId_id: { companyId, id: employeeId } }, include: { contractLinks: true } }) : null;
    if (employeeId && !employee) {
      throw new FormError("Selecione um colaborador desta empresa.");
    }
    if (role === "SUPERVISOR" && active && !employee?.contractLinks.some(({ manages }) => manages)) {
      if (!employee?.contractId) throw new FormError("Marque um contrato de responsabilidade operacional no cadastro do colaborador.");
      const key = { companyId, employeeId: employee.id, warehouseId: employee.contractId };
      const available = await tx.warehouse.findFirst({ where: { companyId, id: key.warehouseId, active: true, unit: { active: true } } });
      if (!available) throw new FormError("Selecione um contrato ativo para o R.O.");
      await tx.employeeContract.upsert({ where: { companyId_employeeId_warehouseId: key }, create: { ...key, manages: true }, update: { manages: true } });
      await organizationEvent(tx, companyId, actor, employee.id, "OPERATIONAL_RESPONSIBILITY_CHANGED",
        { contractId: key.warehouseId, before: false, after: true });
    }
    const values = { name, role, active, allUnits, employeeId };
    if (id) {
      const before = await tx.userScope.findUniqueOrThrow({ where: { companyId_userId: { companyId, userId: id } },
        select: { role: true, active: true, allUnits: true, employeeId: true, units: { select: { unitId: true } }, contracts: { select: { warehouseId: true } } } });
      await tx.userScope.update({
        where: { companyId_userId: { companyId, userId: id } },
        data: { ...values, units: { deleteMany: {}, createMany: { data: unitIds.map((unitId) => ({ unitId })) } },
          contracts: { deleteMany: {}, createMany: { data: contractIds.map((warehouseId) => ({ warehouseId })) } } },
      });
      await organizationEvent(tx, companyId, actor, id, "ACCESS_CHANGED", { before, after: { ...values, unitIds, contractIds } });
      return;
    }
    const email = emailAddress(data);
    if (!validEmail(email)) throw new FormError("Informe um e-mail válido.");
    const existing = await tx.user.findUnique({ where: { email }, select: { id: true } });
    const password = data.get("password");
    if (existing && password) throw new FormError("Para vincular uma conta existente, deixe a senha inicial em branco.");
    const user = existing ?? await createUser(tx, email, password);
    await tx.userScope.create({
      data: { companyId, userId: user.id, ...values, units: { createMany: { data: unitIds.map((unitId) => ({ unitId })) } },
        contracts: { createMany: { data: contractIds.map((warehouseId) => ({ warehouseId })) } } },
    });
    await organizationEvent(tx, companyId, actor, user.id, "ACCESS_CHANGED", { before: null, after: { ...values, unitIds, contractIds } });
  });
  return finishSave(result, data, `/${companyId}/usuarios`);
}

export async function removeUserAccess(companyId: string, userId: string, _: FormResult) {
  const result = await save(companyId, async (tx, actor) => {
    if (actor === userId) throw new FormError("Outro administrador precisa remover o seu acesso.");
    const before = await tx.userScope.delete({ where: { companyId_userId: { companyId, userId } } });
    await organizationEvent(tx, companyId, actor, userId, "ACCESS_REMOVED", { before, after: null });
  });
  if (result.success) redirect(`/${companyId}/usuarios?resultado=apagado`);
  return result;
}

export async function resetUserPassword(companyId: string, userId: string, _: FormResult, data: FormData) {
  return save(companyId, async (tx, actor) => {
    if (actor === userId) throw new FormError("Use Trocar senha no menu da sua conta.");
    const password = data.get("temporaryPassword");
    const rule = await passwordRule();
    if (typeof password !== "string" || !validPassword(password, rule.min)) throw new FormError(`Informe uma senha temporária de ${rule.text} caracteres.`);
    const target = await tx.user.findUnique({
      where: { id: userId }, select: { email: true, scopes: { select: { companyId: true } }, passwordHash: true },
    });
    if (!target?.scopes.some((scope) => scope.companyId === companyId)) throw new FormError("Conta indisponível nesta empresa.");
    const administered = await tx.userScope.count({
      where: { userId: actor, active: true, role: "ADMIN", allUnits: true, companyId: { in: target.scopes.map((scope) => scope.companyId) } },
    });
    if (administered !== target.scopes.length) throw new FormError("A redefinição precisa de um administrador com acesso a todas as empresas desta conta.");
    if (await verifyPassword(password, target.passwordHash)) throw new FormError("Defina uma senha temporária diferente da atual.");
    const passwordHash = await hashPassword(password);
    await tx.user.update({ where: { id: userId }, data: { passwordHash, mustChangePassword: true } });
    await tx.session.deleteMany({ where: { userId } });
    // A senha temporária libera na hora o bloqueio por tentativas erradas.
    await tx.loginAttempt.deleteMany({ where: { key: { in: [loginAttemptKey(target.email), loginAttemptKey(`password-change:${userId}`)] } } });
    // Ação sensível: fica na auditoria (sem a senha, claro).
    await organizationEvent(tx, companyId, actor, userId, "USER_PASSWORD_RESET", { email: target.email });
  });
}
