# WhatsApp — etapa 2A: vinculação segura e consultas somente leitura

Continuação de `docs/whatsapp-evolution.md` (etapa 1). Nada desta etapa grava lançamentos: comprovantes, áudios e lançamentos com confirmação ficam para a etapa 2B.

## O que muda para o usuário

1. **Vincular o número.** No app: Configurações → **WhatsApp** → "Gerar código". O código tem 6 dígitos, vale 10 minutos e só pode ser usado uma vez. Do celular, a pessoa envia `vincular 123456` ao número do NOX4. O número fica ligado ao usuário e à empresa ativa no momento em que o código foi gerado.
2. **Consultar.** Com o número vinculado (e na lista do piloto), dá para perguntar:
   - Qual foi minha última saída?
   - Qual foi minha última entrada?
   - Quanto gastei este mês? (e do mês passado)
   - Quanto tenho para pagar?
   - Quanto tenho para receber?
   - Qual meu saldo registrado?
   - Qual foi meu lucro este mês? (e do mês passado)
3. **Desvincular.** Pelo app (mesma tela) ou enviando `desvincular` no WhatsApp.

Imagens, PDFs e áudios recebem um aviso de que a leitura chega na próxima etapa. Pedidos de lançamento ("paguei 50 de luz") recebem a orientação de usar o app.

## Regras de segurança

| Regra | Como está garantida |
|---|---|
| Só números do piloto | `WHATSAPP_ALLOWED_NUMBERS` continua sendo conferida antes de tudo. |
| Vínculo prova posse da conta e do celular | O código só é gerado com sessão válida no app e só vale enviado do próprio WhatsApp. O banco guarda só o hash SHA-256 do código. |
| Força bruta no código | 5 códigos errados por número em 1 hora bloqueiam novas tentativas; 5 códigos gerados por usuário em 1 hora. Só um código válido por vez. |
| Sem acesso cruzado entre empresas | A empresa vem do vínculo no banco, nunca da mensagem nem da IA. Toda leitura filtra `company_id` da empresa vinculada e descarta qualquer linha de outra empresa. |
| Permissões | A cada mensagem o servidor confere que o usuário ainda é membro da empresa (se saiu, o vínculo é removido) e se o acesso da empresa está bloqueado por atraso — usando a mesma função `situacao_acesso` do app. Visualizador pode consultar; ninguém lança nesta etapa. |
| IA não executa SQL | A IA só escolhe uma ação de uma lista fechada (enum). O servidor executa funções fixas. Ação desconhecida é ignorada. |
| IA não inventa números | A resposta é montada pelo servidor com as funções do app (`financialEngine.ts`). A IA nunca vê valores: recebe o texto do usuário e, como histórico, só o nome das consultas anteriores. |
| Desvincular por engano | A IA não consegue desvincular: só o comando exato `desvincular`. |
| Logs | Sem número, texto, nome de empresa ou valores. Só a referência (hash) da mensagem e o tipo de resultado, ex. `query:saldo:mes_atual:rules`. |
| Dados de IA e treinamento | Cadeia do app: Claude (API comercial da Anthropic). O Gemini só entra como reserva com `WHATSAPP_AI_ALLOW_GEMINI=true`, e isso só deve ser ligado com chave de projeto pago. |

## Como cada número é calculado (mesmas regras do app)

| Pergunta | Cálculo |
|---|---|
| Saldo registrado | `calculateIndicators(...).cash_balance` = `calculateCashBalance` até hoje (saldo inicial das contas + recebido − pago). Mesmo número do card do Dashboard. |
| Lucro do mês | `calculateDRE(...).net_profit` do mês (competência). Mesmo da DRE e do KPI "Lucro Líquido". |
| Gastos do mês | `calculateCashFlow(..., 'monthly')` → `operational_outflows` do mês (pagos, regime de caixa; sem retiradas de sócios). |
| A pagar / a receber | `calculateIndicators(...)` → `accounts_payable_total` / `accounts_receivable_total` (pendentes + vencidos). Vencidos destacados. |
| Última saída / entrada | Despesa paga / receita recebida com data efetiva mais recente (`getExpensePaymentDate` / `getRevenueReceiptDate`). |

Datas no fuso de São Paulo. O servidor lê **todas** as linhas da empresa, paginando de 1.000 em 1.000.

> Achado na análise: o app carrega receitas e despesas sem paginação (`select('*')`), e o Supabase, por padrão, devolve no máximo 1.000 linhas por consulta. Empresas com mais de 1.000 lançamentos podem ver totais menores no app do que no WhatsApp. Não foi alterado nesta etapa (fora do escopo); recomendo corrigir antes de clientes com volume alto.

## Interpretação das mensagens

1. **Regras fixas** (sem IA, sem custo): reconhecem as 7 perguntas e variações comuns, "mês passado", `ajuda`, `desvincular`, `vincular 123456` e "Olá".
2. **IA** só quando as regras não reconhecem (ex.: "e no mês passado?", "como tá meu caixa"). Usa `callGeminiWithResilience` de `src/server/assistantService.ts` (Claude Haiku → Sonnet), com resposta estruturada e tempo máximo de 20 s. Se a IA falhar, o usuário recebe uma mensagem pedindo para reformular.
3. **Contexto**: últimas 6 mensagens das últimas 24 h, guardadas em `whatsapp_contexto` (o texto do usuário e, das respostas, só o nome da consulta). Linhas com mais de 24 h são apagadas a cada nova mensagem.

O consumo da IA é gravado em `assistente_uso_ia` com `rota = 'whatsapp-consulta'` (aparece no painel de consumo do System Admin) e **não** conta na franquia de leituras do plano.

## Arquivos

**Criados**

- `api/_lib/whatsappAssistant.ts` — fluxo da mensagem: vincular, permissões, consulta, respostas.
- `api/_lib/whatsappIntent.ts` — regras fixas + classificação por IA (lista fechada de ações).
- `api/_lib/financeQueries.ts` — as 7 consultas, usando `financialEngine.ts`.
- `api/_lib/whatsappRepo.ts` — acesso ao Supabase com a chave de serviço (único ponto que lê dados).
- `api/_lib/phone.ts` — normalização do número (9º dígito) e hash para limites.
- `src/lib/financialRowMappers.ts` — conversão das linhas de despesas e contas, movida de `financialRepository.ts` para o servidor reaproveitar.
- `src/lib/whatsappService.ts` e `src/components/settings/WhatsAppTab.tsx` — tela de vinculação.
- `supabase/migrations/20261211120000_whatsapp_vinculo_consultas.sql`.
- `src/lib/__tests__/whatsappAssistant.test.ts`.

**Modificados**

- `api/_lib/whatsappWebhook.ts` — encaminha mensagens ao assistente quando o Supabase está configurado; sem ele, mantém o "Olá" da etapa 1.
- `src/components/settings/SettingsView.tsx` — nova aba "WhatsApp".
- `src/lib/financialRepository.ts` — usa os mapeadores movidos (sem mudança de comportamento).
- `src/lib/financialEngine.ts`, `src/lib/assistantUtils.ts`, `src/server/assistantService.ts` — só a extensão `.js` nos imports relativos, necessária para as Vercel Functions (ESM). A Edge Function `assistant` gerada continua idêntica.
- `vercel.json` — `maxDuration: 60` para o webhook.
- `.env.example`.

## Migration

`supabase/migrations/20261211120000_whatsapp_vinculo_consultas.sql` (pode rodar mais de uma vez):

- Tabelas `whatsapp_vinculos`, `whatsapp_codigos_vinculo`, `whatsapp_tentativas_vinculo`, `whatsapp_contexto` — RLS ligado, sem políticas, acesso só pela chave de serviço.
- Funções do app (conferem `auth.uid()`): `whatsapp_gerar_codigo_vinculo`, `whatsapp_meus_vinculos` (número mascarado), `whatsapp_desvincular`.
- Funções do servidor (só `service_role`): `whatsapp_consumir_codigo`, `whatsapp_situacao_acesso`.
- `assistente_franquia_ia` recriada com um único filtro a mais: `rota <> 'whatsapp-consulta'`.

## Variáveis de ambiente na Vercel (Production)

Já existentes da etapa 1: `EVOLUTION_*`, `WHATSAPP_WEBHOOK_SECRET`, `WHATSAPP_ALLOWED_NUMBERS`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.

Novas:

| Variável | Valor |
|---|---|
| `ANTHROPIC_API_KEY` | A mesma chave dos segredos da Edge Function `assistant` no Supabase. Sem ela, só as perguntas reconhecidas pelas regras fixas são respondidas. |
| `CLAUDE_MODEL`, `CLAUDE_FALLBACK_MODEL` | Opcionais; mesmos valores do Supabase (padrão: Haiku → Sonnet). |
| `WHATSAPP_AI_ALLOW_GEMINI` | Deixe vazio. `true` só com `GEMINI_API_KEY` de projeto com faturamento ativo. |

## Implantação (nesta ordem)

1. Supabase → SQL Editor → rodar `20261211120000_whatsapp_vinculo_consultas.sql`.
   **Antes do merge**: com o Supabase já configurado na Vercel, o código novo consulta as tabelas novas a cada mensagem; sem a migration, as respostas viram "Tive um problema…".
2. Vercel → cadastrar `ANTHROPIC_API_KEY` (e opcionais) → Redeploy depois do merge.
3. Merge do PR.
4. Teste: no app, Configurações → WhatsApp → Gerar código; do celular (número da lista), `vincular <código>`; depois "Qual meu saldo registrado?" e conferir com o Dashboard.
