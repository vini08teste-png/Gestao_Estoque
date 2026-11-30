# Implementação da Fase 2 — Layout global e navegação

O menu agrupa os atalhos em Principal, Minha área, Operação, Organização, Controle e Configurações, conforme o perfil. Configurações pode ser expandido e inicia aberto quando contém a página ativa. No desktop, o menu recolhido conserva os ícones, os contadores e os rótulos ao passar o mouse ou navegar por teclado. No celular, o painel lateral concentra a navegação, o perfil e as opções de conta.

O cabeçalho indica a empresa e as unidades ou os contratos do escopo. Nas telas com filtro de unidade ou operação em um contrato específico, o cabeçalho usa a escolha autorizada. A troca de empresa continua disponível para administradores com acesso a mais de uma empresa. O botão de Alertas abre a página já existente. Os números no menu contam solicitações em aberto e, na área pessoal, entregas a confirmar.

**Contratos**, em Organização, leva à seção de contratos na tela de Estoque. A administração contratual separada pertence à Fase 3. **Meus EPIs**, **Meus pedidos** e **Histórico de entregas** usam a nomenclatura aprovada no menu e nos títulos das respectivas telas.

## Arquivos e componentes

| Arquivos | Alterações |
| --- | --- |
| [Workspace](../../components/workspace.tsx), [navegação](../../components/workspace-navigation.tsx), [links](../../components/workspace-nav-link.tsx) e [estilos](../../app/globals.css) | Grupos por perfil, seleção ativa, contadores, cabeçalho compacto e menu mobile em diálogo nativo. |
| [Contexto do cabeçalho](../../lib/workspace-context.ts) e [rota da empresa](<../../app/[companyId]/[[...path]]/page.tsx>) | Leitura de escopo, contrato, unidade e pendências com os filtros de autorização já usados no sistema. |
| [Nomes compartilhados](../../lib/organization.ts), [páginas de equipamentos](../../components/equipment-pages.tsx), [campos de acesso](../../components/access-scope-fields.tsx) e [painéis e relatórios](../../components/reporting-pages.tsx) | Nomes do menu e títulos, âncora de Contratos e cabeçalhos compartilhados em Alertas e Relatórios. |
| [Suíte de interface](../../tests/ui-foundation.spec.ts) e [regressões](../../tests/quality.spec.ts) | Cobertura de navegação por perfil, menu recolhido, painel móvel, contexto e troca de empresa. |

Foram reutilizados `Brand`, `Icon`, `SidebarToggle`, `CompanySelect`, `WorkspaceNavLink` e `PageHeading`. O painel móvel usa o foco do diálogo nativo e devolve o foco ao botão de origem ao fechar por Escape. A fase mantém a estrutura de permissões, o schema, as regras de estoque e os fluxos de entrega. As capturas comparativas seguem fora da entrega a pedido do usuário.

O [guia de navegação](../visao-geral.md), o [guia de acessos](../acessos-e-cadastros.md) e as orientações de [estoque](../estoque-e-entregas.md), [pedidos](../solicitacoes-e-trocas.md) e [alertas](../alertas-e-relatorios.md) acompanham os nomes da interface.

## Validação

- `npm run build` e `git diff --check` passaram.
- A suíte Playwright em Chrome e PostgreSQL isolado executou 34 cenários. Foram 33 aprovados na rodada completa. O cenário de segregação e permissões passou na repetição após ajustar o seletor do perfil visível no cabeçalho e o prazo de espera pela navegação após o login.
- Os cinco perfis foram validados nos temas TSA e TSA Lynx e nas larguras de 360, 390, 768, 1024 e 1440 px. Os testes exercitaram troca de empresa, página ativa, atalho de contratos, pendências, foco do painel móvel, menu recolhido e impressão da ficha A4.
- O axe não encontrou violações nos cenários verificados, incluindo os menus móveis dos cinco perfis nos dois temas.

A Fase 3 — Operação aguarda aprovação.
