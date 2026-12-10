# Site de administração (admin.nox4.com.br)

O painel de administração é um site separado do app dos clientes, publicado do
mesmo repositório num **segundo projeto da Vercel**.

## Como funciona

- `npm run build` olha a variável `NOX4_BUILD_TARGET`:
  - vazia → build do app (app.nox4.com.br);
  - `admin` → build só do painel (`admin.html` → `dist/index.html`).
- Login: e-mail e senha do NOX4 + código do autenticador (MFA TOTP do Supabase).
  No primeiro acesso o site mostra o QR code para cadastrar o autenticador.
- Só System Admin entra. Depois que o autenticador é cadastrado, o banco recusa
  as funções `admin_*` sem o código (migração `20261217120000_admin_site_mfa.sql`).
- Seções novas: **Saúde e custo de IA** (pagamento × custo de IA em R$, último
  acesso, lançamentos) e **Funil** (cadastrou e não comprou).

## Configurar (uma vez)

1. Rodar no Supabase, nesta ordem:
   `20261217120000_admin_site_mfa.sql` e `20261217130000_admin_saude_funil.sql`.
2. Vercel → Add New → Project → importar o mesmo repositório `NOX4-CFO-DIGITAL`.
   Nome sugerido: `nox4-admin`.
3. Environment Variables do projeto novo (Production):
   - `NOX4_BUILD_TARGET` = `admin`
   - `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (os mesmos do app).
   Não copie as outras variáveis (Evolution, service role, CRON_SECRET): o admin
   não precisa delas. Sem o `CRON_SECRET`, o cron que a Vercel cria nesse projeto
   recebe 401 e não envia nada.
4. Domains → adicionar `admin.nox4.com.br` e criar o CNAME que a Vercel indicar
   no DNS do domínio.
5. Abrir admin.nox4.com.br, entrar e cadastrar o autenticador.

Depois que o admin novo estiver funcionando, o painel é removido do app.
