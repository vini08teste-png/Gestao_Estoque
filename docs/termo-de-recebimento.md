# Termo de recebimento e aceite eletrônico

O colaborador confirma o recebimento dos EPIs em **Meus EPIs**. Quando a empresa tem um termo vigente, a confirmação vira um **aceite eletrônico**: ele lê o termo e os itens, marca a declaração e assina. Sem termo vigente, a confirmação é simples, como antes.

## Publicar o termo (administrador)

Em **Empresa → Termo de recebimento**:

1. Cole o texto oficial, com 50 a 20.000 caracteres, e clique em **Publicar termo**.
2. Para alterar o texto, publique uma **nova versão**. A versão anterior é encerrada, e os aceites antigos guardam o texto que foi lido.
3. **Desativar termo** faz as confirmações voltarem a ser simples. Os aceites já registrados não mudam.

Cada publicação e desativação fica na auditoria (`RECEIPT_TERM_PUBLISHED` e `RECEIPT_TERM_RETIRED`). Valide o texto com o jurídico ou o SESMT antes de publicar.

## O que o aceite registra

| Evidência | Descrição |
| --- | --- |
| Conteúdo | Termo e versão, colaborador, itens (descrição, CA, quantidade e data) e a declaração aceita. |
| Hash | SHA-256 do conteúdo. |
| Selo do servidor | HMAC-SHA256 com a chave `RECEIPT_SEAL_SECRET`. Quem só tem acesso ao banco não consegue recalcular o selo, então qualquer alteração direta é detectada. |
| Código curto | Formato `TSA-XXXX-XXXX` ou `LYX-XXXX-XXXX`, sem caracteres ambíguos. |
| Sessão | Data e hora do servidor, conta autenticada, IP e navegador. |

**Confirmar todos.** Com duas ou mais entregas pendentes, o colaborador assina tudo de uma vez, num único aceite com um só código.

## Onde consultar

- **Comprovante de aceite:** em `/aceites/{empresa}/{entrega}`, com link no Histórico e em Meus EPIs. Exige login. Mostra "Aceite válido · conteúdo original preservado" ou, se o conteúdo foi alterado, "Aceite inválido ou alterado".
- **Ficha individual de EPI:** a coluna "Rubrica do empregado" mostra o QR code, "Aceito eletronicamente", a data e hora e o código curto. O QR code abre o comprovante, que exige login. Não há página pública de verificação.

## Configuração

`RECEIPT_SEAL_SECRET` deve existir no ambiente **Production** do Vercel, com pelo menos 32 caracteres aleatórios. Sem ela, o aceite eletrônico é recusado com o aviso "A assinatura eletrônica está indisponível". Não troque a chave depois de haver aceites: os aceites antigos deixariam de ser validados.

Os aceites da antiga demonstração local continuam sendo exibidos pelo formato anterior.
