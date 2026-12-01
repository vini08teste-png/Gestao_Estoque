# Etapa final da refatoração operacional

Esta etapa conclui a [revisão complementar](revisao-complementar.md). Ela implementa as decisões aprovadas e os refinamentos de lógica encontrados na auditoria seguinte. As regras definitivas também estão no [GUIA_CODEX.md](../GUIA_CODEX.md).

## Decisões implementadas

| Regra | Comportamento |
| --- | --- |
| Reativação de contrato | Só o administrador reativa. O identificador e o histórico são preservados. Vínculos, responsáveis, saldos e solicitações não são restaurados. A ação fica na auditoria (`CONTRACT_REOPENED`). |
| Mudança de contrato | Ao encerrar o vínculo do colaborador com um contrato, as solicitações abertas desse contrato são canceladas na mesma transação. O motivo é "Cancelado automaticamente por mudança de contrato.". O formulário avisa antes de salvar. |
| Devolução independente | Total ou parcial, sem troca. Material apto volta ao lote de origem, quando o lote é identificado e está liberado. Material indisponível não volta ao estoque. A entrega original não é alterada. |
| Contrato encerrado | Não recebe devoluções, para nenhum perfil. Depois da reativação, a devolução volta a ser permitida. |
| Entrega pelo próprio R.O. | O R.O. registra a própria entrega nos contratos sob sua responsabilidade. A confirmação de recebimento é outra operação, feita na área pessoal. |
| Mínimo por contrato | Ordem: mínimo do contrato, depois mínimo geral do item na unidade, depois o padrão de 5 unidades. Saldo igual ao mínimo é normal. Zero desativa apenas o alerta de saldo baixo. |

## Refinamentos de lógica

| Código | Problema | Correção |
| --- | --- | --- |
| A1 | Todo build de produção aplicava as migrações no banco oficial. | A migração no build só roda com `RUN_DB_MIGRATIONS=true`. Veja [Publicação](#publicação). |
| A2 | A regra `ui-ux-2.0/` do `.gitignore` ignorava arquivos novos em `docs/ui-ux-2.0/`. | A regra passou a ser `/ui-ux-2.0/` (só a pasta da raiz). |
| A3 | O mínimo geral gerava um alerta "zerado" em cada contrato da unidade, mesmo nos que nunca usaram o item. | O alerta só aparece nos contratos que têm ou já tiveram posição do item, ou que têm mínimo próprio. Se nenhum contrato tem o item, a unidade recebe um único alerta, "Nenhum contrato com o item". |
| M1 | A correção do Histórico permitia trocar colaborador ou item de uma entrega com devolução. | Devoluções e substituições travam colaborador, item e quantidade na correção. A exclusão já era bloqueada. |
| M2 | Desativar o colaborador não cancelava os pedidos abertos, que seguiam bloqueando o encerramento do contrato. | O desligamento cancela todas as solicitações abertas, com o motivo "Cancelado automaticamente pelo desligamento do colaborador.". Vale para o cadastro e para a janela "Desativar colaborador". O formulário avisa antes. |
| M3 | Na transferência, o contrato principal anterior continuava marcado como vínculo. | Ao trocar o contrato principal, o anterior é desmarcado por padrão. O administrador pode marcá-lo de novo. |
| M4 | O R.O. podia zerar o mínimo do próprio contrato e silenciar o alerta. | O R.O. só pode definir um mínimo igual ou maior que o mínimo geral. Reduzir é decisão do gestor ou do administrador. |
| M5 | Pedidos antigos sem contrato não eram cancelados na transferência e bloqueavam todos os contratos da unidade. | Na transferência, eles contam como do contrato principal anterior. No encerramento, só bloqueiam o contrato do próprio colaborador (ou todos, se o colaborador não tiver contrato). |
| R6 | Item retirado de uso não podia ser devolvido fisicamente. | A devolução é permitida, sempre como indisponível. |
| R7 | Na troca, o item antigo só podia ir para descarte. | A troca aceita "Descarte" (padrão) ou "Apto para reutilização". Apto volta ao lote de origem com a movimentação "Devolução na troca". |
| B1 | A entrega registrada pelo próprio destinatário só aparecia marcada linha a linha. | O Histórico tem o filtro "Somente registradas pelo próprio destinatário". |
| B2 | Os cards da Visão geral perdiam o filtro de unidade. | Os links levam `unidade=` para Alertas, Relatórios, Colaboradores, Estoque e Solicitações. Colaboradores (administrador) e Solicitações passaram a aceitar esse filtro. |

Regras confirmadas sem mudança: padrão de 5 unidades (R1), saldo igual ao mínimo é normal (R2), ficha de papel bloqueada para o próprio cadastro (R3), material indisponível não vira estoque bloqueado (R4) e devolução permitida em entrega ainda não confirmada (R5).

Pedidos abertos de colaboradores **já inativos** antes desta versão não são cancelados automaticamente. O administrador pode cancelá-los em Solicitações.

## Migrações

Todas são aditivas. O código anterior continua funcionando com o banco migrado.

| Migração | Conteúdo |
| --- | --- |
| `20261201090000_conferencia_por_item` | Data da conferência e itens encontrados sem registro. |
| `20261202090000_etapa_final_operacional` | Devoluções independentes, origem da movimentação de devolução e mínimo por contrato. |
| `20261203090000_troca_com_retorno_ao_estoque` | Condição da devolução na troca (`descarte` por padrão ou `apto`), lote de origem e origem da movimentação (`tradeReturnId`). |

## Validação

- Build de produção, verificação de tipos, `git diff --check` e `prisma validate`.
- Suíte Playwright completa em banco isolado recriado do zero. A suíte [rules-refinement.spec.ts](../tests/rules-refinement.spec.ts) cobre os refinamentos. A suíte [final-operations.spec.ts](../tests/final-operations.spec.ts) cobre as decisões aprovadas.

## Publicação

O código novo usa tabelas e colunas novas. Por isso, a ordem é **migrar primeiro, publicar depois**:

1. Criar uma branch do Neon a partir da produção (ou fazer `pg_dump -Fc`).
2. Ensaiar `npm run db:migrate` nessa branch e revisar Minha equipe, Meus EPIs, Estoque e Alertas apontando para ela.
3. Aplicar a migração na produção, de uma destas formas:
   - `npm run db:migrate` com a conexão oficial, em ambiente seguro;
   - ou definir `RUN_DB_MIGRATIONS=true` no ambiente **Production** do Vercel só para o deploy que deve migrar e remover a variável em seguida.
4. Fazer o merge na `main` para publicar o código.
5. Se algo falhar, usar **Instant Rollback** no Vercel. A versão anterior funciona com o banco migrado.

Enviar o código para a `main` **antes** de migrar quebraria as telas que usam as tabelas novas. Por isso, esta etapa foi enviada ao GitHub em uma branch separada, sem merge.
