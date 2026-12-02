# Documentação do Sistema de Gestão de EPIs

O sistema controla o estoque, as solicitações e as entregas de EPIs e uniformes da **TSA** e da **TSA Lynx**. Cada empresa tem seu próprio tema, cadastros e operação. Esta documentação acompanha o código do projeto. O [GUIA_CODEX.md](../GUIA_CODEX.md) registra os objetivos e o plano original.

| Documento | Conteúdo |
| --- | --- |
| [Visão geral e navegação](visao-geral.md) | Telas, termos usados no sistema e exemplo do cadastro à entrega. |
| [Acessos, colaboradores e equipes](acessos-e-cadastros.md) | Permissões por perfil, primeiro login e atribuição de responsabilidade operacional. |
| [Itens, estoque e entregas](estoque-e-entregas.md) | Cadastro de itens, lotes, entradas, disponibilidade, baixa e recebimento. |
| [Solicitações e trocas](solicitacoes-e-trocas.md) | Pedidos normais, itens fora do catálogo, fotos, cancelamento e aprovação futura. |
| [Alertas e relatórios](alertas-e-relatorios.md) | Regras dos indicadores, vencimentos, filtros, exportação e diferença entre listas. |
| [Arquitetura, dados e segurança](arquitetura-e-dados.md) | Organização do código, rotas, tabelas, integridade e autorização. |
| [Ambientes, testes e publicação](ambientes-e-publicacao.md) | Como rodar localmente, validar mudanças e publicar no Vercel com Neon. |
| [Refatoração das regras operacionais](refatoracao-operacional.md) | R.O., saldo em uso, ajustes, transferências, encerramento e validação das migrações. |
| [Revisão complementar](revisao-complementar.md) | Conferência inicial, recebimentos de desligados, remoção do R.O., encerramento de contratos e decisões pendentes. |
| [Etapa final da refatoração operacional](etapa-final-refatoracao-operacional.md) | Reativação de contratos, cancelamento automático, devoluções, mínimo por contrato, refinamentos de lógica e publicação. |
| [Termo de recebimento e aceite eletrônico](termo-de-recebimento.md) | Publicação do termo, aceite com selo e código curto, confirmação em lote e ficha com QR code. |
| [Fundação visual · Fase 1](ui-ux-2.0/implementacao-fase-1.md) | Temas, componentes compartilhados, hierarquia de ações e validação de interface. |
| [Layout global e navegação · Fase 2](ui-ux-2.0/implementacao-fase-2.md) | Grupos por perfil, menu mobile, pendências e contexto no cabeçalho. |
| [Operação · Fase 3](ui-ux-2.0/implementacao-fase-3.md) | Estoque, solicitações, entregas, colaboradores, equipes e contratos. |
| [Experiência por perfil · Fase 4](ui-ux-2.0/implementacao-fase-4.md) | Visão geral por perfil, navegação do colaborador e acompanhamento de EPIs. |

As instruções de uso são baseadas na versão deste workspace. Recursos já disponíveis na prévia, como o campo de terceirizada, chegam ao ambiente publicado na próxima versão que incluir o código e sua migração.
