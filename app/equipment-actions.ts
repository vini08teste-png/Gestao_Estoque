"use server";

import { createHash, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { Prisma } from "@/generated/prisma/client";
import type { ItemCategory, RetirementReason } from "@/generated/prisma/enums";
import { requireMaintenanceAccess } from "@/lib/admin-maintenance-access";
import { canAdminister, requireScope, type AccessScope } from "@/lib/auth";
import { attachmentLimit, replacementPhotoTypes } from "@/lib/attachment-limits";
import { db } from "@/lib/db";
import { canCloseContract, canTransferStock, contractPending, operatingContracts } from "@/lib/contract-operations";
import { contractScoped, contractStockWhere, employeeContractsWhere, employeesWhere, managedContracts, unitsWhere } from "@/lib/directory";
import { canCloseReceipt, canDecideRequests, canEditEquipment, canSetContractMinimum, canSetUnitMinimum, deliveryCorrectionFields, handlesStock, hasPersonalEquipment, operationalDeliveryWhere, ownEmployeeId, requestWhere } from "@/lib/equipment-access";
import { brazilDay, caExpired, caExpiredEntryMessage, caExpiredMessage, deliveryMaxPastDays, formatDay, inUseQuantity, jobTitleKey, notReceived, plusDays, receiptClosureReasons, remainingItemQuantity, replacementReason, retiredConsumed, requestMaxQuantity, retirementLabels, todayInBrazil } from "@/lib/equipment";
import { closedContractReturn, deliveryOriginLot, itemReturnsToStock, personalUseReturn } from "@/lib/delivery-returns";
import { openRequestStatuses } from "@/lib/reporting";
import { isTreatmentGroup, treatmentGroups, treatmentToken, treatmentWhere } from "@/lib/request-treatment";
import { text, type FormResult } from "@/lib/forms";
import { finishSave } from "@/lib/form-navigation";
import { planHistoryImport, readHistoryImport, type HistoryImportResult } from "@/lib/history-import";
import { contractNumberLabel } from "@/lib/organization";
import { isMeasureUnit } from "@/lib/measure-units";
import { employeeSizeFields, gridSizes, isSizeGrid, sizeGridKeys, validSize } from "@/lib/sizes";
import { acceptanceCode, activeReceiptTerm, receiptHash, receiptPreview, receiptSeal, sealAvailable, signedReceipt, type SignedReceipt } from "@/lib/receipt-signature";
import { availableLotWhere } from "@/lib/stock-availability";

class InputError extends Error {}
const invalid = (message: string): never => { throw new InputError(message); };
const contractRequired = "Informe o número de um contrato cadastrado no seu escopo. Todo EPI registrado deve pertencer a um contrato.";
const transactionOptions = { isolationLevel: "Serializable" } as const;

function field(data: FormData, key: string, label: string, max = 120, optional = false) {
  const value = text(data, key);
  // Só espaços conta como vazio (text() já apara o valor).
  if (!value && !optional) invalid(`Preencha o campo ${label}.`);
  if (value.length > max) invalid(`O campo ${label} aceita até ${max} caracteres.`);
  return value;
}

function count(data: FormData, key = "quantity", max = 1_000_000) {
  // Só dígitos: "1e2" ou "0x10" não viram 100 ou 16 por conversão do JavaScript.
  const raw = text(data, key);
  const value = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(value) || value < 1 || value > max) invalid(`Informe um número inteiro de 1 a ${max.toLocaleString("pt-BR")}.`);
  return value;
}

/** Entrada por tamanho: campos "size:PP", "size:M"... Pelo menos um tamanho com quantidade. */
function sizedQuantities(data: FormData, grid: string) {
  const entries = gridSizes(grid).flatMap((size) => {
    const raw = text(data, `size:${size}`);
    if (!raw || raw === "0") return [];
    const quantity = Number(raw);
    if (!/^\d+$/.test(raw) || quantity > 1_000_000) return invalid(`Confira a quantidade do tamanho ${size}: use um número inteiro de 0 a 1.000.000.`);
    return [{ size, quantity }];
  });
  return entries.length ? entries : invalid("Informe a quantidade de pelo menos um tamanho.");
}

function parseDay(value: string) {
  const date = new Date(value + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value) invalid("Informe uma data válida.");
  return date;
}

async function mutate(companyId: string, allowed: (scope: AccessScope) => boolean,
  operation: (tx: Prisma.TransactionClient, scope: AccessScope, actorId: string) => Promise<void>): Promise<FormResult> {
  const { scope, viewer } = await requireScope(companyId);
  if (!allowed(scope)) notFound();
  try {
    await db.$transaction(async (tx) => {
      const current = await tx.userScope.findUnique({
        where: { companyId_userId: { companyId, userId: viewer.id }, active: true },
        include: {
          company: true,
          units: { select: { unitId: true } },
          contracts: { select: { warehouseId: true } },
          employee: { select: { id: true, unitId: true, contractId: true, active: true,
            contractLinks: { select: { warehouseId: true, manages: true } } } },
        },
      });
      if (!current || !allowed(current)) return invalid("Seu acesso mudou. Atualize a página.");
      await operation(tx, current, viewer.id);
    }, transactionOptions);
  } catch (error) {
    if (error instanceof InputError) return { error: error.message };
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2034") return { error: "Outro operador alterou este registro. Atualize o saldo e tente novamente." };
      if (error.code === "P2002") return { error: "Já existe um registro com esses dados. Atualize a página." };
      if (error.code === "P2025" || error.code === "P2003") return { error: "O registro ou vínculo não está disponível nesta empresa." };
    }
    throw error;
  }
  revalidatePath("/", "layout");
  return { success: "Alterações salvas." };
}

function equipmentValues(data: FormData) {
  const category = text(data, "category");
  if (category !== "EPI" && category !== "UNIFORM") return invalid("Selecione o tipo de item.");
  return {
    name: field(data, "name", "Nome").toLocaleUpperCase("pt-BR"),
    category: category as ItemCategory,
    makerModel: field(data, "makerModel", "Fabricante e modelo"),
    certificate: category === "EPI" ? certificateValue(data) : null,
    caExpiresAt: category === "EPI" ? parseDay(text(data, "caExpiresAt")) : null,
    // EPI que pode voltar ao estoque quando devolvido (ex.: capacete). Uniforme sempre pode.
    reusable: category === "EPI" && data.get("reusable") === "on",
    notes: field(data, "notes", "Observações", 500, true),
    measureUnit: measureUnitValue(data),
    sizeGrid: sizeGridValue(data),
  };
}

function sizeGridValue(data: FormData) {
  const value = text(data, "sizeGrid");
  return !value || isSizeGrid(value) ? value : invalid("Selecione a grade de tamanhos.");
}

/** CA: só números (até 10 dígitos). Aceita "CA 12.345" e guarda "12345". */
function certificateValue(data: FormData) {
  const raw = text(data, "certificate");
  const digits = raw.replace(/^\s*ca\b/i, "").replace(/[\s.\-/]/g, "");
  if (!/^\d{1,10}$/.test(digits)) return invalid("Confira o campo CA: use somente números (até 10 dígitos).");
  return digits;
}

function measureUnitValue(data: FormData) {
  const value = text(data, "measureUnit") || "UN";
  return isMeasureUnit(value) ? value : invalid("Selecione a unidade de medida.");
}

async function resolveEquipment(tx: Prisma.TransactionClient, companyId: string, data: FormData, existingId: string | null) {
  if (existingId === "") return invalid("Selecione um item ativo desta empresa.");
  if (existingId === null && data.get("createEquipment") === "on") {
    const values = equipmentValues(data);
    if (await tx.equipment.findFirst({
      where: { companyId, active: true, category: values.category, certificate: values.certificate,
        name: { equals: values.name, mode: "insensitive" }, makerModel: { equals: values.makerModel, mode: "insensitive" } },
      select: { id: true },
    })) return invalid("Este item já está cadastrado. Use a opção Escolher item existente.");
    const item = await tx.equipment.create({ data: { companyId, ...values }, select: { id: true } });
    return item.id;
  }
  const id = existingId ?? field(data, "equipment", "Item");
  if (!await tx.equipment.findUnique({ where: { companyId_id: { companyId, id }, active: true }, select: { id: true } })) {
    return invalid("Selecione um item ativo desta empresa.");
  }
  return id;
}

export async function saveEquipment(companyId: string, id: string | null, _: FormResult, data: FormData) {
  const result = await mutate(companyId, id ? canEditEquipment : handlesStock, async (tx, _, actorId) => {
    const values = { ...equipmentValues(data), active: data.get("active") === "on" };
    // Mesmo item cadastrado duas vezes divide saldo e mínimos e fica impossível de distinguir nas listas.
    if (values.active && await tx.equipment.findFirst({
      where: { companyId, active: true, category: values.category, certificate: values.certificate, ...(id && { id: { not: id } }),
        name: { equals: values.name, mode: "insensitive" }, makerModel: { equals: values.makerModel, mode: "insensitive" } },
      select: { id: true },
    })) return invalid("Já existe um item ativo com este nome, fabricante e modelo e CA. Edite o item existente.");
    // Trocar a grade de tamanhos não pode deixar saldo preso: tamanho fora da nova grade (ou saldo sem tamanho) não seria entregue.
    if (id) {
      const before = await tx.equipment.findUnique({ where: { companyId_id: { companyId, id } }, select: { sizeGrid: true } });
      if (before && before.sizeGrid !== values.sizeGrid) {
        const stuck = (await tx.stock.findMany({ where: { companyId, quantity: { gt: 0 }, lot: { equipmentId: id } },
          select: { quantity: true, lot: { select: { size: true } } } }))
          .filter(({ lot }) => values.sizeGrid ? !validSize(values.sizeGrid, lot.size) : Boolean(lot.size));
        if (stuck.length) {
          const total = stuck.reduce((sum, { quantity }) => sum + quantity, 0);
          const sizes = [...new Set(stuck.map(({ lot }) => lot.size || "sem tamanho"))].join(", ");
          return invalid(`Não dá para trocar a grade agora: há ${total} ${total === 1 ? "unidade" : "unidades"} em estoque (${sizes}) que não ${total === 1 ? "cabe" : "cabem"} na nova grade e não poderiam ser entregues. Ajuste esse saldo no Estoque ("Editar quantidade") e depois troque a grade.`);
        }
      }
    }
    // Foto do item (tirada no celular, arquivo ou imagem colada do Google), já reduzida no navegador.
    const photo = await readAttachment(data, "itemPhoto");
    const equipmentId = id ? (await tx.equipment.update({ where: { companyId_id: { companyId, id } }, data: values, select: { id: true } })).id :
      (await tx.equipment.create({ data: { companyId, ...values }, select: { id: true } })).id;
    const key = { companyId_equipmentId: { companyId, equipmentId } };
    if (photo) await tx.equipmentPhoto.upsert({ where: key, create: { companyId, equipmentId, ...photo.data }, update: photo.data });
    else if (id && data.get("removePhoto") === "on") await tx.equipmentPhoto.deleteMany({ where: { companyId, equipmentId } });
    // Auditoria: quem cadastrou ou alterou o item.
    await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: equipmentId, kind: id ? "EQUIPMENT_UPDATED" : "EQUIPMENT_CREATED",
      note: JSON.stringify({ name: values.name, certificate: values.certificate, active: values.active, sizeGrid: values.sizeGrid || null }) } });
  });
  return finishSave(result, data, `/${companyId}/epis?salvo=1`);
}

export async function saveWarehouse(companyId: string, warehouseId: string, _: FormResult, data: FormData) {
  const result = await mutate(companyId, handlesStock, async (tx, scope, actorId) => {
    const contractNumber = field(data, "contractNumber", contractNumberLabel).replace(/\s+/g, " ");
    // "LX-500" e "lx-500" são o mesmo contrato: o número não se repete na mesma unidade.
    const sameNumber = async (unitId: string) => Boolean(await tx.warehouse.findFirst({ where: { companyId, unitId,
      contractNumber: { equals: contractNumber, mode: "insensitive" }, ...(warehouseId && { id: { not: warehouseId } }) }, select: { id: true } }));
    const duplicate = "Já existe um contrato com este número nesta unidade.";
    if (warehouseId) {
      const current = await tx.warehouse.findUnique({ where: { companyId_id: { companyId, id: warehouseId } }, select: { unitId: true } });
      if (current && await sameNumber(current.unitId)) return invalid(duplicate);
      const updated = await tx.warehouse.updateMany({
        where: { companyId, AND: [{ id: warehouseId }, contractStockWhere(scope)], active: true, unit: { ...unitsWhere(scope), active: true },
          ...(!canAdminister(scope) && { contractNumber: null }) },
        data: { contractNumber },
      });
      if (!updated.count) return invalid("Registro de estoque indisponível no seu escopo.");
      return;
    }
    if (contractScoped(scope)) return invalid(scope.role === "SUPERVISOR" ? "Peça a um administrador ou gestor para cadastrar o contrato." : "Peça a um administrador para cadastrar o contrato.");
    const unitId = field(data, "unit", "Unidade");
    const unit = await tx.unit.findFirst({ where: { AND: [unitsWhere(scope), { id: unitId, active: true }] } });
    if (!unit) return invalid("Selecione uma unidade ativa no seu escopo.");
    if (await sameNumber(unitId)) return invalid(duplicate);
    const created = await tx.warehouse.create({ data: { companyId, unitId, name: contractNumber, contractNumber } });
    await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: created.id, kind: "CONTRACT_CREATED", note: JSON.stringify({ unitId, contractNumber }) } });
  });
  return finishSave(result, data, `/${companyId}/estoque`);
}

export async function addStock(companyId: string, movementId: string, _: FormResult, data: FormData) {
  const result = await mutate(companyId, handlesStock, async (tx, scope, actorId) => {
    if (await tx.stockMovement.findUnique({ where: { id: movementId, companyId, actorId }, select: { id: true } })) return;
    const warehouseId = field(data, "warehouse", contractNumberLabel);
    const warehouse = await tx.warehouse.findFirst({
      where: { companyId, AND: [{ id: warehouseId }, contractStockWhere(scope)], active: true, unit: { ...unitsWhere(scope), active: true } },
    });
    if (!warehouse) return invalid("Selecione um registro de estoque ativo da sua unidade.");
    const date = text(data, "expiresAt");
    const expiresAt = date ? parseDay(date) : null;
    const today = todayInBrazil();
    if (expiresAt && expiresAt < today) return invalid("A validade do produto já passou. Não é possível registrar entrada de material vencido.");
    const equipmentId = await resolveEquipment(tx, companyId, data, null);
    // NR-6: não se compra lote novo de EPI com CA vencido. Se o CA foi renovado, atualize a validade no Cadastro de itens.
    const item = await tx.equipment.findUniqueOrThrow({ where: { companyId_id: { companyId, id: equipmentId } }, select: { caExpiresAt: true, sizeGrid: true } });
    if (caExpired(item, today)) return invalid(caExpiredEntryMessage(item.caExpiresAt!));
    // Item com tamanho: uma quantidade por tamanho (cada tamanho vira um lote). Sem tamanho: uma quantidade só.
    const entries = item.sizeGrid ? sizedQuantities(data, item.sizeGrid) : [{ size: "", quantity: count(data) }];
    for (const [index, { size, quantity }] of entries.entries()) {
      const code = `@ESTOQUE:${date || "SEM-VALIDADE"}${size ? `:${size}` : ""}`;
      const lot = await tx.equipmentLot.upsert({
        where: { companyId_equipmentId_code: { companyId, equipmentId, code } },
        create: { companyId, equipmentId, code, expiresAt, size }, update: {}, select: { id: true, blocked: true },
      });
      if (lot.blocked) return invalid(`Este item está bloqueado para esta validade${size ? ` no tamanho ${size}` : ""}.`);
      const key = { companyId, warehouseId, lotId: lot.id };
      const balance = await tx.stock.findUnique({ where: { companyId_warehouseId_lotId: key }, select: { quantity: true } });
      if ((balance?.quantity ?? 0) > 2_147_483_647 - quantity) return invalid("A entrada ultrapassa o limite de quantidade.");
      await tx.stock.upsert({
        where: { companyId_warehouseId_lotId: key }, create: { ...key, quantity }, update: { quantity: { increment: quantity } },
      });
      await tx.stockMovement.create({ data: { ...key, id: index ? `${movementId}:${size}` : movementId, actorId, delta: quantity } });
    }
  });
  if (!result.success) return result;
  return finishSave({ success: "Entrada registrada." }, data, `/${companyId}/estoque?entrada=1`);
}

export async function adjustStock(companyId: string, warehouseId: string, lotId: string, expected: number,
  erase: boolean, _: FormResult, data: FormData) {
  const result = await mutate(companyId, handlesStock, async (tx, scope, actorId) => {
    const raw = erase ? "0" : text(data, "quantity");
    const quantity = Number(raw);
    // Mesmo limite da entrada de estoque: evita saldo absurdo por erro de digitação.
    if (!/^\d+$/.test(raw) || !Number.isInteger(quantity) || quantity > 1_000_000) return invalid("Informe uma quantidade inteira de 0 a 1.000.000.");
    // Motivo obrigatório: o ajuste precisa ser explicável numa auditoria.
    const reason = field(data, "note", erase ? "Motivo da exclusão do saldo" : "Motivo do ajuste", 500);
    if (reason.length < 5) return invalid("Descreva o motivo com pelo menos 5 caracteres.");
    const key = { companyId, warehouseId, lotId };
    const stock = await tx.stock.findFirst({ where: { ...key, warehouse: operatingContracts(scope) },
      select: { quantity: true, lot: { select: { equipmentId: true } }, warehouse: { select: { unitId: true } } } });
    if (!stock) return invalid("Posição de estoque indisponível no seu escopo.");
    if (stock.quantity !== expected) return invalid("O saldo mudou. Reabra o ajuste e confira a quantidade atual.");
    const delta = quantity - stock.quantity;
    if (!delta) return;
    const updated = await tx.stock.updateMany({ where: { ...key, quantity: expected }, data: { quantity } });
    if (!updated.count) return invalid("O saldo mudou. Confira a quantidade atual.");
    const movement = await tx.stockMovement.create({ data: { ...key, delta, actorId, adjustment: true } });
    await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: warehouseId,
      kind: erase ? "STOCK_POSITION_CLEARED" : "STOCK_ADJUSTED", note: JSON.stringify({
        movementId: movement.id, unitId: stock.warehouse.unitId, warehouseId, lotId, equipmentId: stock.lot.equipmentId,
        before: stock.quantity, after: quantity, delta, reason,
      }) } });
  });
  if (result.success) redirect(`/${companyId}/estoque?alterado=1`);
  return result;
}

type Transfer = { id: string; originId: string; destinationId: string; equipmentId: string; quantity: number; size: string };

async function transferBetween(tx: Prisma.TransactionClient, scope: AccessScope, actorId: string, transfer: Transfer, approved: boolean) {
  const { companyId } = scope;
  const { id, originId, destinationId, equipmentId, quantity, size } = transfer;
  // Só o saldo disponível (lote válido e não bloqueado) é transferido; o mais próximo de vencer sai primeiro, como na entrega.
  const positions = await tx.stock.findMany({
    where: { companyId, warehouseId: originId, quantity: { gt: 0 }, lot: { ...availableLotWhere(todayInBrazil()), equipmentId, ...(size && { size }) } },
    orderBy: [{ lot: { expiresAt: { sort: "asc", nulls: "last" } } }, { lotId: "asc" }],
    select: { lotId: true, quantity: true },
  });
  if (positions.reduce((sum, row) => sum + row.quantity, 0) < quantity) return invalid(`Saldo insuficiente${size ? ` do tamanho ${size}` : ""} no contrato de origem. Lotes vencidos não são transferidos.`);
  const updated = await tx.stockTransfer.updateMany({ where: { companyId, id, executedAt: null, cancelledAt: null },
    data: { executorId: actorId, executedAt: new Date(), ...(approved && { approverId: actorId }) } });
  if (!updated.count) return invalid("Esta transferência já foi resolvida.");
  let remaining = quantity;
  for (const position of positions) {
    if (!remaining) break;
    const moved = Math.min(remaining, position.quantity);
    const origin = { companyId, warehouseId: originId, lotId: position.lotId };
    const destination = { ...origin, warehouseId: destinationId };
    const debit = await tx.stock.updateMany({ where: { ...origin, quantity: { gte: moved } }, data: { quantity: { decrement: moved } } });
    if (!debit.count) return invalid("O saldo de origem mudou. Confira e tente novamente.");
    const destinationBalance = await tx.stock.findUnique({ where: { companyId_warehouseId_lotId: destination }, select: { quantity: true } });
    if ((destinationBalance?.quantity ?? 0) > 2_147_483_647 - moved) return invalid("A transferência ultrapassa o limite do destino.");
    await tx.stock.upsert({ where: { companyId_warehouseId_lotId: destination }, create: { ...destination, quantity: moved },
      update: { quantity: { increment: moved } } });
    await tx.stockMovement.createMany({ data: [
      { ...origin, actorId, transferId: id, delta: -moved }, { ...destination, actorId, transferId: id, delta: moved },
    ] });
    remaining -= moved;
  }
  await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: id, kind: "STOCK_TRANSFERRED",
    note: JSON.stringify({ originId, destinationId, equipmentId, size, quantity, approved }) } });
}

export async function createStockTransfer(companyId: string, id: string, _: FormResult, data: FormData) {
  const result = await mutate(companyId, canTransferStock, async (tx, scope, actorId) => {
    if (await tx.stockTransfer.findUnique({ where: { companyId_id: { companyId, id }, requesterId: actorId } })) return;
    const originId = field(data, "origin", "Contrato de origem");
    const destinationId = field(data, "destination", "Contrato de destino");
    if (originId === destinationId) return invalid("Escolha contratos diferentes.");
    const equipmentId = field(data, "equipment", "Item");
    const quantity = count(data);
    const ids = [originId, destinationId];
    const valid = await tx.warehouse.count({ where: { companyId, id: { in: ids }, active: true, unit: { active: true } } });
    const authorized = await tx.warehouse.count({ where: { AND: [operatingContracts(scope), { id: { in: ids } }] } });
    if (valid !== 2 || (!canCloseContract(scope) ? authorized === 0 : authorized !== 2)) return invalid("Os contratos informados não estão disponíveis para esta operação.");
    const item = await tx.equipment.findUnique({ where: { companyId_id: { companyId, id: equipmentId } }, select: { sizeGrid: true } });
    if (!item) return invalid("Item indisponível na empresa.");
    // Item com tamanho: a transferência é de um tamanho.
    const size = text(data, "size");
    if (item.sizeGrid ? !validSize(item.sizeGrid, size) : size) {
      return invalid(item.sizeGrid ? "Este item tem tamanhos: escolha o tamanho a transferir." : "Este item não tem tamanhos: deixe o tamanho em branco.");
    }
    const transfer = await tx.stockTransfer.create({ data: { companyId, id, originId, destinationId, equipmentId, size, quantity, requesterId: actorId } });
    if (authorized === 2) await transferBetween(tx, scope, actorId, transfer, false);
    else await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: id, kind: "STOCK_TRANSFER_REQUESTED",
      note: JSON.stringify({ originId, destinationId, equipmentId, size, quantity }) } });
  });
  return result.success ? { success: "Transferência registrada. Confira a situação na lista abaixo." } : result;
}

export async function resolveStockTransfer(companyId: string, id: string, cancel: boolean, _: FormResult) {
  return mutate(companyId, canTransferStock, async (tx, scope, actorId) => {
    const transfer = await tx.stockTransfer.findUnique({ where: { companyId_id: { companyId, id } } });
    if (!transfer || transfer.executedAt || transfer.cancelledAt) return invalid("Transferência indisponível.");
    const count = await tx.warehouse.count({ where: { AND: [operatingContracts(scope),
      { id: { in: [transfer.originId, transfer.destinationId] } }] } });
    const authorized = canCloseContract(scope) && count === 2;
    if (cancel && (authorized || transfer.requesterId === actorId)) {
      await tx.stockTransfer.update({ where: { companyId_id: { companyId, id } }, data: { cancelledAt: new Date() } });
      await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: id, kind: "STOCK_TRANSFER_CANCELLED" } });
    } else if (!cancel && authorized) {
      await transferBetween(tx, scope, actorId, transfer, true);
    } else return invalid("Você não tem acesso aos dois contratos desta transferência.");
  });
}

export async function closeContract(companyId: string, id: string, _: FormResult) {
  const result = await mutate(companyId, canCloseContract, async (tx, scope, actorId) => {
    const contract = await tx.warehouse.findFirst({ where: { companyId, active: true, unit: unitsWhere(scope), AND: [{ id }, contractStockWhere(scope)] } });
    if (!contract) return invalid("Contrato indisponível no seu escopo.");
    const pending = await contractPending(tx, companyId, id, contract.unitId);
    if (Object.values(pending).some(Boolean)) return invalid("Resolva as pendências do contrato antes de encerrar.");
    await tx.warehouse.update({ where: { companyId_id: { companyId, id } }, data: { active: false } });
    await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: id, kind: "CONTRACT_CLOSED",
      note: JSON.stringify({ unitId: contract.unitId, contractNumber: contract.contractNumber }) } });
  });
  if (result.success) redirect(`/${companyId}/estoque?encerrado=1`);
  return result;
}

/**
 * Reativa um contrato encerrado. Somente o administrador da empresa pode fazê-lo.
 * Preserva o identificador e o histórico; não restaura vínculos, responsáveis, saldos ou solicitações.
 */
export async function reopenContract(companyId: string, id: string, _: FormResult) {
  const result = await mutate(companyId, canAdminister, async (tx, _scope, actorId) => {
    const contract = await tx.warehouse.findUnique({ where: { companyId_id: { companyId, id } }, select: { active: true, unitId: true, contractNumber: true } });
    if (!contract) return invalid("Contrato indisponível nesta empresa.");
    const updated = await tx.warehouse.updateMany({ where: { companyId, id, active: false }, data: { active: true } });
    if (!updated.count) return invalid("O contrato já está ativo.");
    await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: id, kind: "CONTRACT_REOPENED",
      note: JSON.stringify({ unitId: contract.unitId, contractNumber: contract.contractNumber, before: "Encerrado", after: "Ativo" }) } });
  });
  if (result.success) redirect(`/${companyId}/contratos?reativado=1`);
  return result;
}

/**
 * Mínimo opcional de um item em um contrato. Sem valor, o contrato herda o mínimo geral do item na unidade.
 * Zero é um limite válido: desativa o alerta de saldo baixo, mantendo o de estoque zerado. Não movimenta quantidades.
 */
export async function saveContractStockMinimum(companyId: string, warehouseId: string, equipmentId: string, size: string, _: FormResult, data: FormData) {
  return mutate(companyId, canSetContractMinimum, async (tx, scope, actorId) => {
    const contract = await tx.warehouse.findFirst({ where: { AND: [operatingContracts(scope), { id: warehouseId }] }, select: { unitId: true } });
    if (!contract) return invalid("Contrato ativo indisponível no seu escopo.");
    const item = await tx.equipment.findUnique({ where: { companyId_id: { companyId, id: equipmentId }, active: true }, select: { sizeGrid: true } });
    if (!item) return invalid("Selecione um item ativo desta empresa.");
    if (item.sizeGrid ? !validSize(item.sizeGrid, size) : size) return invalid("Escolha um tamanho da grade do item.");
    const inherit = data.get("inherit") === "on";
    const raw = text(data, "quantity");
    const quantity = inherit ? null : Number(raw);
    if (!inherit && (!/^\d+$/.test(raw) || quantity! > 1_000_000)) return invalid("Informe um número inteiro de 0 a 1.000.000 ou utilize o mínimo geral do item.");
    const key = { companyId, warehouseId, equipmentId, size };
    const before = (await tx.contractStockMinimum.findUnique({ where: { companyId_warehouseId_equipmentId_size: key }, select: { quantity: true } }))?.quantity ?? null;
    if (before === quantity) return;
    if (quantity === null) await tx.contractStockMinimum.delete({ where: { companyId_warehouseId_equipmentId_size: key } });
    else await tx.contractStockMinimum.upsert({ where: { companyId_warehouseId_equipmentId_size: key }, create: { ...key, quantity }, update: { quantity } });
    await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: warehouseId, kind: "STOCK_MINIMUM_CHANGED",
      note: JSON.stringify({ level: "contrato", unitId: contract.unitId, warehouseId, equipmentId, size, before, after: quantity }) } });
  });
}

export async function saveStockMinimum(companyId: string, _: FormResult, data: FormData) {
  const result = await mutate(companyId, canSetUnitMinimum, async (tx, scope, actorId) => {
    const unitId = field(data, "unit", "Unidade");
    const equipmentId = field(data, "equipment", "Item");
    const raw = text(data, "quantity");
    const quantity = Number(raw);
    if (!/^\d+$/.test(raw) || quantity > 1_000_000) return invalid("Informe um estoque mínimo entre 0 e 1.000.000.");
    const [unit, item] = await Promise.all([
      tx.unit.findFirst({ where: { AND: [unitsWhere(scope), { id: unitId, active: true }] }, select: { id: true } }),
      tx.equipment.findUnique({ where: { companyId_id: { companyId, id: equipmentId }, active: true }, select: { sizeGrid: true } }),
    ]);
    if (!unit || !item) return invalid("Selecione uma unidade no seu escopo e um item ativo desta empresa.");
    // Item com tamanho: o mínimo é por tamanho.
    const size = text(data, "size");
    if (item.sizeGrid ? !validSize(item.sizeGrid, size) : size) {
      return invalid(item.sizeGrid ? "Este item tem tamanhos: escolha o tamanho do mínimo." : "Este item não tem tamanhos: deixe o tamanho em branco.");
    }
    const key = { companyId, unitId, equipmentId, size };
    const before = (await tx.stockMinimum.findUnique({ where: { companyId_unitId_equipmentId_size: key }, select: { quantity: true } }))?.quantity ?? null;
    await tx.stockMinimum.upsert({ where: { companyId_unitId_equipmentId_size: key }, create: { ...key, quantity }, update: { quantity } });
    if (before !== quantity) await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: unitId, kind: "STOCK_MINIMUM_CHANGED",
      note: JSON.stringify({ level: "unidade", unitId, equipmentId, size, before, after: quantity }) } });
  });
  return result; // Um botão só: fica na lista e mostra "Alterações salvas."
}

export async function resetStockMinimum(companyId: string, unitId: string, equipmentId: string, size: string, _: FormResult) {
  return mutate(companyId, canSetUnitMinimum, async (tx, scope, actorId) => {
    const before = await tx.stockMinimum.findFirst({ where: { companyId, unitId, equipmentId, size, unit: unitsWhere(scope) }, select: { quantity: true } });
    if (!before) return;
    await tx.stockMinimum.deleteMany({ where: { companyId, unitId, equipmentId, size, unit: unitsWhere(scope) } });
    await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: unitId, kind: "STOCK_MINIMUM_CHANGED",
      note: JSON.stringify({ level: "unidade", unitId, equipmentId, size, before: before.quantity, after: null }) } });
  });
}

export async function saveExpectedItem(companyId: string, _: FormResult, data: FormData) {
  const result = await mutate(companyId, canAdminister, async (tx) => {
    const unitId = field(data, "unit", "Unidade", 120, true) || null;
    const jobTitle = jobTitleKey(field(data, "jobTitle", "Função", 120, true));
    const equipmentId = field(data, "equipment", "Item");
    const quantity = count(data);
    if (!unitId && !jobTitle) return invalid("Informe uma unidade ou função.");
    if (unitId && !await tx.unit.findUnique({ where: { companyId_id: { companyId, id: unitId }, active: true } })) {
      return invalid("Selecione uma unidade ativa desta empresa.");
    }
    if (!await tx.equipment.findUnique({ where: { companyId_id: { companyId, id: equipmentId }, active: true } })) {
      return invalid("Selecione um item ativo desta empresa.");
    }
    const target = { companyId, unitId, jobTitle, equipmentId };
    const existing = await tx.expectedItem.findFirst({ where: target, select: { id: true } });
    if (existing) await tx.expectedItem.update({ where: { companyId_id: { companyId, id: existing.id } }, data: { quantity } });
    else await tx.expectedItem.create({ data: { ...target, quantity } });
  });
  return result;
}

export async function removeExpectedItem(companyId: string, id: string, _: FormResult, _data: FormData) {
  return mutate(companyId, canAdminister, async (tx) => {
    await tx.expectedItem.deleteMany({ where: { companyId, id } });
  });
}

export async function saveRule(companyId: string, _: FormResult, data: FormData) {
  const result = await mutate(companyId, canAdminister, async (tx) => {
    const unitId = field(data, "unit", "Unidade");
    const equipmentId = field(data, "equipment", "EPI", 120, true) || null;
    const previous = await tx.approvalRule.findFirst({ where: { companyId, unitId, equipmentId } });
    const required = data.get("required") === "yes";
    if (previous) await tx.approvalRule.update({ where: { id: previous.id }, data: { required } });
    else await tx.approvalRule.create({ data: { companyId, unitId, equipmentId, required } });
  });
  return result;
}

/** Liga ou desliga a aprovação de pedidos na empresa (só o administrador). Pedidos já abertos não mudam de situação. */
/** Medidas do próprio colaborador (camisa, calça, calçado, luva). Só ele altera. */
export async function saveMySizes(companyId: string, _: FormResult, data: FormData) {
  return mutate(companyId, hasPersonalEquipment, async (tx, scope, actorId) => {
    const id = scope.employee?.id;
    if (!id) return invalid("Seu acesso não está vinculado a um cadastro de colaborador.");
    const values = Object.fromEntries(sizeGridKeys.map((grid) => {
      const value = text(data, employeeSizeFields[grid]);
      if (value && !validSize(grid, value)) return invalid("Escolha um tamanho da lista.");
      return [employeeSizeFields[grid], value];
    }));
    await tx.employee.update({ where: { companyId_id: { companyId, id } }, data: values });
    await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: id, kind: "EMPLOYEE_SIZES_CHANGED", note: JSON.stringify(values) } });
  });
}

export async function setRequestApproval(companyId: string, _: FormResult, data: FormData) {
  const enabled = data.get("enabled") === "on";
  let released = 0;
  const result = await mutate(companyId, canAdminister, async (tx, scope, actorId) => {
    if (scope.company.requestApprovalEnabled === enabled) return;
    await tx.company.update({ where: { id: companyId }, data: { requestApprovalEnabled: enabled } });
    await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: companyId, kind: "REQUEST_APPROVAL_CHANGED",
      note: JSON.stringify({ before: scope.company.requestApprovalEnabled, after: enabled }) } });
    // Sem aprovação, nada fica parado esperando decisão: os pedidos pendentes seguem para atendimento.
    if (!enabled) {
      const pending = await tx.equipmentRequest.findMany({ where: { companyId, status: "PENDING_APPROVAL" }, select: { id: true } });
      released = pending.length;
      if (released) {
        await tx.equipmentRequest.updateMany({ where: { companyId, id: { in: pending.map(({ id }) => id) } }, data: { status: "WAITING_DELIVERY" } });
        await tx.equipmentEvent.createMany({ data: pending.map(({ id }) => ({ companyId, actorId, subjectId: id, kind: "WAITING_DELIVERY",
          note: "Aprovação desativada pelo administrador" })) });
      }
    }
  });
  const releasedText = released === 1 ? " 1 pedido pendente seguiu para atendimento." : released ? ` ${released} pedidos pendentes seguiram para atendimento.` : "";
  return result.success ? { success: enabled ? "Aprovação ativada. Os novos pedidos seguem as regras abaixo." : "Aprovação desativada. Os novos pedidos seguem direto para atendimento." + releasedText } : result;
}

async function routingStatus(tx: Prisma.TransactionClient, scope: AccessScope, unitId: string, equipmentId: string) {
  if (!scope.company.requestApprovalEnabled) return "WAITING_DELIVERY";
  const { companyId } = scope;
  const rules = await tx.approvalRule.findMany({
    where: { companyId, unitId, OR: [{ equipmentId }, { equipmentId: null }] },
  });
  const required = (rules.find((rule) => rule.equipmentId !== null) ?? rules.find((rule) => rule.equipmentId === null))?.required ?? true;
  return required ? "PENDING_APPROVAL" : "WAITING_DELIVERY";
}

async function ownedDeliveryForUsage(tx: Prisma.TransactionClient, scope: AccessScope, deliveryId: string) {
  const companyId = scope.companyId;
  const employeeId = ownEmployeeId(scope);
  const delivery = await tx.delivery.findUnique({
    where: { companyId_id: { companyId, id: deliveryId }, employeeId, voidedAt: null },
    select: {
      equipmentId: true, warehouseId: true, historicalContractId: true, contractNumber: true, equipment: { select: { name: true, active: true, caExpiresAt: true, sizeGrid: true } },
      quantity: true, returnedQuantity: true, replacedWithoutReturn: true, conferenceMissing: true, retiredQuantity: true, size: true,
      receipt: { select: { deliveryId: true } }, receiptClosureReason: true,
    },
  });
  if (!delivery) return invalid("A entrega não está disponível na sua área pessoal.");
  if (!remainingItemQuantity(delivery)) return invalid("Esta entrega já foi encerrada por troca ou devolução.");
  return delivery;
}

export async function retireDelivery(companyId: string, deliveryId: string, id: string, _: FormResult, data: FormData) {
  const result = await mutate(companyId, hasPersonalEquipment, async (tx, scope, actorId) => {
    // Mesmo formulário enviado de novo (clique duplo, nova tentativa): a retirada já foi registrada.
    if (await tx.deliveryRetirement.findUnique({ where: { companyId_id: { companyId, id } }, select: { id: true } })) return;
    const delivery = await ownedDeliveryForUsage(tx, scope, deliveryId);
    const inUse = inUseQuantity(delivery);
    if (!inUse) return invalid("Este item já foi retirado de uso.");
    const reason = text(data, "retirementReason") as RetirementReason;
    if (!Object.hasOwn(retirementLabels, reason)) return invalid("Selecione o motivo da retirada.");
    const note = field(data, "note", "Justificativa", 500);
    // "Não confirmar" vale para a entrega inteira. No item em uso, o colaborador escolhe quantas unidades retira
    // (formulário antigo, sem o campo, mantém o comportamento anterior: todas as unidades em uso).
    const awaitingReceipt = Boolean(delivery.warehouseId && !delivery.receipt && !delivery.receiptClosureReason);
    if (reason === "NOT_RECEIVED" && !awaitingReceipt) return invalid("Selecione o motivo da retirada.");
    const quantity = awaitingReceipt || !data.has("quantity") ? inUse : Number(text(data, "quantity"));
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > inUse) return invalid(`Informe quantas unidades retirar: de 1 a ${inUse}.`);
    // Foto opcional (câmera ou galeria), com as mesmas regras da foto da troca.
    const photo = await readAttachment(data, "retirementPhoto");
    const retiredAt = new Date();
    await tx.delivery.update({ where: { companyId_id: { companyId, id: deliveryId } }, data: { retiredQuantity: { increment: quantity } } });
    await tx.deliveryRetirement.create({ data: { companyId, id, deliveryId, actorId, reason, quantity, note, retiredAt,
      ...(photo && { photo: { create: photo.data } }) } });
    await tx.equipmentEvent.create({
      data: { companyId, subjectId: deliveryId, actorId, kind: "ITEM_RETIRED", occurredAt: retiredAt,
        note: JSON.stringify({ retirementId: id, quantity, reason: `${retirementLabels[reason]}: ${note}` }) },
    });
  });
  // "Não confirmar" (item aguardando confirmação) usa a mesma retirada, com aviso próprio na volta.
  if (result.success) redirect(`/${companyId}/meus-epis?${text(data, "naoConfirmado") === "1" ? "naoconfirmado" : "retirado"}=1`);
  return result;
}

async function submitRequest(companyId: string, id: string, data: FormData, replacementForId?: string) {
  const result = await mutate(companyId, hasPersonalEquipment, async (tx, scope, actorId) => {
    const employee = scope.employee!;
    if (await tx.equipmentRequest.findUnique({ where: { companyId_id: { companyId, id }, employeeId: employee.id } })) return;
    const source = replacementForId ? await ownedDeliveryForUsage(tx, scope, replacementForId) : null;
    // Pedido do colaborador: no máximo requestMaxQuantity un. (acima disso, o responsável registra a entrega). A troca segue a quantidade da entrega.
    const quantity = source ? count(data) : count(data, "quantity", requestMaxQuantity);
    if (source && quantity > remainingItemQuantity(source)) {
      return invalid("A quantidade da troca ultrapassa a quantidade que ainda pode ser devolvida desta entrega.");
    }
    if (replacementForId && await tx.equipmentRequest.findFirst({
      where: { companyId, replacementForId, status: { in: ["WAITING_CATALOG", "PENDING_APPROVAL", "WAITING_DELIVERY"] } },
      select: { id: true },
    })) return invalid("Já existe uma solicitação de troca em aberto para essa entrega.");
    // Troca de item com CA vencido: o pedido vai como "item a identificar", para o responsável escolher um modelo com CA válido.
    const selected = source ? (source.equipment.active && !caExpired(source.equipment) ? source.equipmentId : "__other") : field(data, "equipment", "Item");
    const equipmentId = selected === "__other" ? null : selected;
    const requestedItem = equipmentId ? null : source?.equipment.name ?? field(data, "requestedItem", "Descrição do item", 160);
    // Tamanho: obrigatório para item com grade. Na troca, vale o informado ou o da entrega original.
    let size = "";
    if (equipmentId) {
      const item = await tx.equipment.findUnique({ where: { companyId_id: { companyId, id: equipmentId }, active: true }, select: { caExpiresAt: true, sizeGrid: true } });
      if (!item) return invalid("Selecione um item ativo desta empresa.");
      if (caExpired(item)) return invalid(caExpiredMessage);
      if (item.sizeGrid) {
        size = text(data, "size") || (source && validSize(item.sizeGrid, source.size) ? source.size : "");
        if (!validSize(item.sizeGrid, size)) return invalid("Escolha o tamanho do item.");
      }
    } else if (source) size = source.size;
    const contracts = await tx.warehouse.findMany({ where: { companyId, ...employeeContractsWhere(employee), active: true,
      unit: { active: true } }, select: { id: true, unitId: true } });
    const chosen = text(data, "contract");
    const contract = chosen ? contracts.find(({ id }) => id === chosen) : contracts.length === 1 ? contracts[0] : undefined;
    if (!contract) return invalid(contracts.length ? "Selecione um dos seus contratos." : "Seu cadastro precisa de um contrato ativo para solicitar itens.");
    // Um pedido aberto por item e contrato: evita pedidos repetidos do mesmo item.
    if (!source && equipmentId) {
      const open = await tx.equipmentRequest.findFirst({ where: { companyId, employeeId: employee.id, equipmentId, contractId: contract.id, size,
        status: { in: [...openRequestStatuses()] } }, select: { openedAt: true } });
      if (open) return invalid(`Você já tem um pedido aberto deste item${size ? ` no tamanho ${size}` : ""} neste contrato (aberto em ${formatDay(brazilDay(open.openedAt))}). Acompanhe em Meus pedidos.`);
    }
    const status = equipmentId ? await routingStatus(tx, scope, contract.unitId, equipmentId) : "WAITING_CATALOG";
    const photo = source ? await readAttachment(data, "replacementPhoto") : undefined;
    const reason = field(data, "reason", source ? "Justificativa da troca" : "Motivo", 500, Boolean(source));
    if (source && !reason && !photo) return invalid("Escreva a justificativa ou anexe uma foto.");
    await tx.equipmentRequest.create({
      data: { companyId, id, employeeId: employee.id, unitId: contract.unitId, contractId: contract.id, equipmentId, requestedItem, status, replacementForId,
        quantity, reason, size, ...(photo && { photo: { create: photo.data } }) },
    });
    await tx.equipmentEvent.create({ data: { companyId, subjectId: id, actorId, kind: status } });
  });
  if (result.success) redirect(`/${companyId}/minhas-solicitacoes?enviada=1`);
  return result;
}

export async function openRequest(companyId: string, id: string, _: FormResult, data: FormData) {
  return submitRequest(companyId, id, data);
}

export async function transferEquipmentRequest(companyId: string, id: string, _: FormResult, data: FormData) {
  const result = await mutate(companyId, handlesStock, async (tx, scope, actorId) => {
    const row = await tx.equipmentRequest.findFirst({ where: { ...requestWhere(scope), id, status: "WAITING_DELIVERY" },
      include: { employee: true } });
    if (!row || !row.employee.active || !row.equipmentId) return invalid("Este pedido não está disponível para encaminhamento.");
    const destination = field(data, "contract", "Contrato de destino");
    if (destination === row.contractId) return invalid("Selecione outro contrato.");
    const contract = await tx.warehouse.findFirst({ where: { companyId, active: true, AND: [
      { id: destination, unit: { ...unitsWhere(scope), active: true } }, contractStockWhere(scope), employeeContractsWhere(row.employee),
    ] }, select: { id: true, unitId: true } });
    if (!contract) return invalid("O contrato selecionado não está disponível para este colaborador.");
    const status = await routingStatus(tx, scope, contract.unitId, row.equipmentId);
    await tx.equipmentRequest.update({ where: { companyId_id: { companyId, id } },
      data: { contractId: contract.id, unitId: contract.unitId, status } });
    await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: id, kind: "CONTRACT_TRANSFERRED",
      note: JSON.stringify({ from: row.contractId, to: contract.id, status }) } });
  });
  return result.success ? { success: "Pedido encaminhado ao contrato selecionado." } : result;
}

export async function requestReplacement(companyId: string, deliveryId: string, id: string, _: FormResult, data: FormData) {
  return submitRequest(companyId, id, data, deliveryId);
}

/** "Retirar de uso" do item em uso: o motivo "Precisa de troca" abre o pedido de troca; os demais retiram o item. */
export async function retireOrReplace(companyId: string, deliveryId: string, id: string, state: FormResult, data: FormData) {
  if (text(data, "retirementReason") === replacementReason.id) return submitRequest(companyId, id, data, deliveryId);
  return retireDelivery(companyId, deliveryId, id, state, data);
}

export async function identifyItem(companyId: string, id: string, _: FormResult, data: FormData) {
  return mutate(companyId, handlesStock, async (tx, scope, actorId) => {
    const row = await tx.equipmentRequest.findFirst({ where: { ...requestWhere(scope), id, status: "WAITING_CATALOG" } });
    if (!row) return invalid("A solicitação já foi tratada ou está fora do seu escopo.");
    const equipmentId = field(data, "equipment", "Item de catálogo");
    const item = await tx.equipment.findUnique({ where: { companyId_id: { companyId, id: equipmentId }, active: true }, select: { caExpiresAt: true, sizeGrid: true } });
    if (!item) return invalid("Selecione um item ativo desta empresa.");
    // O pedido precisa terminar num item com CA válido (mesma regra do pedido do colaborador).
    if (caExpired(item)) return invalid("Este item está com o CA vencido. Escolha um modelo com CA válido ou atualize a validade no Cadastro de itens.");
    const size = item.sizeGrid ? text(data, "size") : "";
    if (item.sizeGrid && !validSize(item.sizeGrid, size)) return invalid("Este item tem tamanhos: escolha o tamanho pedido.");
    const status = await routingStatus(tx, scope, row.unitId, equipmentId);
    await tx.equipmentRequest.update({ where: { companyId_id: { companyId, id } }, data: { equipmentId, status, size } });
    await tx.equipmentEvent.create({ data: { companyId, subjectId: id, actorId, kind: "ITEM_IDENTIFIED", note: equipmentId } });
  });
}

export async function decideRequest(companyId: string, id: string, decision: "approve" | "reject" | "cancel", _: FormResult, data: FormData) {
  return mutate(companyId, decision === "cancel" ? (scope) => hasPersonalEquipment(scope) || canAdminister(scope) : canDecideRequests,
    async (tx, scope, actorId) => {
      const allowed = decision === "cancel" ? ["WAITING_CATALOG", "PENDING_APPROVAL", "WAITING_DELIVERY"] : ["PENDING_APPROVAL"];
      const filter = decision === "cancel" && !canAdminister(scope) ? { companyId, employeeId: ownEmployeeId(scope) } : requestWhere(scope);
      const row = await tx.equipmentRequest.findFirst({ where: { ...filter, id } });
      if (!row || !allowed.includes(row.status)) return invalid("A solicitação não está disponível para essa ação.");
      if (decision !== "cancel" && row.employeeId === ownEmployeeId(scope) &&
        (!row.contractId || !managedContracts(scope).includes(row.contractId))) return invalid("A decisão de um pedido próprio exige um contrato sob sua responsabilidade.");
      const status = decision === "approve" ? "WAITING_DELIVERY" : decision === "reject" ? "REJECTED" : "CANCELLED";
      const note = decision === "reject" ? field(data, "note", "Justificativa", 500) : null;
      await tx.equipmentRequest.update({ where: { companyId_id: { companyId, id } }, data: { status, decisionNote: note } });
      await tx.equipmentEvent.create({ data: { companyId, subjectId: id, actorId, kind: status, note } });
    });
}

/**
 * Tratamento administrativo: cancela em lote as solicitações abertas de um grupo (colaboradores inativos ou sem contrato).
 * A confirmação vale só para a lista exibida; se algo mudou, nada é cancelado. O histórico é preservado e cada pedido gera auditoria.
 */
export async function cancelRequestsInBatch(companyId: string, group: string, token: string, expected: number, _: FormResult) {
  if (!isTreatmentGroup(group) || !treatmentGroups[group].batch) return { error: "Este grupo não admite cancelamento em lote." };
  let cancelled = 0;
  const result = await mutate(companyId, canAdminister, async (tx, scope, actorId) => {
    const rows = await tx.equipmentRequest.findMany({ where: { AND: [requestWhere(scope), treatmentWhere(group)] }, select: { id: true, status: true, employeeId: true } });
    if (rows.length !== expected || treatmentToken(rows) !== token) return invalid("A lista mudou. Revise a quantidade e confirme novamente.");
    const { reason } = treatmentGroups[group];
    for (const row of rows) {
      const updated = await tx.equipmentRequest.updateMany({ where: { companyId, id: row.id, status: row.status }, data: { status: "CANCELLED", decisionNote: reason } });
      if (updated.count !== 1) return invalid("A lista mudou. Revise a quantidade e confirme novamente.");
      await tx.equipmentEvent.create({ data: { companyId, subjectId: row.id, actorId, kind: "CANCELLED", note: JSON.stringify({
        reason, batch: true, group, automatic: false, employeeId: row.employeeId, previousStatus: row.status }) } });
    }
    cancelled = rows.length;
  });
  if (!result.success) return result;
  redirect(`/${companyId}/solicitacoes?tratamento=${group}&cancelados=${cancelled}`);
}

async function readAttachment(data: FormData, fieldName: "proof" | "replacementPhoto" | "retirementPhoto" | "itemPhoto") {
  const proof = fieldName === "proof";
  const error = proof ? "Selecione um comprovante PDF, PNG ou JPEG de até 3 MB." :
    "Selecione uma foto JPG, PNG ou WebP válida de até 3 MB.";
  const file = data.get(fieldName);
  if (file === null || file === "" || (file instanceof File && file.size === 0)) return undefined;
  if (!(file instanceof File) || file.size > attachmentLimit) {
    return invalid(error);
  }
  const content = Buffer.from(await file.arrayBuffer());
  const magic = content.subarray(0, 12).toString("hex");
  const mime = magic.startsWith("255044462d") ? "application/pdf" :
    magic.startsWith("89504e470d0a1a0a") ? "image/png" : magic.startsWith("ffd8ff") ? "image/jpeg" :
    magic.length === 24 && magic.startsWith("52494646") && magic.endsWith("57454250") ? "image/webp" : "";
  const allowed = proof ? mime === "application/pdf" || mime === "image/jpeg" || mime === "image/png" :
    Object.hasOwn(replacementPhotoTypes, mime);
  if (!allowed || mime !== file.type) return invalid(error);
  return { data: { mime, content, sha256: createHash("sha256").update(content).digest("hex") }, name: file.name.slice(0, 180) };
}

async function deliveryStock(tx: Prisma.TransactionClient, companyId: string, warehouseId: string, equipmentId: string, unitId: string, today: Date, size = "") {
  return tx.stock.findMany({
    where: { companyId, warehouseId, quantity: { gt: 0 }, warehouse: { active: true, unitId },
      lot: { ...availableLotWhere(today), equipmentId, ...(size && { size }) } },
    orderBy: [{ lot: { expiresAt: { sort: "asc", nulls: "last" } } }, { lotId: "asc" }],
    select: { lotId: true, quantity: true },
  });
}

async function deductDeliveryStock(tx: Prisma.TransactionClient, location: { companyId: string; warehouseId: string },
  deliveryId: string, actorId: string, stocks: { lotId: string; quantity: number }[], quantity: number) {
  if (stocks.reduce((total, stock) => total + stock.quantity, 0) < quantity) {
    return invalid("O estoque selecionado não tem saldo disponível suficiente para este item.");
  }
  let remaining = quantity;
  for (const stock of stocks) {
    if (!remaining) break;
    const allocated = Math.min(remaining, stock.quantity);
    const key = { ...location, lotId: stock.lotId };
    const balance = await tx.stock.updateMany({
      where: { ...key, quantity: { gte: allocated } }, data: { quantity: { decrement: allocated } },
    });
    if (balance.count !== 1) return invalid("O saldo mudou. Confira a quantidade disponível e tente novamente.");
    await tx.stockMovement.create({ data: { ...key, actorId, delta: -allocated, deliveryId } });
    remaining -= allocated;
  }
}

async function historicalContractId(tx: Prisma.TransactionClient, scope: AccessScope, number: string | null) {
  if (!number) return null;
  const options = await tx.warehouse.findMany({ where: { companyId: scope.companyId, contractNumber: number },
    select: { id: true }, take: 2 });
  if (options.length !== 1) return null;
  const [contract] = options;
  if (!await tx.warehouse.count({ where: { companyId: scope.companyId, AND: [{ id: contract.id }, contractStockWhere(scope)],
    unit: unitsWhere(scope) } })) return invalid("Selecione um número de contrato no seu escopo.");
  return contract.id;
}

export async function registerDelivery(companyId: string, id: string, requestId: string | null, paper: boolean, _: FormResult, data: FormData) {
  const result = await mutate(companyId, handlesStock, async (tx, scope, actorId) => {
    if (await tx.delivery.findUnique({ where: { companyId_id: { companyId, id }, actorId } })) return;
    const request = requestId ? await tx.equipmentRequest.findFirst({
      where: { ...requestWhere(scope), id: requestId },
      include: {
        replacementFor: { select: { id: true, employeeId: true, warehouseId: true, retiredQuantity: true, deliveredAt: true, voidedAt: true, quantity: true, returnedQuantity: true, replacedWithoutReturn: true, conferenceMissing: true,
          equipment: { select: { category: true, reusable: true } } } },
        itemReturn: { select: { returnedAt: true } },
      },
    }) : null;
    if (requestId && (!request || request.status !== "WAITING_DELIVERY")) return invalid("Esta solicitação não aguarda entrega.");
    if (request) {
      const claimed = await tx.equipmentRequest.updateMany({
        where: { companyId, id: request.id, status: "WAITING_DELIVERY" }, data: { status: "COMPLETED" },
      });
      if (!claimed.count) return invalid("Esta solicitação não aguarda entrega.");
    }
    const employeeId = request?.employeeId ?? field(data, "employee", "Colaborador");
    const employee = await tx.employee.findFirst({ where: { ...(request ? { companyId } : employeesWhere(scope)), id: employeeId,
      active: true, ...(paper && { unit: { active: true } }) }, include: { contractLinks: { select: { warehouseId: true } } } });
    if (!employee) return invalid("O colaborador não está ativo ou não pertence ao seu escopo.");
    // O próprio destinatário pode registrar a entrega com baixa, mas a confirmação é sempre uma ação separada.
    // A ficha de papel cria confirmação histórica, por isso não pode ser lançada para o próprio cadastro.
    const selfRegistered = employee.id === ownEmployeeId(scope) || employee.id === scope.employee?.id;
    if (paper && selfRegistered) return invalid("O registro anterior do próprio cadastro gera confirmação histórica e deve ser feito por outro responsável.");
    const equipmentId = await resolveEquipment(tx, companyId, data, request ? request.equipmentId ?? "" : paper ? null : field(data, "equipment", "Item"));
    const today = todayInBrazil();
    const quantity = request?.quantity ?? count(data);
    const deliveredAt = parseDay(text(data, "deliveredAt"));
    if (deliveredAt > today) return invalid("A data da entrega não pode ser futura.");
    // A entrega com baixa usa o saldo de hoje: no máximo deliveryMaxPastDays dias para trás. Registros mais antigos vão em "Entregas anteriores".
    if (!paper && deliveredAt < plusDays(today, -deliveryMaxPastDays)) {
      return invalid(`A data da entrega pode ser de até ${deliveryMaxPastDays} dias atrás. Para registros mais antigos, use "Registrar entregas anteriores".`);
    }
    if (request && deliveredAt < brazilDay(request.openedAt)) return invalid("A data não pode ser anterior à abertura da solicitação.");
    const source = request?.replacementFor;
    if (source && request) {
      if (source.voidedAt || source.employeeId !== employeeId) return invalid("A entrega original está indisponível para troca.");
      const exception = request.returnException || (data.get("withoutReturn") === "on"
        ? field(data, "returnException", "Justificativa da troca sem devolução", 500) : null);
      if (request.itemReturn || !exception) {
        const returnedAt = request.itemReturn?.returnedAt ?? parseDay(field(data, "returnedAt", "Data da devolução", 10));
        if (returnedAt < source.deliveredAt || returnedAt > deliveredAt) return invalid("A data de devolução deve ficar entre a entrega original e a substituição.");
        if (!request.itemReturn) {
          if (quantity > remainingItemQuantity(source)) return invalid("O pedido ultrapassa a quantidade disponível para devolução.");
          // Mesma regra da devolução independente: apto volta ao lote de origem identificado e disponível; o padrão é descarte.
          const condition = text(data, "returnCondition");
          if (condition !== "apto" && condition !== "descarte") return invalid("Informe a condição avaliada do item antigo: descarte ou apto para reutilização.");
          let origin: { companyId: string; warehouseId: string; lotId: string } | null = null;
          if (condition === "apto") {
            // Unidades retiradas de uso não voltam ao estoque: o apto só cobre as unidades que seguem em uso.
            if (quantity > inUseQuantity(source)) return invalid(inUseQuantity(source) ? `Só ${inUseQuantity(source)} un. do item antigo seguem em uso; as retiradas de uso vão para descarte.` : "O item antigo foi retirado de uso. Registre a devolução para descarte.");
            if (!itemReturnsToStock(source.equipment)) return invalid(personalUseReturn);
            const lotId = await deliveryOriginLot(tx, companyId, source.warehouseId, source.id);
            const lot = lotId && await tx.equipmentLot.findFirst({ where: { companyId, id: lotId, ...availableLotWhere(today) }, select: { id: true } });
            if (!lotId || !lot || !source.warehouseId) return invalid("O lote original do item antigo não foi identificado ou está indisponível. Registre a devolução para descarte.");
            if (!await tx.warehouse.count({ where: { companyId, id: source.warehouseId, active: true } })) return invalid(closedContractReturn);
            origin = { companyId, warehouseId: source.warehouseId, lotId };
          }
          await tx.deliveryReturn.create({ data: { companyId, requestId: request.id, deliveryId: source.id, actorId, quantity, returnedAt,
            condition, warehouseId: origin?.warehouseId ?? null, lotId: origin?.lotId ?? null } });
          await tx.delivery.update({
            where: { companyId_id: { companyId, id: source.id } },
            data: { returnedQuantity: { increment: quantity }, retiredQuantity: { decrement: retiredConsumed(source, quantity, Boolean(origin)) } },
          });
          if (origin) {
            const credited = await tx.stock.updateMany({ where: { ...origin, quantity: { lte: 2_147_483_647 - quantity } }, data: { quantity: { increment: quantity } } });
            if (credited.count !== 1) return invalid("Não foi possível devolver essa quantidade ao estoque.");
            await tx.stockMovement.create({ data: { ...origin, actorId, delta: quantity, tradeReturnId: request.id } });
          }
          await tx.equipmentEvent.create({
            data: { companyId, subjectId: source.id, actorId, kind: origin ? "RETURNED_TO_STOCK" : "RETURNED_FOR_DISPOSAL",
              note: origin ? JSON.stringify({ requestId: request.id, quantity, lotId: origin.lotId, warehouseId: origin.warehouseId }) : request.id },
          });
        }
      } else if (!request.returnException) {
        if (quantity > remainingItemQuantity(source)) return invalid("A quantidade excede o que resta da entrega original.");
        await tx.equipmentRequest.update({ where: { companyId_id: { companyId, id: request.id } }, data: { returnException: exception } });
        await tx.delivery.update({ where: { companyId_id: { companyId, id: source.id } },
          data: { replacedWithoutReturn: { increment: quantity }, retiredQuantity: { decrement: retiredConsumed(source, quantity, false) } } });
        await tx.equipmentEvent.create({ data: { companyId, subjectId: source.id, actorId, kind: "REPLACED_WITHOUT_RETURN",
          note: JSON.stringify({ requestId: request.id, quantity, reason: exception }) } });
      }
    }
    const proof = await readAttachment(data, "proof");
    const warehouseId = paper ? null : field(data, "warehouse", contractNumberLabel);
    if (warehouseId && contractScoped(scope) && !managedContracts(scope).includes(warehouseId)) {
      return invalid("Selecione o estoque do seu contrato.");
    }
    if (request?.contractId && warehouseId !== request.contractId) return invalid("Use o estoque do contrato da solicitação.");
    const warehouse = warehouseId ? await tx.warehouse.findFirst({ where: { companyId, id: warehouseId, active: true,
      unit: { ...unitsWhere(scope), active: true } }, select: { unitId: true } }) : null;
    const linked = warehouseId && (employee.contractId === warehouseId || employee.contractLinks.some((link) => link.warehouseId === warehouseId));
    if (warehouseId && (!warehouse || (request ? request.unitId !== warehouse.unitId :
      !linked && (contractScoped(scope) || employee.unitId !== warehouse.unitId || employee.contractLinks.length > 0)))) {
      return invalid("Selecione um contrato disponível para este colaborador.");
    }
    const contractNumber = paper ? field(data, "contractNumber", contractNumberLabel, 120, true) || null : null;
    const historicalId = await historicalContractId(tx, scope, contractNumber);
    // A partir de 01/12/2026, todo EPI registrado pertence a um contrato; registros antigos sem contrato continuam válidos.
    if (paper && !historicalId) return invalid(contractRequired);
    // Tamanho: o do pedido; sem pedido (ou pedido antigo sem tamanho), o escolhido no formulário. A baixa usa só lotes desse tamanho.
    const { sizeGrid } = await tx.equipment.findUniqueOrThrow({ where: { companyId_id: { companyId, id: equipmentId } }, select: { sizeGrid: true } });
    const size = sizeGrid ? request?.size || text(data, "size") : "";
    if (sizeGrid && !validSize(sizeGrid, size)) return invalid("Este item tem tamanhos: escolha o tamanho entregue.");
    const stocks = warehouseId && warehouse ? await deliveryStock(tx, companyId, warehouseId, equipmentId, warehouse.unitId, today, size) : [];
    if (warehouseId && !stocks.length) {
      return invalid(size ? `O contrato não tem saldo do tamanho ${size} para este item.` : "O estoque selecionado não tem saldo disponível suficiente para este item.");
    }
    await tx.delivery.create({
      data: { companyId, warehouseId, lotId: stocks[0]?.lotId ?? null, id, employeeId, actorId, equipmentId, quantity, size, deliveredAt, contractNumber, historicalContractId: historicalId,
        requestId: request?.id, trackedUsage: !paper, ...(proof && { proof: { create: { ...proof.data, name: proof.name } } }),
        ...(paper && { receipt: { create: { actorId, historical: true } } }) },
    });
    if (warehouseId) await deductDeliveryStock(tx, { companyId, warehouseId }, id, actorId, stocks, quantity);
    await tx.equipmentEvent.create({ data: { companyId, subjectId: id, actorId, kind: paper ? "PAPER_RECORDED" : "DELIVERED",
      ...(selfRegistered && { note: JSON.stringify({ selfRegistered: true, recipientId: employee.id, warehouseId, quantity }) }) } });
    if (request) {
      await tx.equipmentEvent.create({ data: { companyId, subjectId: request.id, actorId, kind: "COMPLETED" } });
    }
  });
  if (!result.success) {
    if (requestId) {
      const { scope } = await requireScope(companyId);
      const completed = handlesStock(scope) && await db.equipmentRequest.findFirst({
        where: { ...requestWhere(scope), id: requestId, status: "COMPLETED", delivery: { voidedAt: null } },
        select: { id: true },
      });
      if (completed) redirect(`/${companyId}/entregas?solicitacao=${encodeURIComponent(requestId)}`);
    }
    return result;
  }
  if (paper) return { success: "Entrega anterior registrada." };
  if (data.get("continue") === "on" && !requestId) return { success: "Entrega registrada e saldo atualizado." };
  redirect(`/${companyId}/entregas?registrada=1`);
}

export async function importDeliveryHistory(companyId: string, _: HistoryImportResult, data: FormData): Promise<HistoryImportResult> {
  await requireMaintenanceAccess(companyId);
  const source = text(data, "source");
  const unitId = text(data, "unit");
  const contractId = text(data, "contract");
  const entries = readHistoryImport(source);
  if (typeof entries === "string") return { error: entries };

  if (data.get("operation") !== "import") {
    const result = await db.$transaction((tx) => planHistoryImport(tx, companyId, unitId, contractId, entries),
      { isolationLevel: "RepeatableRead" });
    if (typeof result === "string") return { error: result };
    return { preview: { source, unitId, contractId, rows: result.plan.map(({ row }) => row), checksum: result.checksum } };
  }

  let createdEmployees = 0;
  let createdDeliveries = 0;
  const result = await mutate(companyId, canAdminister, async (tx, _, actorId) => {
    const current = await planHistoryImport(tx, companyId, unitId, contractId, entries);
    if (typeof current === "string") return invalid(current);
    if (current.checksum !== text(data, "checksum")) return invalid("Os dados mudaram. Gere uma nova prévia antes de importar.");
    if (current.plan.some(({ row }) => row.status === "error")) return invalid("Corrija as pendências antes de importar.");
    const people = new Map<string, string>();
    const deliveries: Prisma.DeliveryCreateManyInput[] = [];
    for (const { entry, employeeId, equipmentId, deliveryId } of current.plan) {
      if (!entry || !equipmentId || !deliveryId) continue;
      let personId = employeeId ?? people.get(entry.registration);
      if (!personId) {
        const person = await tx.employee.create({
          data: { companyId, unitId, contractId: contractId || null,
            registration: entry.registration, name: entry.name, jobTitle: entry.jobTitle },
          select: { id: true },
        });
        personId = person.id;
        people.set(entry.registration, personId);
        createdEmployees++;
      }
      deliveries.push({ companyId, id: deliveryId, equipmentId, employeeId: personId, actorId,
        quantity: entry.quantity, deliveredAt: parseDay(entry.date), trackedUsage: false,
        contractNumber: current.contractNumber, historicalContractId: contractId || null });
    }
    if (!deliveries.length) return;
    await tx.delivery.createMany({ data: deliveries });
    await tx.deliveryReceipt.createMany({
      data: deliveries.map(({ id }) => ({ companyId, deliveryId: id, actorId, historical: true })),
    });
    await tx.equipmentEvent.createMany({
      data: deliveries.map(({ id }) => ({ companyId, subjectId: id, actorId, kind: "PAPER_RECORDED" })),
    });
    createdDeliveries = deliveries.length;
  });
  if (!result.success) return result;
  return { success: `Entregas importadas: ${createdDeliveries}. Colaboradores cadastrados: ${createdEmployees}.` };
}

async function restoreDeliveryStock(tx: Prisma.TransactionClient, companyId: string, warehouseId: string, deliveryId: string,
  actorId: string, recordedQuantity: number, restoreQuantity: number) {
  const movements = await tx.stockMovement.findMany({ where: { companyId, warehouseId, deliveryId },
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }], select: { lotId: true, delta: true } });
  const net = new Map<string, number>();
  for (const { lotId, delta } of movements) net.set(lotId, (net.get(lotId) ?? 0) - delta);
  const positions = Array.from(net.entries()).reverse();
  if (positions.some(([, quantity]) => quantity < 0) || positions.reduce((sum, [, quantity]) => sum + quantity, 0) !== recordedQuantity) {
    return invalid("Não foi possível conferir as baixas desta entrega para devolver o saldo.");
  }
  let remaining = restoreQuantity;
  for (const [lotId, quantity] of positions) {
    if (!remaining) break;
    const delta = Math.min(remaining, quantity);
    if (!delta) continue;
    const key = { companyId, warehouseId, lotId };
    const balance = await tx.stock.updateMany({
      where: { ...key, quantity: { lte: 2_147_483_647 - delta } }, data: { quantity: { increment: delta } },
    });
    if (balance.count !== 1) return invalid("Não foi possível devolver essa quantidade ao estoque.");
    await tx.stockMovement.create({ data: { ...key, deliveryId, actorId, delta } });
    remaining -= delta;
  }
}

/**
 * Preenche o contrato de uma ficha de papel que ainda não tem nenhum, inclusive se já foi conferida (registro preservado).
 * Não altera colaborador, item, quantidade, data, recebimento nem conferência; trocar um contrato existente continua proibido.
 */
export async function assignDeliveryContract(companyId: string, id: string, _: FormResult, data: FormData) {
  const result = await mutate(companyId, canAdminister, async (tx, scope, actorId) => {
    const delivery = await tx.delivery.findUnique({ where: { companyId_id: { companyId, id }, voidedAt: null },
      select: { warehouseId: true, historicalContractId: true, contractNumber: true } });
    if (!delivery) return invalid("Entrega indisponível no histórico.");
    if (delivery.warehouseId || delivery.historicalContractId || delivery.contractNumber) return invalid("Esta entrega já tem contrato e não pode ser alterada por aqui.");
    const contractNumber = field(data, "contractNumber", contractNumberLabel, 120);
    const note = field(data, "note", "Motivo", 500);
    const contractId = await historicalContractId(tx, scope, contractNumber);
    if (!contractId) return invalid(contractRequired);
    const updated = await tx.delivery.updateMany({ where: { companyId, id, voidedAt: null, warehouseId: null, historicalContractId: null, contractNumber: null },
      data: { contractNumber, historicalContractId: contractId } });
    if (updated.count !== 1) return invalid("O registro mudou. Atualize a página.");
    await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: id, kind: "DELIVERY_CONTRACT_ASSIGNED",
      note: JSON.stringify({ contractId, contractNumber, note }) } });
  });
  if (!result.success) return result;
  redirect(`/${companyId}/entregas?informar=${encodeURIComponent(id)}&informado=1`);
}

export async function editDelivery(companyId: string, id: string, _: FormResult, data: FormData) {
  const result = await mutate(companyId, canAdminister, async (tx, scope, actorId) => {
    const key = { companyId_id: { companyId, id } };
    const delivery = await tx.delivery.findUnique({ where: { ...key, voidedAt: null }, include: {
      stock: { select: { warehouse: { select: { unitId: true } } } }, receipt: true,
      retirements: { select: { retiredAt: true }, orderBy: { retiredAt: "asc" }, take: 1 },
      request: { select: { openedAt: true, itemReturn: { select: { returnedAt: true } } } },
      returns: { orderBy: { returnedAt: "asc" }, take: 1, select: { returnedAt: true } },
      _count: { select: { replacementRequests: true } }, proof: { select: { sha256: true } },
    } });
    if (!delivery) return invalid("Entrega indisponível no histórico.");
    if (delivery.conferenceRevision || delivery.receiptClosureReason) return invalid("O registro original tem uma conferência ou um encerramento administrativo e deve permanecer preservado.");
    if (signedReceipt(delivery.receipt)) return invalid("Esta entrega tem assinatura eletrônica e precisa permanecer no histórico.");
    const note = field(data, "note", "Motivo da correção", 500);
    const deliveredAt = parseDay(text(data, "deliveredAt"));
    const today = todayInBrazil();
    if (deliveredAt > today) return invalid("A data da entrega não pode ser futura.");
    // Entrega com baixa no estoque: a nova data segue o mesmo limite do registro (só se a data mudou).
    if (delivery.warehouseId && deliveredAt.getTime() !== delivery.deliveredAt.getTime() && deliveredAt < plusDays(today, -deliveryMaxPastDays)) {
      return invalid(`A data da entrega pode ser de até ${deliveryMaxPastDays} dias atrás.`);
    }
    if (delivery.request && deliveredAt < brazilDay(delivery.request.openedAt)) return invalid("A data não pode ser anterior à abertura da solicitação.");
    if (delivery.request?.itemReturn && deliveredAt < delivery.request.itemReturn.returnedAt) return invalid("A substituição não pode anteceder a devolução registrada.");
    if (delivery.returns[0] && deliveredAt > delivery.returns[0].returnedAt) return invalid("A entrega original não pode ser posterior à devolução registrada.");
    if (delivery.receipt && !delivery.receipt.historical && deliveredAt > brazilDay(delivery.receipt.confirmedAt)) {
      return invalid("A entrega deve anteceder ou coincidir com a confirmação de recebimento.");
    }
    if (delivery.retirements[0] && deliveredAt > brazilDay(delivery.retirements[0].retiredAt)) return invalid("A entrega deve anteceder ou coincidir com a retirada de uso.");
    const editable = deliveryCorrectionFields(delivery);
    const quantity = editable.quantity ? count(data) : delivery.quantity;
    if (quantity < delivery.returnedQuantity + delivery.replacedWithoutReturn) {
      return invalid("A quantidade deve cobrir as unidades já devolvidas ou substituídas.");
    }
    const employeeId = editable.assignment ? field(data, "employee", "Colaborador") : delivery.employeeId;
    const equipmentId = editable.assignment ? field(data, "equipment", "Item") : delivery.equipmentId;
    const contractNumber = !delivery.warehouseId && data.has("contractNumber") ?
      field(data, "contractNumber", contractNumberLabel, 120, true) || null : delivery.contractNumber;
    const historicalId = contractNumber !== delivery.contractNumber ? await historicalContractId(tx, scope, contractNumber) : delivery.historicalContractId;
    // Registro antigo sem contrato pode continuar assim; quem já tem contrato não pode perdê-lo nem apontar para número inexistente.
    if (!delivery.warehouseId && contractNumber !== delivery.contractNumber && (contractNumber || delivery.historicalContractId) && !historicalId) {
      return invalid(contractRequired);
    }
    if (employeeId !== delivery.employeeId && !await tx.employee.findFirst({
      where: { ...employeesWhere(scope), id: employeeId, active: true }, select: { id: true },
    })) return invalid("Selecione um colaborador ativo desta empresa.");
    if (equipmentId !== delivery.equipmentId && !await tx.equipment.findUnique({
      where: { companyId_id: { companyId, id: equipmentId }, active: true }, select: { id: true },
    })) return invalid("Selecione um item ativo desta empresa.");
    const proof = await readAttachment(data, "proof");
    const difference = quantity - delivery.quantity;
    const resetReceipt = Boolean(difference && delivery.receipt && !delivery.receipt.historical);
    if (!difference && deliveredAt.getTime() === delivery.deliveredAt.getTime() &&
        employeeId === delivery.employeeId && equipmentId === delivery.equipmentId && contractNumber === delivery.contractNumber && !proof) return;
    if (delivery.warehouseId && difference > 0) {
      if (!delivery.stock) return invalid("O estoque vinculado à entrega está indisponível.");
      const stocks = await deliveryStock(tx, companyId, delivery.warehouseId, equipmentId, delivery.stock.warehouse.unitId, today, delivery.size);
      await deductDeliveryStock(tx, { companyId, warehouseId: delivery.warehouseId }, id, actorId, stocks, difference);
    }
    if (delivery.warehouseId && difference < 0) {
      await restoreDeliveryStock(tx, companyId, delivery.warehouseId, id, actorId, delivery.quantity, -difference);
    }
    if (resetReceipt) await tx.deliveryReceipt.delete({ where: { companyId_deliveryId: { companyId, deliveryId: id } } });
    const updatedProof = proof && { ...proof.data, name: proof.name };
    await tx.delivery.update({
      where: key, data: { deliveredAt, quantity, employeeId, equipmentId, contractNumber, historicalContractId: historicalId,
        ...(updatedProof && { proof: { upsert: { create: updatedProof, update: updatedProof } } }) },
    });
    await tx.equipmentEvent.create({ data: { companyId, subjectId: id, actorId, kind: "DELIVERY_EDITED", note: JSON.stringify({
      reason: note,
      before: { deliveredAt: delivery.deliveredAt, quantity: delivery.quantity, employeeId: delivery.employeeId,
        equipmentId: delivery.equipmentId, contractNumber: delivery.contractNumber, proofHash: delivery.proof?.sha256, receipt: resetReceipt ? delivery.receipt : undefined },
      after: { deliveredAt, quantity, employeeId, equipmentId, contractNumber, proofHash: updatedProof?.sha256 ?? delivery.proof?.sha256 },
    }) } });
  });
  return finishSave(result.success ? { success: "Entrega atualizada." } : result, data, `/${companyId}/entregas?registrada=editada`);
}

export async function voidDelivery(companyId: string, id: string, _: FormResult, data: FormData) {
  const result = await mutate(companyId, canAdminister, async (tx, _scope, actorId) => {
    const key = { companyId_id: { companyId, id } };
    const delivery = await tx.delivery.findUnique({ where: key, select: { voidedAt: true, warehouseId: true, quantity: true, requestId: true, returnedQuantity: true, replacedWithoutReturn: true,
      conferenceRevision: true, receiptClosureReason: true,
      receipt: { select: { verificationCode: true, acceptanceId: true } },
      request: { select: { replacementFor: { select: { voidedAt: true } } } },
      replacementRequests: { where: { status: { in: ["WAITING_CATALOG", "PENDING_APPROVAL", "WAITING_DELIVERY"] } }, select: { id: true } },
    } });
    if (!delivery) return invalid("Entrega indisponível no histórico.");
    if (delivery.voidedAt) return;
    if (signedReceipt(delivery.receipt)) return invalid("Esta entrega tem assinatura eletrônica e precisa permanecer no histórico.");
    if (delivery.returnedQuantity || delivery.replacedWithoutReturn || delivery.conferenceRevision || delivery.receiptClosureReason) return invalid("Esta entrega tem operações relacionadas e precisa permanecer no histórico.");
    const note = field(data, "note", "Motivo da exclusão", 500);
    if (delivery.warehouseId) {
      await restoreDeliveryStock(tx, companyId, delivery.warehouseId, id, actorId, delivery.quantity, delivery.quantity);
    }
    await tx.delivery.update({ where: key, data: { voidedAt: new Date(), requestId: null } });
    if (delivery.requestId) {
      const status = delivery.request?.replacementFor?.voidedAt ? "CANCELLED" : "WAITING_DELIVERY";
      await tx.equipmentRequest.update({ where: { companyId_id: { companyId, id: delivery.requestId } }, data: { status } });
      await tx.equipmentEvent.create({ data: { companyId, subjectId: delivery.requestId, actorId, kind: status, note: id } });
    }
    for (const { id: replacementId } of delivery.replacementRequests) {
      await tx.equipmentRequest.update({ where: { companyId_id: { companyId, id: replacementId } }, data: { status: "CANCELLED" } });
      await tx.equipmentEvent.create({ data: { companyId, subjectId: replacementId, actorId, kind: "CANCELLED", note: id } });
    }
    await tx.equipmentEvent.create({ data: { companyId, subjectId: id, actorId, kind: "DELIVERY_VOIDED", note: JSON.stringify({
      reason: note, requestId: delivery.requestId, quantity: delivery.quantity,
    }) } });
  });
  if (result.success) redirect(`/${companyId}/entregas?registrada=apagada`);
  return result;
}

export async function closeUnconfirmedReceipt(companyId: string, id: string, _: FormResult, data: FormData) {
  return mutate(companyId, canCloseReceipt, async (tx, scope, actorId) => {
    const reason = text(data, "reason");
    if (!Object.hasOwn(receiptClosureReasons, reason)) return invalid("Selecione o motivo do encerramento.");
    const row = await tx.delivery.findFirst({ where: { AND: [operationalDeliveryWhere(scope), {
      id, warehouseId: { not: null }, employee: { active: false }, receipt: null, receiptClosureReason: null, retirements: { none: {} },
    }] } });
    if (!row || !remainingItemQuantity(row)) return invalid("Recebimento indisponível para encerramento administrativo.");
    await tx.delivery.update({ where: { companyId_id: { companyId, id } }, data: { receiptClosureReason: reason } });
    await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: id, kind: "RECEIPT_CLOSED_ADMINISTRATIVELY",
      note: JSON.stringify({ reason, employeeId: row.employeeId, quantity: remainingItemQuantity(row) }) } });
  });
}

/**
 * Devolução sem troca ou nova entrega. Reduz a quantidade em uso pela entrega original, sem alterar seu registro,
 * confirmação ou comprovante. Material apto volta ao saldo disponível do lote de origem; indisponível não volta ao estoque.
 * Contratos encerrados não recebem devoluções, para nenhum perfil.
 */
export async function registerIndependentReturn(companyId: string, deliveryId: string, returnId: string, expected: number, back: string, _: FormResult, data: FormData) {
  let emptied = false;
  const result = await mutate(companyId, handlesStock, async (tx, scope, actorId) => {
    if (await tx.independentReturn.findUnique({ where: { companyId_id: { companyId, id: returnId } }, select: { id: true } })) return;
    const delivery = await tx.delivery.findFirst({
      where: { AND: [operationalDeliveryWhere(scope), { id: deliveryId }] },
      select: { id: true, employeeId: true, equipmentId: true, warehouseId: true, historicalContractId: true, deliveredAt: true,
        quantity: true, returnedQuantity: true, replacedWithoutReturn: true, conferenceMissing: true, retiredQuantity: true,
        retirements: { select: { id: true, reason: true }, orderBy: { retiredAt: "asc" }, take: 1 }, receipt: { select: { deliveryId: true } },
        equipment: { select: { category: true, reusable: true } },
        stock: { select: { warehouse: { select: { id: true, active: true, unitId: true } } } },
        historicalContract: { select: { id: true, active: true, unitId: true } },
        replacementRequests: { where: { status: { in: ["WAITING_CATALOG", "PENDING_APPROVAL", "WAITING_DELIVERY"] } }, select: { id: true }, take: 1 } },
    });
    if (!delivery) return invalid("Entrega indisponível no seu escopo.");
    const contract = delivery.stock?.warehouse ?? delivery.historicalContract;
    if (contract && !contract.active) return invalid(closedContractReturn);
    if (delivery.replacementRequests.length) return invalid("Há uma troca em aberto para esta entrega. Conclua ou cancele a troca antes da devolução.");
    const remaining = remainingItemQuantity(delivery);
    if (remaining !== expected) return invalid("O registro mudou. Atualize a página e confira a quantidade disponível.");
    const quantity = count(data, "quantity", Math.max(remaining, 1));
    if (!remaining) return invalid(delivery.retirements.length ? "As unidades retiradas de uso desta entrega já foram devolvidas." : "Não há unidades em uso nesta entrega.");
    if (quantity > remaining) return invalid(`A devolução deve ter de 1 a ${remaining} un.`);
    const returnedAt = parseDay(text(data, "returnedAt"));
    if (returnedAt > todayInBrazil() || returnedAt < delivery.deliveredAt) return invalid("A data da devolução deve ficar entre a entrega e hoje.");
    const condition = text(data, "condition");
    if (condition !== "apto" && condition !== "indisponivel") return invalid("Selecione a condição do material.");
    // Item retirado de uso pode ser recolhido fisicamente, mas nunca volta ao saldo disponível: o apto só cobre as unidades em uso.
    // "Não recebi": nada foi usado, então todas as unidades podem voltar como aptas, inclusive EPI de uso individual.
    const refused = notReceived(delivery);
    const inUse = refused ? remaining : inUseQuantity(delivery);
    if (condition === "apto" && quantity > inUse) return invalid(inUse ? `Só ${inUse} un. seguem em uso; as unidades retiradas de uso são devolvidas como indisponíveis.` :
      "Este item foi retirado de uso. Registre a devolução como indisponível.");
    const retiredReturned = refused ? Math.min(delivery.retiredQuantity, quantity) : retiredConsumed(delivery, quantity, condition === "apto");
    // EPI de uso individual não volta ao estoque: só uniforme ou EPI marcado como reutilizável.
    if (condition === "apto" && !refused && !itemReturnsToStock(delivery.equipment)) return invalid(personalUseReturn);
    const lotId = await deliveryOriginLot(tx, companyId, delivery.warehouseId, delivery.id);
    const origin = lotId && delivery.warehouseId ? { companyId, warehouseId: delivery.warehouseId, lotId } : null;
    if (condition === "apto") {
      if (!origin) return invalid("Não foi possível identificar o lote original desta entrega. Registre como indisponível e trate a entrada no estoque, se for o caso.");
      const lot = await tx.equipmentLot.findFirst({ where: { companyId, id: origin.lotId, ...availableLotWhere(todayInBrazil()) }, select: { id: true } });
      if (!lot) return invalid("O lote original está vencido, bloqueado ou o item está inativo. Registre o material como indisponível.");
    }
    const updated = await tx.delivery.updateMany({ where: { companyId, id: delivery.id, returnedQuantity: delivery.returnedQuantity, retiredQuantity: delivery.retiredQuantity },
      data: { returnedQuantity: { increment: quantity }, retiredQuantity: { decrement: retiredReturned } } });
    if (updated.count !== 1) return invalid("O registro mudou. Atualize a página e confira a quantidade disponível.");
    emptied = quantity === remaining;
    await tx.independentReturn.create({ data: { companyId, id: returnId, deliveryId: delivery.id, actorId, quantity, returnedAt, condition,
      warehouseId: origin?.warehouseId ?? null, lotId: origin?.lotId ?? null } });
    if (condition === "apto" && origin) {
      const credited = await tx.stock.updateMany({ where: { ...origin, quantity: { lte: 2_147_483_647 - quantity } }, data: { quantity: { increment: quantity } } });
      if (credited.count !== 1) return invalid("Não foi possível devolver essa quantidade ao estoque.");
      await tx.stockMovement.create({ data: { ...origin, actorId, delta: quantity, returnId } });
    }
    await tx.equipmentEvent.create({ data: { companyId, actorId, subjectId: delivery.id, kind: "INDEPENDENT_RETURN_RECORDED", note: JSON.stringify({
      returnId, employeeId: delivery.employeeId, equipmentId: delivery.equipmentId, contractId: contract?.id ?? null, unitId: contract?.unitId ?? null,
      lotId: origin?.lotId ?? null, quantity, condition, retired: retiredReturned > 0, retiredReturned, returnedAt: returnedAt.toISOString().slice(0, 10), remainingBefore: remaining, remainingAfter: remaining - quantity,
    }) } });
  });
  if (!result.success) return result;
  // Devolveu tudo: a janela não tem mais o que mostrar; volta para a lista de origem com o aviso de sucesso.
  if (emptied && back.startsWith(`/${companyId}/`) && !back.startsWith("//") && !back.includes("\\")) {
    redirect(`${back.slice(0, 300)}${back.includes("?") ? "&" : "?"}registrada=devolvida`);
  }
  return { success: "Devolução registrada." };
}

export async function confirmReceipt(companyId: string, deliveryId: string, _: FormResult, data: FormData) {
  return confirmReceipts(companyId, [deliveryId], _, data);
}

/**
 * Confirmação de recebimento pelo próprio colaborador, de uma ou várias entregas.
 * Com termo vigente, gera um único aceite eletrônico: conteúdo exibido, hash, selo HMAC do servidor, código curto, IP e navegador.
 * Sem termo, registra a confirmação simples. O conteúdo aceito precisa ser exatamente o exibido (impressão digital do formulário).
 */
export async function confirmReceipts(companyId: string, deliveryIds: string[], _: FormResult, data: FormData) {
  const ids = [...new Set(deliveryIds)].slice(0, 200);
  const request = await headers();
  const ipAddress = (request.get("x-forwarded-for")?.split(",")[0] ?? request.get("x-real-ip") ?? "").trim().slice(0, 64) || null;
  const userAgent = request.get("user-agent")?.slice(0, 300) || null;
  const result = await mutate(companyId, hasPersonalEquipment, async (tx, scope, actorId) => {
    const deliveries = await tx.delivery.findMany({
      where: { companyId, id: { in: ids }, employeeId: ownEmployeeId(scope), voidedAt: null },
      select: { id: true, deliveredAt: true, warehouseId: true, retirements: { select: { id: true }, take: 1 },
        receipt: { select: { deliveryId: true } }, receiptClosureReason: true, quantity: true, returnedQuantity: true, replacedWithoutReturn: true,
        employee: { select: { id: true, name: true, registration: true } },
        equipment: { select: { id: true, name: true, certificate: true } },
      },
      orderBy: [{ deliveredAt: "asc" }, { id: "asc" }],
    });
    if (deliveries.length !== ids.length) return invalid("Esta entrega não está no seu histórico pessoal.");
    const pending = deliveries.filter((delivery) => !delivery.receipt);
    if (!pending.length) return;
    if (pending.length !== deliveries.length) return invalid("Uma das entregas já foi confirmada. Atualize a página.");
    if (pending.some((delivery) => !delivery.warehouseId || delivery.retirements.length || delivery.receiptClosureReason || !remainingItemQuantity(delivery))) {
      return invalid("Esta entrega não aguarda confirmação de recebimento.");
    }
    const confirmedAt = new Date();
    const term = await activeReceiptTerm(tx, companyId);
    if (!term && data.has("receiptPreview")) return invalid("O termo foi alterado. Atualize a página.");
    let acceptanceId: string | null = null;
    if (term) {
      const preview = receiptPreview(companyId, term, pending[0].employee, pending);
      if (data.get("acceptReceipt") !== "on" || data.get("receiptPreview") !== receiptHash(JSON.stringify(preview))) {
        return invalid("Aceite o termo apresentado. Se o termo ou os dados da entrega mudaram, atualize a página e confira os itens.");
      }
      if (!sealAvailable()) return invalid("A assinatura eletrônica está indisponível. Avise o administrador.");
      acceptanceId = randomUUID();
      let code = acceptanceCode(companyId);
      while (await tx.receiptAcceptance.findUnique({ where: { code }, select: { id: true } })) code = acceptanceCode(companyId);
      const signedContent = JSON.stringify({ ...preview, actorId, confirmedAt: confirmedAt.toISOString(), method: "Conta autenticada",
        code, ipAddress, userAgent } satisfies SignedReceipt);
      await tx.receiptAcceptance.create({ data: { companyId, id: acceptanceId, code, termVersion: term.number, actorId, confirmedAt,
        signedContent, signatureHash: receiptHash(signedContent), seal: receiptSeal(signedContent), ipAddress, userAgent } });
    }
    for (const delivery of pending) {
      await tx.deliveryReceipt.create({ data: { companyId, deliveryId: delivery.id, actorId, confirmedAt, acceptanceId } });
      await tx.delivery.update({ where: { companyId_id: { companyId, id: delivery.id } }, data: { trackedUsage: true } });
      await tx.equipmentEvent.create({ data: { companyId, subjectId: delivery.id, actorId, kind: "RECEIPT_CONFIRMED", occurredAt: confirmedAt,
        ...(acceptanceId && { note: JSON.stringify({ acceptanceId, termVersion: term!.version, deliveries: pending.length }) }) } });
    }
  });
  // O cartão sai de "Aguardando confirmação": volta para Meus EPIs com o aviso de sucesso.
  if (result.success) redirect(`/${companyId}/meus-epis?confirmado=${ids.length}`);
  return result;
}
