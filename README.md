# Central de Ferramentaria

Aplicativo Node.js 22 + Express 5 + SQLite (`node:sqlite`), com interface HTML/CSS/JS.

## Funções
- Login individual com perfis **Administrador**, **Operador/Atendente** e **Consulta/Solicitante**.
- Cadastro de ferramentas, fotos, entrada, saída, devolução, ajustes, relatórios CSV e dashboard.
- Solicitação de ferramenta por usuário autenticado. Status: pendente > aceita > entregue > devolvida, ou recusada/cancelada. Atendimento registra o responsável. A baixa ocorre apenas na entrega; devolução restaura o saldo.
- Checklist de localização com responsável, local esperado, local observado, resultado (conforme, local incorreto, não encontrada, danificada ou não verificada), observação, data e encerramento. Exibe separadamente empréstimos de solicitações.

## Publicação no Render
1. Descompacte e envie **o conteúdo da pasta** para a raiz de um repositório GitHub. Confirme `package.json`, `package-lock.json`, `src/server.js`, `public/index.html`, `public/app.js`, `public/style.css` e `render.yaml`.
2. Render > **New > Blueprint**, selecione o repositório. O Blueprint usa Node 22, `npm ci`, `npm start` e `/health`.
3. Defina a variável secreta `ADMIN_PASSWORD` (mínimo recomendado: 12 caracteres) quando o Render solicitar. `ADMIN_LOGIN` é `admin` por padrão. Não coloque a senha no GitHub.
4. Faça login e cadastre as ferramentas e usuários. O banco começa vazio (exceto o administrador).

## Dados e persistência
**Importante:** no Render Free o armazenamento local é efêmero. O SQLite (`data/controle.db`) e as fotos (`uploads/`) podem ser perdidos em reinicializações/deploys. Para uso real com a equipe, use armazenamento persistente compatível ou migre para PostgreSQL e armazenamento de objetos. Não cadastre dados reais até que persistência, segurança, privacidade e backup sejam aprovados pelo TI.

## Teste local
`npm ci` e `npm start`; acesse `http://localhost:3000`.
Defina `ADMIN_PASSWORD` antes da primeira execução; caso contrário, a senha temporária é exibida no terminal apenas no primeiro uso.

## Notas
- O perfil `consulta` pode consultar e solicitar; `operador` atende solicitações e confere localização; `admin` gerencia usuários.
- Solicitações e devoluções devem passar pelo módulo de solicitações para manter a rastreabilidade. O módulo legado de movimentações manuais permanece disponível e não vincula retiradas a solicitações.
- A conferência não ajusta automaticamente o estoque. Divergências exigem avaliação do responsável.

## Versão 2: permissões e empréstimos
- Operador e Consulta: pesquisa sem quantidades e solicita com justificativa obrigatória. Não podem atender, editar estoque, ver dashboard, relatórios ou checklist.
- Administrador: atende, edita estoque, realiza checklist e mantém uma base separada de empréstimos externos (`external_loans`).
- Alertas administrativos quando o estoque disponível é zero ou há empréstimos registrados. A quantidade física total precisa ser verificada manualmente: o sistema não a deduz sozinho.
- A base externa registra empréstimos conhecidos e não altera automaticamente o saldo. Evite duplicar registros de empréstimos do módulo de solicitações.


V3: Checklist por Celula. Admin configura celulas e ferramentas; Montador/Consulta registra bipagens. Alertas em Checklist por Celula no perfil admin. Em bancos SQLite anteriores, use perfil Consulta para montadores devido a restricao legada de papeis; novos bancos aceitam Montador.

V4: cadastro de Montador liberado e migracao automatica de tabela users antiga, preservando registros.
