-- EPI reutilizável: só uniforme e EPI marcado como reutilizável podem voltar ao estoque numa devolução "apto para reutilização".
-- Só adiciona a coluna (padrão: não reutilizável); nada existente é alterado.
ALTER TABLE "Equipment" ADD COLUMN "reusable" BOOLEAN NOT NULL DEFAULT false;
