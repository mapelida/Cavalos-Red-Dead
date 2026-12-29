# Cavalos-Red-Dead

O Caderno do Oeste reúne o checklist de platina de Red Dead Redemption 2 em `/` e o Caderno de Cavalos em `/cavalos/`. O checklist e as anotações do guia ficam salvos no navegador. A conta e a coleção de cavalos continuam no mesmo domínio.

## Rodar localmente

Use Node.js 24 e execute `npx wrangler@4.176.2 dev`. Abra [o caderno local](http://localhost:8787). O Wrangler prepara as imagens e o catálogo e emula o Worker e o banco SQLite da Cloudflare.

## Publicar na Cloudflare pelo GitHub

1. Use uma conta no plano gratuito da Cloudflare e abra **Workers & Pages → Create application → Import a repository**.
2. Conecte o repositório `mapelida/Cavalos-Red-Dead` e selecione `main` como branch de produção.
3. Use `caderno-de-cavalos` como nome do Worker, deixe o comando de build em branco e use `npx wrangler@4.176.2 deploy` como comando de publicação. O `wrangler.jsonc` prepara os arquivos públicos e cria o banco SQLite do Durable Object na primeira publicação. Desative builds de prévia para esse projeto.
4. Abra o endereço `workers.dev` que a Cloudflare gerar. Os próximos pushes em `main` serão publicados automaticamente.

O site e o login ficam no mesmo endereço. Os dados da coleção são persistidos na Cloudflare.

## Levar o progresso para a conta

Se estiver criando a conta no mesmo endereço em que o progresso foi salvo, clique em **Entrar → Criar conta**. Os dados deste navegador serão copiados automaticamente.

Se estiver passando do endereço antigo para o novo, clique em **Exportar** no catálogo do site antigo. No endereço novo, abra **Entrar**, selecione **Usar backup do endereço antigo**, escolha o arquivo e depois clique em **Criar conta**. O backup é usado como ponto de partida da coleção da conta, com as marcações, nomes e anotações.
