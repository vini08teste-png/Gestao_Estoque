# Refatoração das regras operacionais

Esta revisão parte do relatório da versão `08e475c`. O objetivo é preservar os registros existentes enquanto muda a forma de operar contratos, estoque e EPIs em uso.

## 1. Perfis e permissões

O perfil **Responsável Operacional (R.O.)** usa o mesmo identificador interno `SUPERVISOR`. A permissão operacional vem dos vínculos de contrato marcados para o R.O. O gestor pode conceder e remover esses vínculos dentro das unidades autorizadas. A alteração registra autor, pessoa, contrato, permissão anterior e nova. Ao remover a última atribuição pelo fluxo de responsabilidades, a conta passa para Colaborador.

O R.O. pode aprovar o próprio pedido quando a aprovação estiver ativa e o pedido pertencer a um contrato sob sua responsabilidade. A aprovação usa a mesma auditoria dos demais pedidos. O fluxo de registro da própria entrega segue as regras anteriores.

Arquivos principais [cadastros e acessos](../app/organization-actions.ts), [escopos](../lib/directory.ts), [equipamentos](../app/equipment-actions.ts), [página por empresa](<../app/[companyId]/[[...path]]/page.tsx>) e [Equipe](../components/team-overview.tsx). A migração [responsabilidade operacional explícita](../prisma/migrations/20261130110000_responsabilidade_operacional_explicita/migration.sql) materializa as permissões herdadas do contrato principal, preservando vínculos explícitos existentes.

## 2. EPIs em uso e trocas

Entregas acompanhadas são somadas pela quantidade restante. Devolução, troca sem devolução e retirada de uso reduzem a disponibilidade registrada. Entregas aguardando confirmação aparecem à parte. O Histórico e a ficha preservam os lançamentos individuais. **Meus itens** mostra totais e as entregas de origem.

As entregas anteriores à migração e as fichas importadas ficam em **Registros anteriores a conferir** quando há quantidade restante. Essa lista é o ponto de partida para a conferência física. A regra para validar o saldo inicial será decidida antes da aplicação definitiva em produção. Como escolha conservadora, a migração não considera automaticamente em uso nem as entregas antigas que já tinham confirmação. Uma confirmação feita após a migração torna a entrega acompanhada.

No atendimento de troca, o operador informa a data de devolução ou marca que o item está indisponível e registra a justificativa. Na exceção, a quantidade deixa de contar em uso e a autoria fica na auditoria. Se o atendimento for reaberto, a exceção registrada é reaproveitada, evitando descontar duas vezes.

Arquivos principais [cálculo de uso](../lib/equipment.ts), [Histórico e Meus itens](../components/equipment-pages.tsx), [formulário de entrega](../components/delivery-fields.tsx), [Equipe](../components/team-overview.tsx), [escopo de recebimentos](../lib/equipment-access.ts), [comprovantes](../lib/receipt-signature.ts), [painéis](../components/reporting-pages.tsx) e [relatórios](../lib/reporting.ts). A migração [uso e exceção de troca](../prisma/migrations/20261130110100_uso_e_excecao_de_troca/migration.sql) preserva datas, autorias, comprovantes e quantidades originais.

## 3. Estoque

Na lista de saldo, **Editar quantidade** grava a diferença da posição correspondente, com autor, lote, item, contrato, unidade e horário. **Excluir saldo** ajusta a posição para zero e mantém sua trilha de movimentações. Uma mudança de saldo desde que o formulário foi aberto exige nova conferência. Em itens com vários lotes, as ações aparecem por posição.

Na tela de transferências, o R.O. pode executar quando gerencia ambos os contratos ou solicitar autorização quando administra um deles. O gestor ou administrador com acesso às duas pontas autoriza e executa na mesma ação. Cada lote é debitado na origem e creditado no destino na mesma transação. O estado de bloqueio e a validade do lote acompanham a transferência. A lista mostra transferências pendentes, concluídas ou canceladas.

Arquivos principais [ações de estoque](../app/equipment-actions.ts), [operações de contrato](../lib/contract-operations.ts) e [telas de estoque](../components/stock-operations.tsx). As migrações criam o [registro de transferências](../prisma/migrations/20261130110200_transferencias_de_estoque/migration.sql) e distinguem [movimentos de ajuste](../prisma/migrations/20261130110300_movimentos_de_ajuste/migration.sql) de entregas.

## 4. Contratos

O colaborador conserva matrícula e entregas ao mudar de contrato. O R.O. anterior mantém acesso às entregas do contrato que administra. O novo R.O. pode consultar o saldo em uso que veio de outros contratos na ficha da equipe, em resumo por item e quantidade. Os detalhes do histórico continuam limitados ao contrato de origem.

**Estoque → Encerrar contrato** apresenta saldo restante, pedidos pendentes, entregas a confirmar, colaboradores vinculados e transferências pendentes. Pedidos antigos sem contrato definido contam como pendência da unidade até serem resolvidos. A confirmação do encerramento aparece depois que os contadores zeram. Contratos encerrados continuam listados com sua situação, e as operações normais exigem contrato ativo. O encerramento usa o campo ativo já existente e preserva o histórico.

Arquivos principais [verificação de pendências](../lib/contract-operations.ts), [tela de estoque](../components/stock-operations.tsx), [janela de encerramento](../components/contract-closure-dialog.tsx), [ações de estoque e entrega](../app/equipment-actions.ts) e [consulta de equipe](../components/team-overview.tsx).

## 5. Validação

Os testes usam banco isolado. As novas verificações cobrem autorização por empresa e contrato, atribuição e remoção pelo gestor, aprovação própria do R.O., entregas complementares, troca sem devolução, estoque e encerramento. Os testes existentes continuam exercitando troca com devolução parcial, atendimento integral, concorrência, comprovantes e segregação de acesso.

- `npm run build` foi concluído com compilação e verificação TypeScript.
- O Playwright validou 32 cenários em Chrome. Foram 31 aprovados na execução completa. O cenário restante passou ao ser repetido após o ajuste da seleção do rótulo na tabela responsiva. A janela de encerramento foi verificada em 360 × 640 e com fechamento por teclado.
- `git diff --check` foi concluído sem erros.

Arquivos [operações e permissões](../tests/stock-operations.spec.ts), [dados de teste](../tests/fixtures.ts), [fluxos existentes](../tests/quality.spec.ts), [contratos](../tests/multiple-contracts.spec.ts) e [concorrência](../tests/request-concurrency.spec.ts).

O primeiro teste de ajuste encontrou uma restrição antiga que só permitia débitos associados a entregas. A quarta migração passou a admitir débitos de ajuste e transferência com origem identificada. A comparação do schema com o banco ensaiado mostrou diferenças preexistentes nos nomes de chaves estrangeiras e no índice único de itens esperados. As novas relações coincidem com o schema.

### Conferência dos dados antigos

A migração foi ensaiada com registros anteriores em PostgreSQL isolado. As seis entregas, os dois comprovantes e as quatro confirmações foram preservados. Um vínculo herdado de R.O. foi convertido em atribuição explícita. O banco de produção fica pendente da validação do procedimento.

Em uma cópia dos dados oficiais, a conferência pode usar **Registros anteriores a conferir**, a ficha individual e a contagem física. Antes de adotar esses saldos, é preciso validar quem fará a conferência e como cada quantidade será associada à entrega original quando houver divergência. O histórico permanece como fonte das entregas, confirmações e devoluções registradas.

### Decisões em aberto

Continuam em discussão a reativação do contrato, o registro da própria entrega pelo R.O., os pedidos pendentes após mudança de contrato, a confirmação de transferências e materiais em trânsito, as devoluções independentes ou após encerramento, o termo eletrônico oficial, o estoque mínimo por contrato, a reorganização da tela Equipe e o atendimento parcial.
