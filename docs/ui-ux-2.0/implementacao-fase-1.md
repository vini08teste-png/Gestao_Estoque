# Implementação da Fase 1 — Fundação visual

A aplicação usa a mesma base visual para TSA e TSA Lynx. Cores institucionais identificam ações principais e navegação ativa. Cores semânticas acompanham rótulos como **Ativo**, **Aguardando confirmação**, **Estoque baixo** e **Sem estoque**. Em ambos os temas, os botões destrutivos usam fundo claro, borda e texto em vermelho semântico.

## Alterações

| Arquivos | O que mudou |
| --- | --- |
| [Tokens](../../app/ui-tokens.css) e [estilos globais](../../app/globals.css) | Cores aprovadas de marca e situação, foco visível, Segoe UI, espaçamento, densidade de tabelas e cartões, feedback e alvos de toque. O dashboard mantém seus indicadores e seções com cabeçalho compacto. |
| [Cabeçalho compartilhado](../../components/ui/page-heading.tsx), [rota da empresa](<../../app/[companyId]/[[...path]]/page.tsx>), [páginas de equipamentos](../../components/equipment-pages.tsx) e [operações de estoque](../../components/stock-operations.tsx) | A mesma composição de título, descrição e ações atende as telas que já usavam cabeçalhos equivalentes. **Registrar entrada**, **Registrar entrega** e **Atender pedido** ficam visíveis onde se aplicam. Ações secundárias aproveitam `RowActions`. |
| [Painel lateral](../../components/ui/detail-sheet.tsx), [modal de troca](../../components/replacement-dialog.tsx), [confirmação de recebimento](../../components/receipt-dialog.tsx) e [encerramento de contrato](../../components/contract-closure-dialog.tsx) | Moldura comum de diálogos nativos. A consulta das posições de estoque usa um painel lateral de 440 px no desktop e largura total no celular, com fechamento por Escape e retorno ao botão de origem. As ações de posição continuam disponíveis no painel. |
| [Formulário compartilhado](../../components/action-form.tsx) | O formulário indica processamento e coloca mensagens de erro acima das ações. **Salvar e continuar** segue disponível nos fluxos existentes. |
| [Cenários de interface](../../tests/ui-foundation.spec.ts), [dados de teste](../../tests/fixtures.ts) e [regressões](../../tests/quality.spec.ts) | Cobertura de temas, perfis, larguras, acessibilidade, ações, foco e formato de impressão. A regressão de entrega pelo cadastro usa a ação visível na linha. |

`Brand`, `Icon`, `Workspace`, `WorkspaceNavLink`, `CompanySelect`, `RowActions`, `TeamMemberTabs` e `ActionForm` continuam sendo a base. Os componentes de ficha, relatório, entrega, estoque e recebimento preservam seus requisitos próprios. A ficha usa a regra de impressão A4 em paisagem, com rubricas e confirmação conforme os registros existentes.

## Limites desta fase

O escopo foi apresentação e interação visual. Rotas, Server Actions, dados, permissões e regras de negócio continuam na arquitetura atual. A reorganização da navegação e o redesenho individual das telas aguardam as fases correspondentes. A validação usou PostgreSQL isolado com contas fictícias. As capturas comparativas foram retiradas da entrega conforme solicitado.

## Validação

- `npm run build` passou com compilação e verificação TypeScript. `git diff --check` passou.
- A suíte completa Playwright passou com **34 testes** no Chrome e banco isolado.
- Testes no Chrome exercitam Administrador, Gestor, Responsável Operacional, Operador de estoque e Colaborador em cada tema.
- Os dashboards são medidos em 360, 390, 768, 1024 e 1440 px. Estoque, Solicitações, Colaboradores, formulário de entrada, Meus EPIs, modal de troca, painel de posições e ficha individual são verificados em desktop e celular.
- O axe não encontrou violações nas páginas e sobreposições examinadas com regras de níveis A e AA, incluindo verificações automatizadas da WCAG 2.2. O resultado se aplica aos cenários exercitados.
- O teste confere o tamanho A4 do PDF gerado em memória e verifica que os controles da aplicação ficam fora da impressão.

Na primeira rodada, dois testes precisaram de ajuste após a implementação. Um ainda procurava **Informar número** fora do menu de ações e outro localizava mais de um painel de posições na base compartilhada. A rodada final passou com os dois cenários corrigidos.
