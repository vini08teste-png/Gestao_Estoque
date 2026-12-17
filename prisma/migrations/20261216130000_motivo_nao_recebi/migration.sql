-- Motivo próprio para o "Não confirmar": o colaborador não recebeu o item ou recebeu o item errado.
ALTER TYPE "RetirementReason" ADD VALUE IF NOT EXISTS 'NOT_RECEIVED' BEFORE 'EXPIRED';
