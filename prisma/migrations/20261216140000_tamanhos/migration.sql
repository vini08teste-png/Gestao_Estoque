-- Tamanhos (roupa por letra, roupa por número, calçado e luva).
-- O tamanho fica no lote: cada lote tem um único tamanho; "" = sem tamanho (itens e saldos atuais).

-- Grade de tamanhos do item.
ALTER TABLE "Equipment" ADD COLUMN "sizeGrid" VARCHAR(20) NOT NULL DEFAULT '';

-- Medidas do colaborador (preenchidas por ele em Meu cadastro).
ALTER TABLE "Employee"
  ADD COLUMN "sizeTop" VARCHAR(8) NOT NULL DEFAULT '',
  ADD COLUMN "sizeBottomLetter" VARCHAR(8) NOT NULL DEFAULT '',
  ADD COLUMN "sizeBottomNumber" VARCHAR(8) NOT NULL DEFAULT '',
  ADD COLUMN "sizeShoe" VARCHAR(8) NOT NULL DEFAULT '',
  ADD COLUMN "sizeGlove" VARCHAR(8) NOT NULL DEFAULT '';

-- Tamanho do lote, do pedido, da entrega e da transferência.
ALTER TABLE "EquipmentLot" ADD COLUMN "size" VARCHAR(8) NOT NULL DEFAULT '';
ALTER TABLE "EquipmentRequest" ADD COLUMN "size" VARCHAR(8) NOT NULL DEFAULT '';
ALTER TABLE "Delivery" ADD COLUMN "size" VARCHAR(8) NOT NULL DEFAULT '';
ALTER TABLE "StockTransfer" ADD COLUMN "size" VARCHAR(8) NOT NULL DEFAULT '';

-- Estoque mínimo por tamanho ("" = mínimo do item sem tamanho).
ALTER TABLE "StockMinimum" ADD COLUMN "size" VARCHAR(8) NOT NULL DEFAULT '';
ALTER TABLE "StockMinimum" DROP CONSTRAINT "StockMinimum_pkey";
ALTER TABLE "StockMinimum" ADD CONSTRAINT "StockMinimum_pkey" PRIMARY KEY ("companyId", "unitId", "equipmentId", "size");

ALTER TABLE "ContractStockMinimum" ADD COLUMN "size" VARCHAR(8) NOT NULL DEFAULT '';
ALTER TABLE "ContractStockMinimum" DROP CONSTRAINT "ContractStockMinimum_pkey";
ALTER TABLE "ContractStockMinimum" ADD CONSTRAINT "ContractStockMinimum_pkey" PRIMARY KEY ("companyId", "warehouseId", "equipmentId", "size");
