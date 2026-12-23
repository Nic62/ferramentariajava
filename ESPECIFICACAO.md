# Especificação — Controle de Ferramentas

Pedido de Uélis (18/12/2026): sistema simples, mas completinho, para um
estoque pequeno, com a **equipe toda acessando, cada um com seu login**
(código implantável, não um app só dele).

| Pedido | Como foi atendido |
|---|---|
| Controle de entrada e saída | Movimentações de entrada, saída/retirada, devolução e ajuste, com saldo atualizado na hora e bloqueio de saída acima do estoque |
| Níveis de usuários / acesso | Administrador, Operador e Consulta, com permissões verificadas no servidor (não só escondidas na tela) |
| Pesquisa de estoque | Busca por nome, código, categoria e localização + filtro com estoque/baixo/zerado |
| Cadastro de itens e usuários | CRUD completo (exclusão de item é lógica, preservando o histórico) |
| Fotos de itens e usuários | Upload de imagem (PNG/JPG/GIF/WEBP, até 5 MB), visível só logado |
| Relatórios de movimentações | Filtros por período, tipo, item, responsável e texto + exportação CSV |
| Dashboard ilustrado | Totais, alertas de estoque baixo/zerado, recentes, gráfico 14 dias, categorias |
| Equipe acessando | Login individual com senha (hash scrypt) e sessão; README traz opções de hospedagem |

Decisões: Node.js + Express + SQLite embutido (sem build, 2 dependências);
começa vazio, sem dados inventados; admin inicial por variável de ambiente
(ou senha temporária gerada e mostrada uma vez no terminal).
