# Central de Ferramentaria — CAOA

Aplicativo web para controle de ferramentas, solicitações, empréstimos e conferências.

## Módulos
- Login individual e perfis: Administrador, Operador, Consulta e Montador.
- Consulta de ferramentas e abertura/acompanhamento de solicitações.
- Atendimento administrativo: aceitar, recusar, entregar e registrar devolução. A baixa de estoque ocorre na entrega e a devolução restaura o saldo.
- Cadastro de ferramentas, fotos, entradas, saídas, devoluções, ajustes e relatórios CSV.
- Checklist administrativo de localização, com divergências e encerramento.
- Checklist por célula com configuração de ferramentas e leitura por código.
- Registro de empréstimos externos e alertas administrativos.

## Requisitos
- Node.js 22.x
- npm

## Executar localmente
1. Instale as dependências: `npm ci`
2. Defina uma senha forte para o primeiro administrador:
   - PowerShell: `$env:ADMIN_PASSWORD="uma-senha-forte"; npm start`
   - Linux/macOS: `ADMIN_PASSWORD="uma-senha-forte" npm start`
3. Abra `http://localhost:3000`.

Se `ADMIN_PASSWORD` não for definida no primeiro uso, o servidor gera uma senha temporária e a imprime no terminal. Guarde-a e altere-a após entrar.

## Publicar no Render
1. Envie o conteúdo desta pasta para a raiz do repositório GitHub.
2. No Render, crie um Blueprint apontando para o repositório.
3. Configure `ADMIN_PASSWORD` como variável secreta no Render (mínimo recomendado: 12 caracteres).
4. Faça login e cadastre os usuários e ferramentas.

O `render.yaml` usa Node 22, `npm ci`, `npm start` e health check em `/health`.

## Persistência e segurança
O plano gratuito do Render não garante persistência do disco local. O banco SQLite (`data/controle.db`) e as fotos (`uploads/`) podem ser perdidos em reinicializações ou deploys. Para operação real, configure disco persistente compatível ou migre para PostgreSQL e armazenamento de objetos. Faça backup e valide com o TI antes de inserir dados operacionais.

## Permissões resumidas
- **Administrador:** painel, estoque, movimentações, relatórios, usuários, solicitações, checklist de localização, empréstimos e configuração de células.
- **Operador:** consulta e solicita ferramentas.
- **Consulta:** consulta, solicita e participa do checklist por célula.
- **Montador:** participa do checklist por célula.

O checklist por célula é separado do checklist de localização. As conferências não ajustam automaticamente o estoque; divergências devem ser avaliadas pelo responsável.
