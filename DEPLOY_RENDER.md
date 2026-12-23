# Publicar no Render

1. Envie o conteúdo desta pasta para a raiz do repositório GitHub `Nic62/Ferramentaria-Java`, preservando as pastas `src` e `public`.
2. Render > New > Web Service > conecte o repositório.
3. Runtime: Node; Root Directory: vazio; Build Command: `npm ci`; Start Command: `npm start`.
4. Configure as variáveis de ambiente `NODE_ENV=production`, `COOKIE_SECURE=true`, `ADMIN_LOGIN=admin`, `ADMIN_NAME=Administrador`, `ADMIN_PASSWORD` com uma senha forte (definida antes do primeiro uso). A porta é definida automaticamente pelo Render.
5. Para não perder usuários, itens, movimentações e fotos: use serviço Render com Persistent Disk, monte em `/var/data`, e defina `DATA_DIR=/var/data/data` e `UPLOAD_DIR=/var/data/uploads`. Em serviço sem disco persistente, os dados podem desaparecer em deploys/reinicializações.
6. Faça Deploy Latest Commit e confira os logs. Entre com o login admin e a senha configurada no primeiro uso.

Observação: a senha ADMIN_PASSWORD só cria o administrador se o banco ainda não tiver usuários. Nunca coloque senhas no GitHub.
