# WhatsApp via Evolution API — etapa 1 (protótipo)

Integração inicial do NOX4 CFO com o WhatsApp pela Evolution API 2.3.8 (Railway, instância `NOX4-CFO`).

**O que esta etapa faz:** recebe mensagens no endpoint `POST /api/webhooks/whatsapp` e, quando um número autorizado manda **"Olá"**, responde:

> Olá! Eu sou o assistente financeiro do NOX4 CFO. Como posso ajudar?

**O que esta etapa não faz:** não registra movimentações, não consulta dados financeiros, não chama Gemini/IA e não tem telas novas. Outras mensagens são recebidas e ignoradas sem resposta.

## Arquivos

| Arquivo | Papel |
|---|---|
| `api/webhooks/whatsapp.ts` | Vercel Function. `POST` processa; outros métodos → 405 |
| `api/_lib/whatsappWebhook.ts` | Validação do segredo, filtros, lista de números, comando "Olá", logs |
| `api/_lib/evolution.ts` | Cliente REST da Evolution (`POST /message/sendText/{instância}`) |
| `api/_lib/idempotency.ts` | Evita responder duas vezes a mesma mensagem (Supabase ou memória) |
| `supabase/migrations/20261210120000_whatsapp_idempotencia.sql` | Tabela mínima de idempotência |
| `vercel.json` | O rewrite para `index.html` agora exclui `/api/` |

Pastas que começam com `_` dentro de `api/` não viram rota na Vercel.

## Variáveis de ambiente (Vercel → Settings → Environment Variables)

Todas **só no servidor**. Nunca use o prefixo `VITE_` nelas (o Vite embute `VITE_*` no JavaScript público).

| Variável | Obrigatória | Valor |
|---|---|---|
| `EVOLUTION_API_URL` | sim | URL base da Evolution no Railway, ex. `https://evolution-xxxx.up.railway.app` |
| `EVOLUTION_API_KEY` | sim | Chave global (`AUTHENTICATION_API_KEY`) ou token da instância |
| `EVOLUTION_INSTANCE` | sim | `NOX4-CFO` (nome exato) |
| `WHATSAPP_WEBHOOK_SECRET` | sim | Segredo exclusivo, mínimo 24 caracteres. Gere com `openssl rand -hex 32` |
| `WHATSAPP_ALLOWED_NUMBERS` | sim | Números de teste, só dígitos com DDI, separados por vírgula: `5512999999999,5511988888888` |
| `SUPABASE_URL` | recomendada | `https://sbsdbjetbtkpmlsbhcnc.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | recomendada | Chave *service_role* do Supabase (Project Settings → API) |
| `WHATSAPP_WEBHOOK_ALLOW_QUERY_SECRET` | não | `true` só se não for possível usar header (ver abaixo) |

Sem `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`, a idempotência fica só em memória: funciona no teste, mas não sobrevive a reinícios da função nem é compartilhada entre instâncias da Vercel. Para algo além de um teste rápido, configure as duas.

Se o segredo não estiver configurado (ou tiver menos de 24 caracteres), o endpoint recusa **todas** as chamadas com 401.

Depois de criar/alterar variáveis, faça **Redeploy** na Vercel (elas só valem para deploys novos).

## Implantação

1. Merge do PR na `main` (a Vercel publica sozinha).
2. Supabase → SQL Editor → rode `supabase/migrations/20261210120000_whatsapp_idempotencia.sql` (pode rodar mais de uma vez).
3. Cadastre as variáveis acima na Vercel (Production) e faça Redeploy.
4. Teste rápido do roteamento (deve responder **401**, não a página do app):
   ```bash
   curl -i -X POST https://app.nox4.com.br/api/webhooks/whatsapp -d '{}'
   ```
   `GET` no mesmo endereço deve responder 405.

## Configuração segura do webhook na Evolution 2.3.8

O segredo vai em um **header HTTP** que a Evolution envia em todo evento. O NOX4 aceita:

1. `x-nox4-webhook-secret: <WHATSAPP_WEBHOOK_SECRET>` (recomendado), ou
2. `Authorization: Bearer <WHATSAPP_WEBHOOK_SECRET>`.

A comparação é feita em tempo constante (`timingSafeEqual`).

### Pela API (recomendado)

Rode do seu computador (não cole a chave em sites de terceiros):

```bash
curl -X POST "$EVOLUTION_API_URL/webhook/set/NOX4-CFO" \
  -H "apikey: $EVOLUTION_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "webhook": {
      "enabled": true,
      "url": "https://app.nox4.com.br/api/webhooks/whatsapp",
      "headers": { "x-nox4-webhook-secret": "COLE_AQUI_O_WHATSAPP_WEBHOOK_SECRET" },
      "byEvents": false,
      "base64": false,
      "events": ["MESSAGES_UPSERT"]
    }
  }'
```

- `byEvents: false` mantém a URL exata (com `true` a Evolution acrescenta `/messages-upsert` ao final e o endpoint não seria encontrado).
- `base64: false` evita trafegar mídia desnecessária.
- Assine só `MESSAGES_UPSERT`.

Confira com `GET $EVOLUTION_API_URL/webhook/find/NOX4-CFO` (header `apikey`) que `headers` foi salvo. No Manager da Evolution, a tela da instância → **Webhook** mostra os mesmos campos.

### Alternativa, se o campo `headers` não for salvo

Se a sua build não persistir `headers`, use o segredo na URL:

1. Na Vercel, `WHATSAPP_WEBHOOK_ALLOW_QUERY_SECRET=true` e Redeploy.
2. URL do webhook: `https://app.nox4.com.br/api/webhooks/whatsapp?token=<WHATSAPP_WEBHOOK_SECRET>`.

É menos seguro (a URL pode aparecer em logs da Evolution/Railway). Volte ao header assim que possível.

### Boas práticas

- Segredo exclusivo deste webhook; não reaproveite a `EVOLUTION_API_KEY`.
- Troca do segredo: gere outro, atualize na Vercel (Redeploy) e no `webhook/set`. Entre as duas etapas o webhook recebe 401 — a Evolution pode tentar de novo, mas mensagens desse intervalo podem ficar sem resposta.
- A `SUPABASE_SERVICE_ROLE_KEY` ignora RLS: só na Vercel, nunca no front nem em repositório.

## Regras do processamento

| Situação | Resposta HTTP | O que acontece |
|---|---|---|
| Segredo ausente/errado | 401 | Nada é processado |
| Método diferente de POST | 405 | — |
| JSON inválido | 400 | — |
| Variáveis da Evolution faltando | 500 | Log lista só os **nomes** das variáveis |
| Evento ≠ `MESSAGES_UPSERT` (`messages.upsert`) | 200 | Ignorado |
| Instância ≠ `EVOLUTION_INSTANCE` | 200 | Ignorado |
| `fromMe` (enviada pelo próprio número) | 200 | Ignorado |
| Grupo (`@g.us`), status, transmissão, canal | 200 | Ignorado |
| Remetente `@lid` sem `senderPn`/`remoteJidAlt` | 200 | Ignorado (sem número para conferir a lista) |
| Número fora de `WHATSAPP_ALLOWED_NUMBERS` | 200 | Ignorado |
| Texto diferente de "Olá" | 200 | Sem resposta |
| Mensagem já respondida (mesmo id) | 200 | Ignorada (duplicada) |
| "Olá" de número autorizado | 200 | Resposta enviada |
| Falha ao enviar pela Evolution | 502 | Id liberado para nova tentativa |

"Olá" aceita variações de acento, maiúsculas e pontuação final: `ola`, `OLÁ!`, `Olá.`. "Olá, tudo bem?" não dispara.

Lista de números: o 9º dígito de celular brasileiro é tratado nos dois formatos (`5512991234567` e `551291234567`).

## Logs

Uma linha JSON por evento (`scope: "whatsapp-webhook"`), visível em Vercel → Logs. **Nunca** registram número, nome, conteúdo da mensagem, segredo ou chaves. O id da mensagem aparece só como `ref` (10 caracteres de um hash SHA-256), suficiente para correlacionar tentativas.

## Teste manual

1. Coloque o seu número em `WHATSAPP_ALLOWED_NUMBERS` e faça Redeploy.
2. De outro WhatsApp (não o da instância), mande **Olá** para o número conectado na `NOX4-CFO`.
3. A resposta deve chegar em poucos segundos. Em Vercel → Logs: `action: "reply_sent"`.
4. Mande "teste" → sem resposta. Mande "Olá" de um número fora da lista → sem resposta, log `numero_nao_autorizado`.

## Próximas etapas (fora deste escopo)

Vincular número ↔ usuário/organização do NOX4, consultar dados, registrar lançamentos e usar IA. Isso exige mudanças de banco, consentimento e regras de franquia de IA, a definir.
