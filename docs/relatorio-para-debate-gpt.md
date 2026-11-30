# Sistema de Gestão de EPIs do Grupo TSA

Relatório para revisão de produto, regras de negócio e arquitetura. Baseado no código da versão `08e475c`, publicado em 30/11/2026. Os exemplos são fictícios. O [guia do projeto](../GUIA_CODEX.md) registra as diretrizes originais. Quando houver diferença entre a documentação antiga e o comportamento descrito aqui, confira o código indicado no fim de cada seção.

## Como usar este relatório com o GPT

> Atue como meu parceiro de revisão deste sistema. Quero debater a lógica, as rotas, as permissões e a experiência de uso. Use o relatório como descrição da versão atual. Diferencie o que está implementado, as decisões em aberto e as suas sugestões. Para cada melhoria relevante, dê um exemplo de uso, indique quais telas e perfis seriam afetados e explique o impacto sobre registros antigos. Priorize problemas que podem gerar baixa duplicada, perda de histórico, exposição de dados ou etapas desnecessárias. Traga até três perguntas prioritárias por vez e espere minha decisão antes de transformar a discussão em plano de implementação.

## 1. O que o sistema controla

O portal atende duas empresas, TSA e TSA Lynx, com identidade visual, unidades, cadastros e operação segregados. Ele controla EPIs e uniformes, saldo em estoque, pedidos, entregas, confirmações, trocas, alertas e relatórios. A matrícula identifica o colaborador dentro de uma empresa. O e-mail identifica a conta usada no login e pode ter permissões em mais de uma empresa. O empregador de um terceirizado é um campo do cadastro da pessoa.

Uma **unidade** representa um local operacional. Um **contrato de estoque** pertence a uma unidade e é representado internamente por `Warehouse`. Uma unidade pode ter vários contratos. O cadastro do colaborador guarda uma unidade de referência e um contrato principal opcional. Os vínculos adicionais podem abranger outras unidades da mesma empresa.

## 2. Contas, equipe e permissões

| Perfil | Operação e escopo |
| --- | --- |
| Administrador | Administra a empresa, unidades, acessos, colaboradores, itens, contratos, histórico e configurações. Pode operar estoque e atender pedidos. |
| Gestor | Acompanha equipes das unidades autorizadas, cadastra colaboradores, concede acesso de Gerência nos casos permitidos e opera estoque, pedidos e entregas no seu escopo. |
| Gerência | Acompanha a equipe e opera o estoque dos contratos que gerencia. Pode cadastrar integrantes em contratos de sua Gerência. Pode aprovar ou rejeitar pedidos no escopo quando a aprovação está ativa. |
| Operador de estoque | Opera catálogo, entradas, estoque e atendimento nas unidades autorizadas. |
| Colaborador | Acessa o próprio cadastro, pedidos, itens, recebimentos e trocas. |

A área pessoal também aparece para perfis operacionais com cadastro de colaborador ativo. Em **Colaboradores → Editar cadastro → Contratos vinculados**, o administrador seleciona os contratos e indica em quais a pessoa exerce Gerência. A permissão depende tanto do perfil de acesso quanto dos vínculos. Cadastros antigos podem usar o contrato principal como referência de Gerência. Ao conceder o perfil a alguém sem atribuição explícita, os fluxos atuais podem usar esse contrato principal.

**Exemplo.** A mesma técnica pode atuar como Gerência no contrato A da unidade Norte e como colaboradora no contrato B da unidade Sul. Ela vê os próprios itens dos dois contratos e opera a equipe apenas no contrato A. O responsável pelo contrato B pode atender pedidos dela direcionados ao B.

- Uma conta nova recebe senha temporária de 6 a 128 caracteres e troca a senha no primeiro acesso. A troca preserva a sessão do navegador atual e encerra as demais. A recuperação é administrativa.
- A sessão comum dura 12 horas. Uma conta exclusivamente de colaborador, com vínculo ativo, pode manter sessão por 7 dias.
- Apagar um acesso remove o vínculo da conta com a empresa selecionada. Os acessos em outras empresas e o cadastro do colaborador são preservados. A própria conta administradora não pode apagar seu acesso.
- Apagar um colaborador sem entregas, solicitações, equipe ou acesso vinculado exclui o cadastro. Havendo esses vínculos, a ação oferecida é desativar o cadastro e, quando ativo, o acesso da pessoa naquela empresa.

Código de referência em [autenticação](../lib/auth.ts), [escopos de equipe e contrato](../lib/directory.ts) e [ações de cadastro e acesso](../app/organization-actions.ts).

## 3. Estoque, catálogo e pedidos

1. Em **Cadastro de itens**, a operação distingue EPI de uniforme. Os nomes são salvos em caixa alta. Para EPI, o cadastro solicita CA e validade do CA. A consulta usa uma base CAEPI importada para preencher os campos, com escolha de variante quando houver mais de uma correspondência.
2. Em **Estoque**, configure a unidade e o número do contrato, depois registre entradas com item, quantidade e, quando existir, validade física do produto. Lotes internos separam posições de estoque. Produto vencido ou bloqueado fica indisponível para entrega. A validade do CA é acompanhada separadamente.
3. Em **Meus pedidos**, a pessoa escolhe item, quantidade, motivo e um contrato ativo do seu cadastro. Com um único contrato elegível, a tela já o seleciona. Sem contrato ativo, a solicitação pelo portal fica indisponível. O pedido trata de um único item, com atendimento integral.
4. **Não encontrei o item** abre um pedido com descrição livre. A operação vincula o pedido a um item do catálogo para que ele siga para atendimento.
5. No fluxo padrão, a aprovação está desligada por empresa. O pedido identificado entra em **Aguardando entrega**. Se a aprovação for ativada, regras por unidade e por item influenciam o encaminhamento. A regra específica do item prevalece, e na ausência de regra o fluxo ativo exige aprovação.
6. A fila distingue **Pronto para entregar**, **Falta estoque** e **Item a identificar**. Um pedido associado a contrato usa o saldo daquele contrato. Pedidos antigos sem vínculo podem aparecer com **Contrato não informado** e seguir tratamento legado por unidade e escopo. Um operador com acesso aos contratos relevantes pode encaminhar pedido elegível a outro contrato ativo do mesmo colaborador.

Os estados internos são `WAITING_CATALOG`, `PENDING_APPROVAL`, `WAITING_DELIVERY`, `COMPLETED`, `REJECTED` e `CANCELLED`. A confirmação do recebimento fica na entrega. Concluir o pedido significa que a entrega foi registrada.

### Atendimento simultâneo

O sistema reserva o pedido que ainda aguarda entrega dentro da transação que grava a entrega, baixa o saldo, registra a movimentação e conclui o atendimento. O estoque não pode ficar negativo. Uma restrição também impede duas entregas vinculadas ao mesmo pedido. Se outra pessoa abriu a mesma tela e tentar confirmar depois, o sistema avisa **Este pedido já foi atendido** e oferece o link **Ver entrega registrada**.

Código de referência em [ações de pedidos e estoque](../app/equipment-actions.ts), [escopo de acesso](../lib/equipment-access.ts) e [disponibilidade de estoque](../lib/stock-availability.ts).

## 4. Entregas, confirmação e devolução

| Fluxo | O que fica registrado |
| --- | --- |
| Entrega direta | Colaborador, item, quantidade, contrato de estoque, data informada, responsável e comprovante opcional. Movimenta o saldo. |
| Atendimento de pedido | Mesmos dados da entrega direta, com vínculo ao pedido e baixa no contrato de atendimento. |
| Entrega anterior | Transcrição da ficha física com colaborador, item, quantidade, data original e número de contrato quando conhecido. Pode ter comprovante. Preserva o saldo. |
| Confirmação digital | O destinatário confirma estando logado. O sistema grava quem confirmou e quando. Em produção o fluxo é a confirmação simples. |
| Aceite com termo | A versão com termo, conteúdo versionado, hash e código de verificação existe como demonstração local. O texto oficial completo e sua habilitação em produção seguem em aberto. |

O Histórico distingue **Data da entrega** de **Registrado em**, que indica quando o lançamento foi salvo. O administrador corrige ou apaga registros sob condições. A exclusão é lógica, exige justificativa e preserva auditoria. Quando aplicável, estorna a baixa e reabre o pedido. Devoluções registradas e aceites com assinatura limitam as alterações.

Entregas anteriores recebem a indicação **Aceito automaticamente**. Essa marca decorre do registro histórico e deve ser tratada separadamente de uma confirmação feita pelo destinatário. O comprovante de entrega aceita PDF, PNG ou JPG até 3 MB e pode ser capturado por câmera.

Em **Meus itens**, a visão **Em uso** usa o lançamento elegível mais recente por item e contrato. O mesmo item vindo de contratos diferentes pode aparecer em mais de um cartão. Uma entrega pendente fica em **Aguardando confirmação**. O Histórico pessoal inclui os lançamentos anteriores, e **Mais opções → Retirar de uso** registra vencimento, dano/desgaste ou outro motivo com justificativa.

**Solicitar troca** abre uma janela com item, contrato, quantidade, justificativa e foto. O pedido exige texto, foto ou ambos. A foto aceita JPG, PNG ou WebP até 3 MB e pode ser visualizada por quem tem acesso ao pedido. O fluxo permite um pedido de troca aberto por entrega de origem.

Na troca, o operador informa **Data da devolução** ao atender o pedido. A devolução segue a quantidade atendida, referencia a entrega original e reduz a quantidade que continua em uso. O item devolvido para descarte fica fora do saldo disponível. Uma troca pode devolver parte das unidades. **Registrar devolução diretamente pelo Histórico, sem pedido de troca**, e a interface para registrar devoluções em diferentes datas foram discutidos e permanecem como evolução.

Código de referência em [ações de entrega](../app/equipment-actions.ts), [cartões de Meus itens](../components/equipment-pages.tsx), [janela de troca](../components/replacement-dialog.tsx) e [termo de recebimento](../lib/receipt-signature.ts).

## 5. Acompanhamento e importação

- **Equipe / Minha equipe.** Cartões recolhidos, resumo, busca e filtros por unidade, contrato, situação e pendências. Cada pessoa tem abas **Em uso**, **A confirmar**, **Pedidos em aberto** e **Itens esperados**.
- **Itens esperados.** Regras por função, unidade ou combinação. Para várias regras aplicáveis ao mesmo item, vale a maior quantidade. A tela distingue unidade sem configuração de função sem itens aplicáveis. A ausência de pedidos em aberto, por si só, não indica regularidade.
- **Alertas.** Estoque baixo ou zerado tem prioridade visual. O limite padrão é cinco unidades, configurável por item e unidade. Há categorias de falta para pedidos, validade do CA e validade do produto. As janelas de vencimento começam em 7, 15 e 30 dias. Os alertas são exibidos no aplicativo.
- **Relatórios.** Entregas, pendências, vencimentos e ficha individual de EPI. Há filtros por período e unidade nas telas pertinentes. Os relatórios gerais exportam CSV. A ficha individual exige um colaborador e usa a impressão do navegador para gerar PDF, com campos de rubrica e dados ausentes em branco.
- **Manutenção.** Uma rota reservada, fora do menu, permite consultar registros e importar fichas em lote com prévia. Requer administrador de empresa e conta dedicada habilitada. O lote reaproveita colaboradores localizados pela matrícula, cadastra os ausentes quando os dados exigidos estão completos e evita duplicidades exatas. A importação usa itens do catálogo, não movimenta saldo e registra autoria.
- **Código de barras.** Há um laboratório público separado que interpreta códigos e permite comparar fontes. É um experimento de consulta, sem gravação no catálogo ou no estoque da empresa.

## 6. Mapa de rotas

Use `{empresa}` como `tsa` ou `lynx`. A tabela descreve a navegação e os parâmetros mais usados. Os perfis autorizados são conferidos no servidor.

| Rota | Uso |
| --- | --- |
| `/`, `/login`, `/conta/senha` | Entrada, login e troca de senha. A raiz direciona para o primeiro vínculo disponível. |
| `/{empresa}` | Visão geral. |
| `/{empresa}/colaboradores` | Colaboradores, Equipe, Minha equipe ou Meu cadastro conforme o perfil. Exemplos de parâmetros são `q`, `status`, `unidade`, `contrato`, `pendencia`, `edit`, `apagar` e `encarregado` para concessão de Gerência. |
| `/{empresa}/usuarios` | Acessos e perfis, com `perfil`, `edit`, `apagar` e vínculo opcional pelo parâmetro `colaborador`. |
| `/{empresa}/unidades`, `/{empresa}/empresa` | Cadastro de unidades e configuração da empresa. |
| `/{empresa}/epis`, `/{empresa}/estoque` | Catálogo e operação de estoque. `edit=novo` e `acao=entrada` são exemplos dos fluxos de cadastro e entrada. |
| `/{empresa}/entregas` | Histórico. `edit=novo` cria entrega com baixa, `edit=ficha` registra entrega anterior, `solicitacao=<id>` atende um pedido e `entrega=<id>` abre o registro correspondente. Também aceita filtros, `edit=<id>` e `apagar=<id>`. |
| `/{empresa}/meus-epis`, `/{empresa}/minhas-solicitacoes` | Itens, trocas, confirmações e pedidos da própria pessoa. `edit=novo` abre novo pedido na rota de solicitações pessoais. |
| `/{empresa}/solicitacoes` | Fila operacional, filtrada por `status` e `fila`. Para o perfil Colaborador, a tela usa o escopo pessoal. |
| `/{empresa}/alertas`, `/{empresa}/relatorios` | Alertas e relatórios. A ficha usa `tipo=ficha` e `colaborador=<id>`. |
| `/{empresa}/regras-aprovacao`, `/{empresa}/itens-esperados` | Configurações de aprovação e itens esperados. |
| `/{empresa}/manutencao` | Consulta e importação administrativa reservada. |
| `/exportar/{empresa}` | CSV privado dos relatórios gerais, com `tipo`, `unidade`, `inicio` e `fim`. |
| `/comprovantes/{empresa}/{entrega}`, `/fotos-de-troca/{empresa}/{pedido}`, `/aceites/{empresa}/{entrega}` | Download de comprovante, visualização de foto e consulta do aceite com termo quando registrado. |
| `/api/ca-catalogo?empresa=…&ca=…` | Consulta autorizada à base importada de CA. |
| `/teste-codigo-barras`, `/api/teste-codigo-barras` | Página e consultas do laboratório de leitura de códigos. |

## 7. Arquitetura e dados

Aplicação Next.js com App Router, React e TypeScript. Os componentes de servidor carregam dados e os componentes de cliente cuidam de interações como janelas, filtros, arquivos e prévias. As gravações usam Server Actions. Prisma e PostgreSQL sustentam o banco, com Neon na produção da Vercel. Migrações versionadas acompanham o deploy de produção. A autorização é reaplicada nas ações e nas consultas, inclusive nas rotas de arquivos. Em operações de gravação, a permissão ativa é conferida dentro da transação.

| Entidades principais | Papel |
| --- | --- |
| `Company`, `Unit`, `Warehouse` | Empresa, unidade e contrato de estoque. |
| `Employee`, `EmployeeContract` | Cadastro por matrícula e vínculos com contratos, incluindo a indicação de Gerência. O contrato principal continua no cadastro para compatibilidade. |
| `User`, `UserScope`, `ScopeUnit`, `Session` | Conta, papel por empresa, unidades autorizadas e sessão. |
| `Equipment`, `EquipmentLot`, `Stock`, `StockMovement`, `StockMinimum` | Catálogo, lote, saldo, movimentos e limite de estoque. |
| `EquipmentRequest`, `ApprovalRule`, `ExpectedItem` | Pedido, regras de aprovação e regras do que se espera por função/unidade. |
| `Delivery`, `DeliveryReceipt`, `DeliveryReturn`, `DeliveryRetirement` | Entrega, confirmação, devolução para descarte e retirada de uso. Uma entrega anterior pode guardar número textual e vínculo histórico com contrato sem depender de estoque. |
| `DeliveryProof`, `ReplacementPhoto`, `EquipmentEvent` | Comprovantes, fotos e auditoria. |

As senhas são derivadas com scrypt e salt. As sessões usam cookie protegido e hash do token no banco. Anexos ficam no PostgreSQL e as rotas privadas verificam escopo e integridade. Os detalhes de aplicação, relações e restrições estão em [schema.prisma](../prisma/schema.prisma).

### Verificações já realizadas

Os testes de navegador usam banco separado. Já foram exercitados contratos em unidades diferentes com gerências distintas, pedido direcionado ao estoque correto, ausência de contrato não vinculado na seleção, encaminhamento de pedido sem saldo, concorrência com uma única baixa, permissões sobre fotos e comprovantes, exclusões administrativas e troca por foto ou texto. A janela de troca foi verificada em tela estreita, com Escape devolvendo o foco ao botão e sem alterar a altura do cartão.

Referências em [teste de vários contratos](../tests/multiple-contracts.spec.ts), [teste de concorrência](../tests/request-concurrency.spec.ts) e [testes dos fluxos](../tests/quality.spec.ts).

## 8. Decisões para debater

| Prioridade | Pergunta | Exemplo para simular |
| --- | --- | --- |
| Alta | A pessoa que sai de um contrato perde apenas a possibilidade de pedir, ou a Gerência anterior também perde acesso aos pedidos pendentes? Quem resolve cada pendência? | Uma pessoa muda de unidade com pedido aberto e uma entrega ainda sem confirmação. |
| Alta | Quando duas entregas do mesmo item e contrato são complementares, a visão Em uso deve somar as duas ou exibir só a mais recente? Como distinguir reforço, reposição e troca? | A pessoa recebe duas camisas na admissão e mais uma no mês seguinte. |
| Alta | Quem pode registrar, corrigir ou cancelar devolução sem pedido de troca? Como mostrar data e quantidade em devoluções sucessivas? | Duas de três peças são devolvidas em dias diferentes, inclusive com registro feito em outra unidade. |
| Alta | O que precisa aparecer em ficha histórica, confirmação simples e termo eletrônico? Qual texto oficial e qual evidência de aceite precisam constar? | Compare uma ficha de papel, uma entrega sem resposta e uma confirmação feita pelo destinatário. |
| Média | O Gestor deve poder criar vínculos adicionais, conceder Gerência por contrato ou encaminhar pedidos entre unidades? Qual limite por perfil? | O contrato A está sem estoque, e o gestor tem acesso ao A, mas o B pertence a outra unidade. |
| Média | Quais condições encerram um contrato para novos pedidos e como ficam saldo, transferências e recebimentos pendentes? | O contrato acabou, mas tem estoque e um pedido de troca aberto. |
| Média | Qual alerta deve ser exibido quando existe saldo no total da unidade, mas o contrato com demanda está zerado? A reposição é controlada por item, contrato ou unidade? | A tem sete unidades e B tem zero. Os pedidos aguardam em B. |
| Média | A equipe deveria abrir por contrato ou por pessoa? Quais ações devem estar visíveis de imediato? | A Gerência alterna entre duas unidades pelo celular e precisa atender um pedido e conferir uma entrega. |

Uma revisão útil termina com uma regra verificável por situação. Para cada decisão, registre quem pode agir, que estado aparece antes e depois, qual saldo muda, o que fica no Histórico e como os registros antigos serão apresentados.
