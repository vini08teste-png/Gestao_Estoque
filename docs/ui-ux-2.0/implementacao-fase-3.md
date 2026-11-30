# Implementação da Fase 3 — Operação

O **Estoque** prioriza o saldo por item. A busca aceita nome ou CA e pode ser combinada com unidade, contrato, tipo, situação e disponibilidade. O indicador de estoque baixo reaproveita os limites de alerta por unidade. Os indicadores de falta e indisponibilidade se referem aos saldos por item e contrato. Na linha do item, **Registrar entrada** abre o formulário com item e contrato preenchidos. As posições por lote e as ações de ajuste, movimentações e transferência continuam acessíveis conforme o perfil.

**Contratos** ganhou página própria com estado Ativo ou Encerrado, responsáveis operacionais e contagem de colaboradores ativos. A seção de contratos em Estoque continua acessível pelos links existentes. Cadastro, número e encerramento continuam usando as ações já autorizadas. A consulta de movimentações mostra até 50 registros recentes por posição, dentro do escopo do usuário.

Em **Solicitações**, o cartão destaca a situação e deixa visível a próxima ação. **Consultar estoque** pode abrir o contrato do pedido. Em **Colaboradores**, nome e matrícula dividem a mesma célula e a lista se adapta ao celular. **Minha equipe** mostra o contexto contratual no cartão recolhido e oferece atalhos para o histórico e a ficha individual. O **Histórico de entregas** também permite buscar pelo número do contrato.

## Arquivos e componentes

| Arquivo | Alteração |
| --- | --- |
| [Páginas operacionais](../../components/equipment-pages.tsx) | Indicadores, filtros e ações no estoque, lista de contratos, cartões de pedidos e busca de entregas. |
| [Operações de estoque](../../components/stock-operations.tsx) e [seletor de itens](../../components/equipment-picker.tsx) | Consulta de movimentações e preenchimento contextual de entradas e transferências. |
| [Rota por empresa](<../../app/[companyId]/[[...path]]/page.tsx>), [menu](../../components/workspace.tsx) e [Minha equipe](../../components/team-overview.tsx) | Rota de contratos, contexto de filtros, tabela responsiva e atalhos de acompanhamento. |
| [Estilos](../../app/globals.css), [verificações de interface](../../tests/ui-foundation.spec.ts) e [teste de múltiplos contratos](../../tests/multiple-contracts.spec.ts) | Ajustes pontuais de leitura e cobertura dos novos caminhos. |

`PageHeading`, `DetailSheet`, `RowActions`, `ActionForm`, `EquipmentPicker` e os filtros existentes foram reaproveitados. Permissões, schema e regras de atendimento, estoque e encerramento seguem a refatoração operacional aprovada.

## Validação

- `npm run build`, `git diff --check` e os 34 testes Playwright passaram em Chrome com PostgreSQL isolado.
- As verificações cobriram os cinco perfis nos temas TSA e TSA Lynx, os filtros e atalhos de entrada, movimentações, contratos, permissões, transferência, encerramento e atendimento simultâneo.
- O axe não apontou violações nos cenários automatizados. As capturas comparativas seguem fora da entrega conforme solicitado.

A Fase 4 — Experiência por perfil aguarda aprovação.
