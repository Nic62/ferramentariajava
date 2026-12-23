# 🔧 Controle de Ferramentas

Sistema web simples e completo para controlar um estoque pequeno de ferramentas:
entrada, saída/retirada, devolução e ajuste de contagem, com **login individual
para cada pessoa da equipe** e **níveis de acesso**. Funciona no celular e no
computador, sem etapa de build.

## O que ele faz

- **Dashboard ilustrado:** totais, itens em estoque baixo/zerado, movimentações
  recentes, gráfico de entradas x saídas (14 dias) e estoque por categoria.
- **Itens:** cadastro com nome, código, categoria, quantidade, estoque mínimo,
  localização, descrição e **foto**. Busca por nome/código/categoria/local e
  filtro por disponibilidade (com estoque / baixo / zerado).
- **Movimentações:** entrada, saída (com nome de quem retirou), devolução e
  ajuste de contagem, sempre com responsável, data/hora e observação.
  **Saída maior que o estoque é bloqueada.**
- **Relatórios:** filtro por período, tipo, item, responsável e texto, com
  resumo e **exportação em CSV** (abre no Excel).
- **Usuários e níveis de acesso** (permissões aplicadas no servidor):
  | Nível | Pode |
  |---|---|
  | **Administrador** | tudo, inclusive gerenciar usuários e excluir itens |
  | **Operador** | cadastrar/editar itens e registrar movimentações |
  | **Consulta** | só visualizar estoque, dashboard e relatórios |
- Senhas guardadas com hash seguro (scrypt), sessão por cookie protegido,
  fotos visíveis só para quem está logado.

## Como rodar no seu computador (teste)

Pré-requisito: **Node.js 22.5 ou mais novo** (o banco SQLite já vem embutido).

```bash
cd controle-ferramentas
npm install
ADMIN_PASSWORD="uma-senha-forte-sua" npm start
```

Abra <http://localhost:3000> e entre com login **`admin`** e a senha que você
definiu. Depois, em **Usuários**, cadastre cada pessoa da equipe com o nível
dela.

> Se você rodar sem `ADMIN_PASSWORD`, o sistema gera uma senha temporária
> forte e mostra **uma única vez no terminal** na primeira execução. Anote e
> troque em “Trocar minha senha”.

O sistema começa **vazio** (sem dados de exemplo): cadastre os itens reais.

## Como publicar para a equipe acessar

Qualquer hospedagem que rode Node.js e tenha **disco persistente** serve
(o banco e as fotos ficam em arquivos). Opções simples:

1. **VPS pequeno** (ex.: Hetzner, DigitalOcean, Contabo — poucos dólares/mês):
   instale Node, copie a pasta, `npm install`, rode com um gerenciador de
   processos (`pm2 start src/server.js`) atrás de HTTPS (Caddy ou Nginx +
   Let's Encrypt). É a opção mais previsível para este sistema.
2. **Plataformas Node** (Railway, Render, Fly.io): aponte para esta pasta,
   comando de start `npm start`, e **ative um volume/disco persistente**
   montado nas pastas `data/` e `uploads/` (ou defina `DATA_DIR`/`UPLOAD_DIR`
   para o volume). Sem volume, o banco some a cada novo deploy — confira isso
   antes de usar para valer.
3. **Computador da empresa ligado** + acesso pela rede local ou VPN
   (ex.: Tailscale): rode `npm start` e a equipe acessa pelo IP da máquina,
   ex.: `http://192.168.0.10:3000`. Simples e sem custo mensal.

Em produção, defina as variáveis (veja `.env.example`): `PORT`,
`ADMIN_LOGIN`, `ADMIN_NAME`, `ADMIN_PASSWORD` (só no primeiro uso) e
`COOKIE_SECURE=true` quando estiver atrás de HTTPS.

## Backup (importante)

Tudo o que importa são dois lugares:

- `data/controle.db` — banco com usuários, itens e movimentações;
- `uploads/` — fotos de itens e usuários.

Copie os dois regularmente (ex.: semanalmente para um pen drive/nuvem).
Para restaurar, pare o servidor, volte os arquivos e ligue de novo.

## Estrutura do projeto

```
controle-ferramentas/
├── src/server.js      # servidor: API, login, permissões, regras de estoque
├── public/            # interface (HTML/CSS/JS, sem build)
│   ├── index.html
│   ├── style.css
│   └── app.js
├── data/              # banco SQLite (criado ao rodar)
├── uploads/           # fotos enviadas
├── .env.example       # variáveis de ambiente de exemplo
└── ESPECIFICACAO.md   # roteiro do que foi pedido e como foi atendido
```

Stack: Node.js + Express + Multer (upload) + SQLite embutido do Node
(`node:sqlite`). Só 2 dependências, nada para compilar.

## Limitações conhecidas / próximos passos possíveis

- Sem recuperação de senha por e-mail: o administrador redefine a senha do
  usuário em **Usuários → Editar**.
- Sem leitura de código de barras/QR (dá para adicionar usando o campo código).
- Um estoque só (sem filiais). Para vários estoques, seria uma evolução.
- Antes de expor na internet, use HTTPS e senhas fortes para todos.
