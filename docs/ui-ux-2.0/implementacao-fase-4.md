# Implementação da Fase 4 — Experiência por perfil

| Perfil | O que aparece primeiro na Visão geral |
| --- | --- |
| Administrador | Estoque crítico, recebimentos a confirmar, solicitações, colaboradores, unidades e contratos ativos. |
| Gestor | Estoque crítico, pendências, equipes e contratos das unidades autorizadas. |
| Responsável Operacional (R.O.) | Estoque dos contratos atribuídos, equipe, pedidos prontos e recebimentos pendentes. Há atalho para filtrar itens faltantes na equipe. |
| Operador de estoque | Estoque crítico, pedidos prontos, pedidos sem saldo suficiente, itens a identificar e entregas recentes. |
| Colaborador | Ações de solicitar e consultar EPIs, recebimentos a confirmar, pedidos em aberto, quantidades em uso e itens esperados em falta quando há regras aplicáveis. |

Os cartões de pedidos prontos e pedidos sem saldo usam a mesma avaliação da fila operacional e abrem as respectivas listas filtradas. A área pessoal soma as quantidades acompanhadas, desconta devoluções e substituições sem devolução e mantém os recebimentos pendentes em separado. A conferência de itens esperados reaproveita a seleção de regras por função da tela Equipe. A seção indica quando faltam itens, quando a configuração está ausente ou quando nenhuma regra cadastrada se aplica à função.

No celular, **Início**, **Meus EPIs**, **Pedidos** e **Perfil** ficam na barra inferior. Perfil dá acesso ao cadastro, à troca de senha e à saída. Os perfis operacionais usam o menu lateral da fase anterior. Em Meus EPIs, os atalhos levam às áreas de uso, confirmação, itens esperados e histórico. O histórico usa registros empilhados no celular.

## Arquivos e componentes

- Visão geral e Meus EPIs reaproveitam cartões, listas, diálogos, verificações de estoque e escopos existentes. [Visão geral](../../components/reporting-pages.tsx) · [Páginas de equipamentos](../../components/equipment-pages.tsx) · [Disponibilidade](../../lib/stock-availability.ts)
- A navegação inferior usa links e o diálogo de perfil reaproveita o painel do menu móvel. [Workspace](../../components/workspace.tsx) · [Navegação](../../components/workspace-navigation.tsx) · [Estilos](../../app/globals.css)
- O resumo pessoal e a Equipe compartilham a seleção de itens esperados por função. [Resumo pessoal](../../lib/personal-equipment-summary.ts) · [Equipe](../../components/team-overview.tsx) · [Regras comuns](../../lib/equipment.ts)
- Os cenários exercitam os cinco perfis, os dois temas, a navegação inferior, o foco do perfil e os itens esperados. [Playwright](../../tests/ui-foundation.spec.ts)

As permissões, as ações de servidor e o banco seguem a implementação operacional aprovada. As capturas comparativas seguem fora da entrega conforme solicitado.

## Validação

- O build, o `git diff --check` e os 34 testes Playwright passaram no Chrome com PostgreSQL isolado.
- Os testes verificaram os cinco perfis nos dois temas e o layout da Visão geral em 360, 390, 768, 1024 e 1440 px. Também verificaram navegação inferior, foco do painel de perfil, itens esperados e regressões de pedidos, entregas e estoque.
- O axe não apontou violações nos cenários automatizados. O build e a suíte terminaram sem erros.

A Fase 5 — Refinamento aguarda aprovação.

## Ajuste visual para celular

A referência enviada depois da Fase 4 orienta o cabeçalho dos dois temas e a Visão geral do colaborador. A sequência no celular é saudação, aviso quando há entrega a confirmar, indicadores, botão **Solicitar EPI** e até três equipamentos em uso. Cada equipamento abre o registro correspondente em Meus EPIs. As quantidades exibidas somam somente entregas acompanhadas em uso.
