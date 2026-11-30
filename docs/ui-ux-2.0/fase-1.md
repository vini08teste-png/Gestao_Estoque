# Fundação visual do sistema de Gestão de EPIs

O [protótipo](prototipo-fase-1.html) usa uma amostra fictícia de Estoque para mostrar como os componentes se comportam juntos. Abra o HTML diretamente no navegador. No topo, alterne entre **TSA** e **TSA Lynx**. Em **Componentes**, experimente os botões, os campos, as abas e os estados da interface. As alterações da amostra duram enquanto a página estiver aberta.

## Diagnóstico

| Área | O que existe | Ajuste proposto |
| --- | --- | --- |
| Tema e identidade | `Brand`, cores em `lib/organization.ts` e variáveis de tema em `app/globals.css`. | Manter logotipos e cores institucionais. Dar nomes e funções próprias às cores de superfície, texto, borda, foco e situação. |
| Tipografia e espaçamento | Segoe UI, estilos globais e tamanhos definidos em páginas diferentes. O título atual chega a aproximadamente 41 px. | Usar uma escala comum de 12 a 28 px e espaçamentos de 4, 8, 12, 16, 24 e 32 px. |
| Cabeçalhos | `Heading` em `equipment-pages.tsx` e outro na rota por empresa. Outras telas montam o título diretamente. | Consolidar o cabeçalho de página com título, contexto curto e ações. |
| Botões e campos | `.button`, `.field`, `ActionForm` e seletores específicos de cada tela. O botão destrutivo atual usa o mesmo vermelho do botão primário da TSA. | Padronizar altura e foco, adotar uma ação destrutiva com fundo claro e texto vermelho e aproximar os erros do respectivo campo quando a ação identificar o erro. |
| Tabelas e listas | Tabela genérica na rota, `TeamTable`, `ReportTable` e tabelas próprias na operação. As duas últimas atendem casos diferentes de leitura em celular e de impressão. | Compartilhar estilos de cabeçalho, célula, espaçamento, números e datas. Preservar a estrutura A4 da ficha e usar apresentação empilhada onde a leitura mobile exigir. |
| Situações, filtros e feedback | `.badge`, `.deadline-*`, `.feedback`, `.empty`, filtros de página e avisos especializados. As cores e textos variam por fluxo. | Definir variantes semânticas com rótulo textual, comportamento de filtros e mensagens coerentes. Adotar paginação quando o volume da listagem justificar. |
| Sobreposições | `RowActions` com popover nativo e diálogos distintos em troca, recebimento e encerramento. Edições intermediárias costumam abrir uma rota ou expandir a própria listagem. | Compartilhar a apresentação de diálogos. Padronizar retorno de foco. Introduzir painel lateral para detalhes e edições intermediárias conforme cada tela for revisada. |
| Navegação | `Workspace`, `WorkspaceNavLink`, `SidebarToggle` e `CompanySelect` já centralizam o shell, a empresa e a página ativa. | Reaproveitar o shell. A reorganização efetiva do menu e o contexto por perfil pertencem às fases de layout e experiência por perfil. |

## Design System proposto

Manter uma camada de tokens em CSS (cores, tipografia, espaçamento, raios e foco), uma camada de componentes genéricos em `components/ui/` e os componentes de operação existentes que consomem esses estilos e componentes. A marca usa o `data-company` já presente no layout. Os componentes com interação usam React no cliente onde necessário. As consultas e as permissões continuam no servidor.

| Padrão | Especificação |
| --- | --- |
| Tipografia | Segoe UI com fallback do sistema. Título de página 28 px no desktop e 24 px no celular. Seção 18 px, texto 14 px, auxiliar 12–13 px e indicadores 24–28 px. |
| Superfícies | Fundo `#F4F6FA`, painéis `#FFFFFF`, texto `#20283A`, texto secundário `#55627A`, separador `#DCE2EB` e borda de controle `#8996AA`. |
| Controles | Raio de 8 px e alvo de 44 px no celular. Painéis com raio de 12 px, separadores leves e sombra discreta. |
| Foco | Contorno `#2857A7` de 2 px com afastamento de 3 px em superfícies claras. Contorno claro no menu escuro. |
| Tabela | Cabeçalho com escala auxiliar, número de CA sem quebra, quantidade alinhada à direita, ações por linha em três pontos. |
| Modal e painel lateral | Modal para confirmação e poucos campos. Painel lateral para detalhes e edição intermediária, com largura total no celular. Ambos usam `<dialog>` e devolvem o foco ao controle que os abriu. |
| Processamento | Ação padrão via `ActionForm`, botão desabilitado durante o envio e formatação comum para sucesso, erro, vazio e carregamento. |
| Ícones | Material Symbols já incluídos como fonte local, mantendo `Icon` e os rótulos acessíveis. |

### Tokens institucionais

| Uso | TSA | TSA Lynx |
| --- | --- | --- |
| `--brand` · botão principal e navegação ativa | `#A51E22` | `#303D82` |
| `--brand-hover` · interação principal | `#76161C` | `#20295F` |
| `--brand-tint` · fundo institucional suave | `#FAEBED` | `#ECEEFA` |
| Logotipos | Arquivos TSA já usados por `Brand` | Arquivos TSA Lynx já usados por `Brand` |

### Tokens semânticos compartilhados

| Situação | Texto | Fundo |
| --- | --- | --- |
| Sucesso ou disponibilidade | `#176044` | `#E6F4EC` |
| Atenção ou pendência | `#7D4B0C` | `#FFF1D8` |
| Erro, indisponibilidade ou ação destrutiva | `#8C2539` | `#FAE9ED` |
| Informação | `#254A87` | `#E9F0FC` |
| Inativo ou encerrado | `#46536A` | `#EDF0F5` |

No tema TSA, **Registrar entrada** usa o vermelho institucional preenchido com texto branco. **Excluir saldo** usa fundo claro com texto e borda em vermelho semântico e abre uma confirmação. Os indicadores de atenção combinam cores com rótulos como **Estoque baixo** e **Sem estoque**.

## Componentes e dependências

| Reutilizar | Refatorar na implementação da Fase 1, após aprovação |
| --- | --- |
| `Brand`, `Icon`, `WorkspaceNavLink` e `CompanySelect`. | Tokens de `globals.css`, hierarquia tipográfica e estados interativos dos controles. |
| `ActionForm` e as ações de servidor dos formulários. | Apresentação de botões, campos, mensagens e validação. Preservar envio, valores preenchidos e ações como **Salvar e continuar**. |
| `RowActions`, `TeamMemberTabs`, `<details>` e os diálogos atuais. | Compartilhar a moldura e o foco de modais e painéis. Manter o conteúdo próprio de cada fluxo e os atalhos de teclado existentes. |
| `TeamTable`, `ReportTable`, filtros de consulta e regras de impressão. | Compartilhar estilos de tabela, badges, indicadores, estados vazios, paginação e carregamento. Manter o comportamento específico de mobile e impressão. |

O projeto já tem Next.js 16.4.6, React 19, TypeScript 5.9, Tailwind CSS 4 com PostCSS, Material Symbols local, Playwright e axe. Não é necessário instalar uma biblioteca de componentes, outra fonte de ícones ou dependências para a proposta. Prisma e PostgreSQL seguem a arquitetura atual, assim como as Server Actions e o modelo de permissões.

## Prévia e validação

- [Protótipo HTML](prototipo-fase-1.html), [CSS](prototipo-fase-1.css) e [JavaScript](prototipo-fase-1.js).
- Prévia em [desktop TSA Lynx](prints/desktop-tsa-lynx.png) e [celular TSA](prints/mobile-tsa.png). As capturas existentes da aplicação servem de [referência atual](../../prints-sistema/indice.md).
- Verificação em Chrome nas larguras 360, 390, 768, 1024 e 1440 px. Busca, filtros, paginação, trocas de tema, validação de quantidade, retorno do foco, navegação por teclado e painel lateral foram exercitados. Não houve rolagem horizontal indevida nessas larguras.
- A análise automatizada com axe não apontou violações no Estoque desktop e mobile, no modal de ajuste e no painel lateral. A revisão manual completa para WCAG 2.2 AA fica para a aplicação dos componentes.

A proposta foi aprovada. O [relatório de implementação](implementacao-fase-1.md) registra as mudanças na aplicação e a validação. As mudanças de navegação, telas operacionais e experiência por perfil pertencem às fases seguintes do projeto.
