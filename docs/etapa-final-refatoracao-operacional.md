# Etapa final da refatoração operacional

Esta etapa conclui a [revisão complementar](revisao-complementar.md). Ela implementa as decisões aprovadas, os refinamentos de lógica e as verificações da auditoria de encerramento. As regras definitivas também estão no [GUIA_CODEX.md](../GUIA_CODEX.md).

## Decisões implementadas

| Regra | Comportamento |
| --- | --- |
| Reativação de contrato | Só o administrador reativa. O identificador e o histórico são preservados. Vínculos, responsáveis, saldos e solicitações não são restaurados. A ação fica na auditoria (`CONTRACT_REOPENED`). |
| Mudança de contrato | Ao encerrar o vínculo do colaborador com um contrato, as solicitações abertas desse contrato são canceladas na mesma transação. O motivo é "Cancelado automaticamente por mudança de contrato.". O formulário avisa antes de salvar. |
| Devolução independente | Total ou parcial, sem troca. Material apto volta ao lote de origem quando o lote é identificado e elegível. Material indisponível não volta ao estoque. A entrega original não é alterada. |
| Contrato encerrado | Não recebe devoluções, para nenhum perfil. Depois da reativação, a devolução volta a ser permitida. |
| Entrega pelo próprio R.O. | O R.O. registra a própria entrega nos contratos sob sua responsabilidade. A confirmação de recebimento é outra operação, feita na área pessoal. |
| Mínimo por contrato | Veja [Estoque mínimo](#estoque-mínimo). |

## Refinamentos de lógica

| Código | Correção |
| --- | --- |
| A1 | A migração no build só roda em produção com `RUN_DB_MIGRATIONS=true`. Veja [Publicação](#publicação). |
| A2 | A regra do `.gitignore` passou a ser `/ui-ux-2.0/`, só a pasta da raiz. |
| A3 | O mínimo geral só gera alerta nos contratos que têm ou já tiveram posição do item, ou que têm mínimo próprio. Se nenhum contrato tem o item, a unidade recebe um único alerta, "Nenhum contrato com o item". |
| M1 | Devoluções e substituições travam colaborador, item e quantidade na correção do Histórico. A exclusão já era bloqueada. |
| M2 | O desligamento cancela todas as solicitações abertas do colaborador, com o motivo "Cancelado automaticamente pelo desligamento do colaborador.". Vale para o cadastro e para "Desativar colaborador". O formulário avisa antes. |
| M3 | Ao trocar o contrato principal, o anterior é desmarcado por padrão. O administrador pode marcá-lo de novo. |
| M4 | Decisão final: o mínimo é definido pelo gestor (e pelo administrador). R.O. e operador consultam. |
| M5 (decisão final) | Registros antigos sem contrato são válidos e não são atribuídos a nenhum contrato. A partir de 01/12/2026, todo EPI novo pertence a um contrato. Veja [Contrato obrigatório](#contrato-obrigatório). |
| R6 | Item retirado de uso pode ser devolvido fisicamente, sempre como indisponível. Veja [Devoluções e retiradas de uso](#devoluções-e-retiradas-de-uso). |
| R7 | Na troca, a condição do item antigo é obrigatória: "Descarte" ou "Apto para reutilização". |
| B1 | O Histórico tem o filtro "Somente registradas pelo próprio destinatário". |
| B2 | Os cards da Visão geral levam `unidade=` para Alertas, Relatórios, Colaboradores, Estoque e Solicitações. |

## Estoque mínimo

**Regras atuais**, mantidas até a decisão definitiva:

- **Mínimo efetivo.** É o mínimo do contrato. Sem ele, vale o mínimo geral do item na unidade. Sem nenhum dos dois, vale o padrão de 5 unidades.
- **Padrão de 5 unidades.** Foi mantido para não apagar os alertas atuais das unidades sem configuração. Removê-lo faria sumir, sem aviso, todos os alertas de estoque baixo dessas unidades.
- **Quem define.** O mínimo geral e o mínimo do contrato são definidos pelo gestor, nas suas unidades, e pelo administrador. R.O. e operador apenas consultam. Assim, quem opera o contrato não altera o próprio alerta.
- **Desativar o alerta de estoque baixo.** O gestor ou o administrador define o mínimo como **0**. O alerta de **estoque zerado** continua sempre ativo.
- **Ausência de configuração × zero.** Sem configuração, o sistema herda o nível acima (geral e, depois, o padrão de 5). Zero é uma escolha explícita: "não alertar saldo baixo". Em Estoque, "Utilizar mínimo geral do item" remove o mínimo do contrato e volta a herdar. "Usar padrão" remove o mínimo geral da unidade.
- **Situações.** Saldo 0 é "sem estoque". Saldo abaixo do mínimo é "estoque baixo". Saldo igual ou acima do mínimo é "normal".

**Onde a regra aparece.** Todas as telas usam o mesmo cálculo (`stockAlerts` e `effectiveMinimum`, em [stock-availability.ts](../lib/stock-availability.ts)):

| Tela | Uso |
| --- | --- |
| Estoque | Selo "Estoque baixo · mín. X" por contrato e item; janela "Estoque mínimo do contrato" com origem do limite. |
| Alertas | Lista "Estoque baixo ou zerado", com saldo, mínimo e origem. |
| Visão geral | Painel "Estoque baixo ou zerado" e card de alertas, com o mesmo cálculo e o filtro de unidade. |
| Relatórios | Não calcula mínimo. Os relatórios são de entregas, pendências, vencimentos e ficha individual. |

O texto da tela "Estoque mínimo" dizia que o alerta aparecia quando o saldo "atinge" o mínimo. Foi corrigido para "fica abaixo do mínimo".

## Tratamento administrativo em Solicitações

O administrador vê o painel **Tratamento administrativo** em Solicitações quando há pedidos que precisam de tratamento. Ele tem dois grupos:

- **Colaboradores inativos.** São pedidos abertos de colaboradores desativados antes do cancelamento automático. A migração **não** cancela esses registros.
- **Sem contrato.** São pedidos anteriores à obrigatoriedade de contrato. Continuam válidos e ficam só para consulta, sem cancelamento em lote. Podem ser atendidos ou encaminhados a um contrato do colaborador com "Encaminhar pedido".

Como funciona:

- O link do grupo filtra a lista.
- Antes de confirmar, o painel mostra quantas solicitações serão canceladas e com qual motivo.
- A confirmação vale só para a lista exibida. Se algum pedido mudar ou aparecer outro, nada é cancelado, e a tela pede para revisar.
- Cada pedido cancelado mantém o registro e recebe um evento de auditoria (`CANCELLED`, com `batch: true` e o grupo).
- Outros perfis não veem o painel.

**Regra M5 revisada:**

- Na transferência, só são cancelados os pedidos com contrato igual ao vínculo encerrado. O pedido sem contrato é preservado.
- No encerramento de contrato, o pedido sem contrato continua contando como pendência em todos os contratos da unidade até ser tratado. É a opção conservadora, porque a origem não é conhecida.
- O desligamento cancela todos os pedidos abertos da pessoa, com ou sem contrato, porque a regra se refere à pessoa, não ao contrato.

## Contrato obrigatório

Decisão de 01/12/2026: a partir desta data, todo EPI registrado pertence a um contrato.

- Solicitações e entregas com baixa no estoque já exigiam contrato.
- A ficha de papel (entrega anterior) passou a exigir o número de um contrato cadastrado no escopo. O contrato pode estar encerrado. Em "Salvar e continuar", o número fica preenchido para o próximo registro.
- A importação de histórico passou a exigir o contrato.
- Na correção, um registro que tem contrato não pode perdê-lo. Um registro antigo sem contrato pode continuar assim.
- Registros anteriores sem contrato (entregas e solicitações) continuam válidos. Nada é alterado ou cancelado na migração.

## Devoluções e retiradas de uso

**Devolução física de item retirado de uso:**

- Não reduz de novo a quantidade em uso. Entregas retiradas já ficam fora de todos os cálculos de uso (Meus EPIs, Minha equipe, Visão geral e conferência).
- Não gera saldo negativo. A quantidade é limitada ao que resta da entrega.
- Não permite devolução duplicada. Depois de devolvido, a tela informa "As unidades retiradas de uso desta entrega já foram devolvidas.". Um formulário aberto antes é recusado com "O registro mudou".
- Não disponibiliza o material. A condição é sempre "indisponível", e a condição "apto" é recusada no servidor.
- Preserva os eventos anteriores. Acrescenta apenas `INDEPENDENT_RETURN_RECORDED`, com `retired: true`.

**Retorno ao estoque.** O material só volta ao saldo disponível, na devolução independente ou na troca, quando todas estas condições valem:

1. A condição foi avaliada. Na troca, a escolha entre "Descarte" e "Apto para reutilização" é obrigatória e nenhuma vem marcada.
2. A reutilização foi autorizada. A opção "Apto" é marcada por um perfil de estoque, e a escolha fica registrada na auditoria.
3. O lote de origem foi identificado pela baixa da entrega.
4. O lote é elegível: não está vencido nem bloqueado, e o item está ativo.
5. O contrato está ativo.
6. O item não foi retirado de uso.

Quando alguma condição falha, a opção "Apto" fica desabilitada e o servidor também a recusa.

## Migrações

As três migrações novas são aditivas. Elas se somam às cinco migrações de 30/11 já presentes na `main`.

| Migração | Conteúdo |
| --- | --- |
| `20261201090000_conferencia_por_item` | Data da conferência e itens encontrados sem registro. |
| `20261202090000_etapa_final_operacional` | Devoluções independentes, origem da movimentação de devolução e mínimo por contrato. |
| `20261203090000_troca_com_retorno_ao_estoque` | Condição da devolução na troca (`descarte` por padrão ou `apto`), lote de origem e origem da movimentação (`tradeReturnId`). |

**Ensaio.** Foi feito em um banco isolado com dados representativos, a partir de `20261127143100`:

- backup com `pg_dump`;
- aplicação real das 8 migrações pendentes (5 de 30/11 e 3 desta etapa);
- comparação das contagens antes e depois;
- restauração do backup em outro banco.

A única diferença é a esperada: o vínculo explícito do R.O. criado em 30/11. A restauração ficou idêntica ao estado anterior.

**Compatibilidade com a versão anterior.** Foi verificada no banco migrado:

- A baixa de entrega gravada sem as colunas novas é aceita.
- A devolução de troca gravada sem condição vira "descarte", sem lote.
- As restrições novas recusam devolução "apto" sem lote, condição desconhecida e crédito de troca com quantidade negativa.

## Publicação

**Configuração atual:**

- `RUN_DB_MIGRATIONS` não existe no projeto e fica **desativada por padrão**.
- O build só migra quando `VERCEL_ENV=production` **e** `RUN_DB_MIGRATIONS=true`.
- Deploys de **Preview** nunca executam migração, qualquer que seja a variável.

**Verificação pendente no painel do Vercel.** Confirme que o ambiente **Preview** não usa a `DATABASE_URL` oficial. A aplicação de prévia não migra, mas poderia ler e gravar dados oficiais se usar a mesma conexão.

**Rollback da aplicação × recuperação do banco**

- O **Instant Rollback** do Vercel volta apenas o código. As migrações aplicadas continuam no banco.
- Como as migrações são aditivas, a versão anterior funciona com o banco migrado. Os dados criados pela versão nova continuam gravados, e a versão anterior não os exibe: devoluções independentes, mínimos por contrato e condição da troca.
- A **recuperação do banco** é outra operação. Restaura-se o backup ou a branch do Neon criada antes da migração. Esse caminho **perde** tudo o que foi gravado depois do backup. Use-o só se houver dano nos dados.

**Roteiro definitivo:**

1. **Autorização.** Obter a aprovação para migrar e publicar.
2. **Verificar Preview.** Conferir no Vercel que Preview usa um banco separado.
3. **Backup.** Criar uma branch do Neon a partir da produção e registrar o horário.
4. **Ensaio na cópia.**
   - Na branch do Neon, rodar `validacao.sql` (contagens), depois `npm run db:migrate`, depois `validacao.sql` de novo.
   - Contar os pedidos abertos de inativos e os pedidos sem contrato.
   - Abrir a aplicação apontando para a branch e revisar Minha equipe, Meus EPIs, Estoque, Alertas e Solicitações.
5. **Migrar a produção.** Usar uma destas formas:
   - `npm run db:migrate` com a conexão oficial, em ambiente seguro;
   - ou ligar `RUN_DB_MIGRATIONS=true` em **Production**, fazer um redeploy da versão atual e **remover a variável** em seguida.
6. **Conferir.** Ver em `_prisma_migrations` as 8 migrações e repetir as contagens. O código atual da `main` continua funcionando.
7. **Publicar o código.** Fazer o merge da branch na `main`. O build não migra.
8. **Validar em produção.**
   - Logar com cada perfil.
   - Abrir Visão geral, Estoque (mínimo do contrato), Alertas, Solicitações (tratamento administrativo), Histórico (filtro e devolução) e Minha equipe (conferência).
9. **Tratar pendências.** Usar o painel de tratamento administrativo para os pedidos de inativos e sem contrato.
10. **Em caso de falha.** Fazer o Instant Rollback do código. Restaurar o banco do passo 3 só se houver dano nos dados.

Enviar o código para a `main` **antes** do passo 5 quebraria as telas que usam as tabelas novas.

## Validação

O resultado da execução completa está no relatório de encerramento da conversa. Os cenários desta etapa estão em [rules-refinement.spec.ts](../tests/rules-refinement.spec.ts) e [final-operations.spec.ts](../tests/final-operations.spec.ts).
