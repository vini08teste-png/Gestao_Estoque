# Acessos, colaboradores e equipes

## Escopo dos perfis

| Perfil | O que pode fazer |
| --- | --- |
| **Administrador** | Administrar a empresa, as unidades, os cadastros, os acessos, as regras e os prazos de alerta. Também pode operar o estoque e as entregas da empresa. |
| **Gestor** | Consultar as equipes, cadastrar pessoas, atribuir responsabilidade operacional e operar o estoque, as solicitações e as entregas nas unidades autorizadas. |
| **Responsável Operacional (R.O.)** | Acompanhar e cadastrar integrantes de equipes nos contratos atribuídos. Pode operar o estoque e atender pedidos e entregas dessas equipes. A decisão de aprovação aparece quando esse fluxo está ativado. |
| **Operador de estoque** | Consultar colaboradores no escopo, cadastrar itens e lotes, operar o estoque e atender solicitações e entregas nas unidades autorizadas. |
| **Colaborador** | Consultar o próprio cadastro, solicitar itens, acompanhar os pedidos, confirmar recebimentos, pedir trocas e retirar itens de uso. |

Pessoas com os perfis Gestor, R.O. e Operador de estoque também usam **Meus EPIs** e **Meus pedidos** quando têm um cadastro de colaborador ativo vinculado à conta. O vínculo pessoal define as unidades e contratos disponíveis para os próprios pedidos.

O seletor de empresa aparece para quem está na empresa atual como administrador e tem acesso a mais de uma empresa. A permissão é conferida no servidor em cada empresa. Uma conta pode ter perfis diferentes na TSA e na TSA Lynx.

## Cadastro da pessoa

1. Na empresa onde a pessoa atua, abra **Organização → Colaboradores → Novo colaborador**. Para gestor, a tela se chama **Equipe**. Para R.O., **Minha equipe**.
2. Informe nome, matrícula, unidade e função. Em **Contrato**, escolha um contrato de estoque da unidade, quando houver. A matrícula é única dentro da empresa e é armazenada em maiúsculas.
3. Em **Empresa**, informe o empregador quando houver terceirização, por exemplo, **LUK**. Se deixar em branco, o sistema mostra **TSA** ou **TSA Lynx** conforme a empresa do cadastro. A busca aceita o nome da empresa.
4. Salve o cadastro. Ao cadastrar um integrante, o R.O. seleciona um dos contratos que administra e sua respectiva unidade.

O administrador edita registros existentes. Para corrigir a unidade de um cadastro já relacionado a outros registros, confira os vínculos antes de salvar. Alguns vínculos podem impedir a movimentação direta.

## Liberar o login

1. Como administrador, encontre a pessoa em **Colaboradores** e clique em **Configurar acesso**.
2. Confira o **Colaborador vinculado**, defina o **Perfil de trabalho** e informe o e-mail usado no login.
3. Para uma conta nova, defina uma senha temporária de 6 a 128 caracteres. Para vincular uma conta existente a outra empresa, use o mesmo e-mail e deixe o campo da senha vazio.
4. Em perfis **Gestor** e **Operador de estoque**, escolha as unidades autorizadas ou marque **Todas as unidades**. Para **R.O.** e **Colaborador**, o vínculo pessoal é obrigatório. O acesso operacional do R.O. segue os contratos atribuídos.
5. Na primeira entrada com senha temporária, a pessoa cria a própria senha e segue conectada para a área de trabalho.

Para cadastrar alguém da **LUK** como R.O., informe LUK no cadastro, vincule a pessoa ao contrato da equipe e atribua a responsabilidade operacional. Por exemplo, alguém da LUK pode acompanhar colaboradores da TSA Lynx no contrato onde todos atuam.

### Atribuir responsabilidade operacional como gestor

1. Em **Equipe**, abra o menu de três pontos da pessoa e clique em **Gerenciar responsabilidade operacional**. A opção vale para colaboradores ativos, inclusive terceirizados, nas unidades autorizadas ao gestor.
2. Marque os contratos sob a responsabilidade da pessoa e salve. Se a conta já estiver ativa como **Colaborador**, ela usará o mesmo e-mail e a mesma senha.
3. Para criar um login, informe um e-mail ainda sem conta e uma senha temporária de 6 a 128 caracteres. Contas com outro perfil ou vínculos preexistentes pelo e-mail passam pela revisão de um administrador.

Duas pessoas do mesmo contrato, como alguém de Segurança do Trabalho e alguém de Planejamento, podem acompanhar a mesma equipe se ambas tiverem responsabilidade operacional atribuída. Cadastros antigos sem contrato precisam ser vinculados antes da atribuição.

## Troca e redefinição de senha

- Quem está conectado usa **Trocar senha** no menu da conta e informa a senha atual. Ao salvar, a sessão desse navegador é renovada e as demais sessões da conta são encerradas.
- Se esquecer a senha, a pessoa pede a um administrador para abrir **Acessos e perfis → Editar acesso → Redefinir senha**.
- O administrador precisa ter permissão em todas as empresas vinculadas à conta. A redefinição revoga as sessões e exige troca da senha temporária ao entrar.
- A conta inicial criada pelo comando `db:seed` usa a senha definida na instalação. O administrador pode alterá-la pelo próprio menu.

[Voltar ao índice](README.md)
