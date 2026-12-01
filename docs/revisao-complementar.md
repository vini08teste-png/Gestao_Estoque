# Revisão complementar das regras operacionais

Esta revisão continua a [refatoração operacional](refatoracao-operacional.md). Ela corrige a classificação dos EPIs antigos, leva a conferência inicial para a equipe, trata recebimentos de colaboradores desligados, revisa a remoção do R.O. e o encerramento de contratos. As decisões ainda abertas estão em [Decisões pendentes](#decisões-pendentes), sem implementação.

## 1. Situação dos EPIs

| Situação | Significado | Conta como proteção confirmada? | Conta como falta? |
| --- | --- | --- | --- |
| **Em uso** | Entrega acompanhada pelo sistema: confirmada após a migração ou validada na conferência. | Sim | Não |
| **A confirmar** | Entrega com baixa aguardando a confirmação do colaborador. | Não | Não |
| **A conferir** | Entrega anterior ou ficha de papel ainda não validada. | Não | Não |
| **Faltante** | Quantidade esperada sem cobertura de itens em uso, a confirmar ou a conferir. | — | Sim |

Exemplos aplicados pelo cálculo:

- Esperado 2, em uso 0, a conferir 2: situação **Aguardando conferência**, sem falta.
- Esperado 2, em uso 1, a conferir 0: **Faltam 1 un.**

A regra vale em Minha equipe (contadores, filtro **Registros anteriores a conferir** e aba Itens esperados), Meus EPIs (itens esperados mostram "N un. aguardando conferência"), Visão geral (card **Unidades a conferir**), Alertas e no relatório de Pendências. Colaboradores inativos não geram pendência de conferência. Arquivos: [resumo pessoal](../lib/personal-equipment-summary.ts), [Equipe](../components/team-overview.tsx), [painéis](../components/reporting-pages.tsx) e [relatórios](../lib/reporting.ts).

## 2. Conferência inicial

Não há módulo novo. A conferência é uma tela dentro de Colaboradores, aberta por **Conferir EPIs** no menu do colaborador em Minha equipe, na linha de Colaboradores (administrador) ou pelo link **Conferir** no Histórico.

Para cada item, a tela mostra quantidade registrada anteriormente, entregas de origem, quantidade ainda não conferida, quantidade confirmada em posse e quantidade não localizada. O responsável informa apenas **quantas unidades estão com o colaborador**. Não há justificativa obrigatória.

**Associação às entregas originais.** As unidades não localizadas são atribuídas primeiro às entregas mais antigas, e as localizadas permanecem nas mais recentes. Exemplo: entregas de 2 camisas (setembro) e 1 camisa (novembro). Se 2 forem localizadas, a entrega de setembro fica com 1 em uso e 1 não localizada, e a de novembro com 1 em uso. Cada entrega guarda a quantidade não localizada e a data da conferência. A distribuição completa vai para a auditoria.

**Integridade.**

- A quantidade informada é sempre o total em posse do item. Repetir a conferência substitui o resultado anterior, sem somar de novo. A correção fica registrada como `EQUIPMENT_CHECK_CORRECTED`, com antes e depois.
- Enviar a mesma quantidade já registrada é rejeitado.
- Um formulário aberto antes de outra conferência do mesmo item é rejeitado ("O registro mudou").
- A quantidade não pode passar do registrado menos devoluções e trocas sem devolução.
- Entregas já acompanhadas pelo sistema não entram na conferência.
- Com uma troca em aberto para o item, a conferência espera a troca ser concluída ou cancelada.
- Não há movimentação de estoque, devolução fictícia nem alteração de entregas, confirmações ou comprovantes. Entregas conferidas não podem ser editadas ou apagadas no Histórico.

**Itens sem registro.** Na mesma tela, a seção **Itens encontrados sem registro** identifica item e quantidade. Nenhuma entrega é criada. Há um atalho para registrar a entrega anterior quando houver comprovante. A identificação aparece em Minha equipe e em Meus EPIs.

**Permissões.** Administrador na empresa, gestor nas unidades autorizadas e R.O. nos contratos atribuídos. O colaborador consulta o resultado em Meus EPIs. Operador de estoque não confere.

Arquivos: [tela de conferência](../components/equipment-conference.tsx), [consulta](../lib/equipment-check.ts), [distribuição](../lib/equipment.ts) e [ações](../app/equipment-actions.ts).

## 3. Recebimentos de colaboradores desligados

O administrador ou gestor encerra a pendência no Histórico, em **Encerrar recebimento**, com motivo **Desligamento**, **Impossibilidade de contato** ou **Outro**. A ação aparece somente para colaborador inativo com entrega aguardando confirmação.

O registro aparece como **Encerrado administrativamente — recebimento não confirmado**. Não cria confirmação nem assinatura, não muda a autoria da entrega, não registra devolução, não movimenta estoque e preserva o comprovante. O evento `RECEIPT_CLOSED_ADMINISTRATIVELY` guarda responsável, motivo, data e horário. A implementação reaproveita a tabela de entregas com o campo de motivo, sem novo estado de recebimento.

## 4. Remoção da responsabilidade operacional

Ao desmarcar o último contrato em **Gerenciar responsabilidade operacional**:

- A mudança vale apenas para o acesso da empresa atual. Acessos de outras empresas, conta, senha, cadastro, vínculos e histórico ficam preservados.
- Com contrato de trabalho ativo, a pessoa passa a **Colaborador** nesta empresa.
- Sem contrato de trabalho ativo, o acesso nesta empresa é **desativado**, sem excluir a conta. Contam como contrato de trabalho o contrato principal do cadastro e os vínculos que já não eram de responsabilidade. O administrador decide o novo perfil em Acessos e perfis.
- O evento `ACCESS_CHANGED` registra o motivo `sem-vinculo-ativo-de-colaborador` quando o acesso é desativado.

O identificador interno `SUPERVISOR` foi mantido. A tela de responsabilidade explica esse efeito antes de salvar.

## 5. Encerramento de contratos

Os estados continuam **Ativo** e **Encerrado**. A janela de encerramento lista estoque, solicitações pendentes, entregas a confirmar, colaboradores ativos vinculados e transferências pendentes. Cada pendência agora diz como resolver e abre a lista já filtrada pelo contrato:

| Pendência | Onde resolver |
| --- | --- |
| Estoque | Estoque filtrado pelo contrato: transferir ou ajustar a posição. |
| Solicitações | Solicitações em aberto do contrato: atender, encaminhar ou cancelar. |
| Entregas a confirmar | Histórico do contrato: confirmação pelo colaborador ou encerramento administrativo do desligado. |
| Colaboradores | Colaboradores ativos do contrato: alterar o contrato ou desativar. |
| Transferências | Transferências de estoque: autorizar ou cancelar. |

Recebimentos encerrados administrativamente não bloqueiam. Nenhum registro é apagado.

## 6. Migração

A migração [conferência por item](../prisma/migrations/20261201090000_conferencia_por_item/migration.sql) é somente aditiva:

- adiciona `Delivery.conferenceAt`, preenchida a partir da auditoria nas entregas já conferidas;
- cria `UnregisteredEquipment` para itens encontrados sem registro.

A coluna `conferenceUnregistered`, criada na migração anterior, deixou de ser usada, mas permanece no banco. Isso evita erro na versão em execução durante a publicação. Pode ser removida em uma versão futura. A informação anterior dessa coluna continua nos eventos de conferência.

## 7. Visão geral

A faixa da **Visão geral** voltou ao formato anterior à UI/UX 2.0: fundo na cor da empresa, faixas diagonais, o texto "Acompanhe as entregas, as solicitações e os prazos de EPI." e empresa e perfil em linha menor. Para administrador, gestor, R.O. e operador, o seletor **Unidade** filtra recebimentos, solicitações, colaboradores, contratos, estoque baixo, demanda e prazos. No celular do colaborador, a faixa segue o formato compacto atual.

## 8. Validação

| Verificação | Resultado |
| --- | --- |
| `npm run build` | Concluído com compilação e TypeScript. |
| `npm run typecheck` | Sem erros. |
| `git diff --check` | Sem erros. |
| Playwright completo, no Chrome | **36 de 36 aprovados** na execução final, incluindo os 32 cenários anteriores. |
| Validação das migrações | Ensaio em PostgreSQL isolado, descrito abaixo. |

Os cenários novos estão em [operações complementares](../tests/complementary-operations.spec.ts):

1. **Conferência:** entrega antiga confirmada e ficha de papel ficam a conferir, sem falta, em Minha equipe e Meus EPIs. Cobre quantidade inferior com associação à entrega mais antiga, tela desatualizada em outra sessão, tentativa duplicada, correção, item sem registro, falta após a conferência e resultado visível ao colaborador. Verifica que entregas, confirmações, comprovantes, estoque, movimentações e devoluções não mudam. Operador, R.O. fora do escopo e acesso pela TSA Lynx recebem 404.
2. **Recebimento e contrato:** encerramento administrativo com autor e motivo, sem assinatura, devolução ou estoque. Depois o contrato é encerrado, e uma transferência para contrato encerrado é rejeitada.
3. **R.O.:** a remoção da última responsabilidade preserva o acesso na TSA Lynx e a conta. A pessoa com contrato de trabalho vira Colaborador. A pessoa sem esse vínculo tem o acesso desativado.

Segregação entre empresas, concorrência e atendimento integral continuam cobertos pelos testes de [qualidade](../tests/quality.spec.ts) e de [concorrência](../tests/request-concurrency.spec.ts).

Na primeira execução completa, dois testes falharam:

- O teste novo de R.O. esperava uma mensagem que a tela não exibe quando o acesso é desativado. A tela mostra "Revise o perfil desta pessoa em Acessos e perfis". O teste foi ajustado.
- `login e resumo pessoal...` procurava o título "Meu resumo", que a UI/UX 2.0 esconde no celular desde `569e1aa`. A falha é anterior a esta revisão. O teste passou a verificar "Meus equipamentos".

### Ensaio da migração

Foi usado um banco isolado com as migrações até `20261127143100`. Ele recebeu dados representativos das duas empresas: entrega confirmada com assinatura e comprovante, entrega aguardando confirmação, ficha de papel, entrega com devolução parcial, R.O. com vínculo herdado e pedido aberto. Depois foram feitos backup com `pg_dump`, `prisma migrate deploy` real das seis migrações pendentes e restauração do backup em outro banco.

| Item | Antes | Depois |
| --- | --- | --- |
| Entregas (quantidade · unidades) | 5 · 10 | 5 · 10 |
| Confirmações (com assinatura) | 4 (1) | 4 (1) |
| Comprovantes | 1 | 1 |
| Saldos (unidades) | 16 | 16 |
| Movimentações (soma) | 7 (16) | 7 (16) |
| Devoluções | 1 | 1 |
| Acessos (R.O.) | 5 (1) | 5 (1) |
| Vínculos de contrato (responsabilidade) | 1 (0) | 2 (1) |

A única diferença esperada é o vínculo explícito do R.O., criado pela migração de 30/11. Após a migração, há 4 registros com 7 unidades a conferir e 1 entrega com 2 unidades aguardando confirmação. Nenhum registro foi conferido automaticamente. A restauração reproduziu as contagens iniciais. A comparação entre schema e banco mostrou apenas as diferenças antigas de nomes de chaves estrangeiras e do índice de itens esperados.

### Prints

Em [prints-revisao-complementar](prints-revisao-complementar/): Minha equipe com registros a conferir, conferência antes e depois, Histórico, janela de encerramento, encerramento de recebimento, remoção de responsabilidade, Meus EPIs no celular e Visão geral (TSA, TSA Lynx e celular).

## 9. Produção

**Atenção:** até esta revisão, o [`vercel.json`](../vercel.json) executava `npm run db:migrate` em todo build de produção. Agora a migração no build só ocorre com `RUN_DB_MIGRATIONS=true` (veja [Etapa final](etapa-final-refatoracao-operacional.md#publicação)). As migrações de 30/11 já estavam na `main`; se o Vercel publicou esses commits, elas já foram aplicadas no Neon. Confira na tabela `_prisma_migrations` antes de publicar.

Procedimento recomendado:

1. **Congelar a publicação:** não enviar para `main` até concluir os passos 2 a 4.
2. **Backup:** criar uma branch do Neon ou rodar `pg_dump -Fc` do banco de produção. Registrar o horário.
3. **Ensaio na cópia:** aplicar `prisma migrate deploy` em uma branch do Neon criada a partir da produção. Rodar a consulta de contagens antes e depois. Os itens são entregas, confirmações, comprovantes, vínculos, acessos, saldos, movimentações, devoluções e solicitações. Conferir a quantidade de registros a conferir e os vínculos de R.O. criados. Abrir a aplicação apontando para essa branch e revisar Minha equipe e Meus EPIs.
4. **Decidir quem confere:** definir os responsáveis pela conferência inicial e o prazo. Até lá, os itens aparecem como a conferir, sem gerar falta.
5. **Migrar e publicar:** aplicar `npm run db:migrate` na produção (ou um deploy com `RUN_DB_MIGRATIONS=true`) e depois enviar para `main`. As migrações são aditivas, então a versão anterior continua funcionando com o banco migrado.
6. **Validar:** repetir as contagens em produção e comparar com o passo 3.
7. **Recuperação:** se a validação falhar, voltar o Vercel ao deploy anterior em **Instant Rollback**. Como a migração só acrescenta coluna e tabela, a versão anterior funciona com o banco migrado. Restaurar o backup do passo 2 apenas se houver dano nos dados.

## Decisões pendentes

Nenhum destes pontos foi implementado.

### 7.1 Reativação de contrato

- **Problema:** um contrato encerrado por engano ou retomado pelo cliente.
- **Atual:** não há reativação. É preciso cadastrar outro contrato, e o número não pode se repetir na unidade.
- **Recomendação:** permitir **Reativar contrato** ao administrador, na lista de contratos, com evento `CONTRACT_REOPENED`. É o mesmo contrato com o mesmo número e histórico. Novo número ou novo cliente continua sendo contrato novo. Os vínculos de colaboradores e responsáveis não voltam sozinhos.
- **Impacto técnico:** baixo, uma ação que volta o campo ativo para verdadeiro.
- **Impacto para o usuário:** evita cadastros duplicados.
- **Necessidade:** média. Recomendo implementar.

### 7.2 Registro da própria entrega pelo R.O.

- **Problema:** o R.O. às vezes é quem tem acesso ao estoque quando precisa do próprio EPI.
- **Atual:** pode registrar a entrega se for colaborador do contrato que administra. A confirmação é sempre do destinatário.
- **Recomendação:** manter permitido, sem confirmação automática. Marcar a entrega como **Autorregistrada** no Histórico e na ficha, para dar visibilidade ao gestor.
- **Impacto técnico:** baixo, um rótulo calculado por autor igual ao destinatário.
- **Impacto para o usuário:** nenhum passo novo.
- **Necessidade:** baixa. Pode ficar para a UI/UX 2.0.

### 7.3 Pedidos pendentes após mudança de contrato

- **Problema:** o pedido fica no contrato antigo e bloqueia o encerramento.
- **Atual:** o pedido aguardando entrega pode ser encaminhado a outro contrato do colaborador. O cancelamento é do próprio colaborador ou do administrador. O gestor não cancela.
- **Recomendação:** ao mudar o contrato principal do colaborador, mostrar os pedidos abertos do contrato anterior com as opções **Encaminhar ao novo contrato** e **Cancelar**, com o evento já existente. Permitir que o gestor também cancele pedidos da sua unidade, com motivo selecionável.
- **Impacto técnico:** médio, sobre ações já existentes.
- **Impacto para o usuário:** resolve o caso no momento da mudança.
- **Necessidade:** alta para o encerramento de contratos.

### 7.4 Transferências de estoque

- **Atual:** autorização e execução na mesma ação, com débito e crédito na mesma transação.
- **Avaliação:** não encontrei inconsistência que justifique materiais em trânsito. Transferências pendentes aparecem no encerramento do contrato.
- **Recomendação:** manter como está.

### 7.5 Devoluções independentes

- **Problema:** desligamento, mudança de função ou excedente exigem devolver sem nova entrega.
- **Atual:** a devolução só existe dentro da troca. Fora dela há apenas **Retirar de uso**, feita pelo colaborador.
- **Recomendação:** ação **Registrar devolução** na entrega, para administrador, gestor e R.O., com quantidade de até o restante, data e destino: **Descarte** ou **Retorno ao estoque**. O retorno ao estoque vale apenas para contrato ativo e item sem dano.
- **Impacto técnico:** médio. A tabela de devoluções hoje exige uma solicitação e precisaria aceitar devolução sem pedido.
- **Impacto para o usuário:** resolve desligamento e excedente sem criar troca fictícia.
- **Necessidade:** alta. É o próximo passo natural após a conferência.

### 7.6 Devoluções após encerramento

- **Recomendação:** permitir a devolução de 7.5 em contrato encerrado somente com destino **Descarte** ou **Retorno ao estoque de outro contrato ativo da unidade**. O contrato encerrado não é reaberto nem recebe saldo.
- **Impacto técnico:** baixo depois de 7.5.
- **Necessidade:** depende de 7.5.

### 7.7 Estoque mínimo por contrato

- **Atual:** mínimo por unidade e item, padrão de cinco.
- **Recomendação:** permitir sobrescrever opcionalmente por contrato. Sem configuração, vale o mínimo da unidade.
- **Impacto técnico:** médio, novo campo opcional e ajuste dos alertas.
- **Necessidade:** baixa enquanto cada unidade tiver poucos contratos.

### 7.8 Termo eletrônico

Preservado sem alteração. Aguarda o texto oficial aprovado.

### 7.9 Atendimento parcial

Mantido o atendimento integral, conforme decisão aprovada.

### 7.10 Tela Minha equipe

Foram incluídos somente o filtro e o contador **A conferir**, o atalho **Conferir EPIs**, o resultado da conferência na aba Em uso e a lista de itens sem registro. A reorganização visual continua no planejamento UI/UX 2.0.

[Voltar ao índice](README.md)
