# Assistente de Lancamentos

- Front: src/components/assistant, aba no menu e botao flutuante "Lancar pelo chat".
- IA: Edge Function do Supabase `assistant` (rotas interpret-text, interpret-receipt, interpret-statement).
- O arquivo supabase/functions/assistant/index.ts e gerado: rode `npm run build:assistant-fn` depois de mudar src/server/assistantService.ts e publique de novo a funcao.
- Segredos no Supabase: GEMINI_API_KEY (obrigatorio) e GEMINI_FALLBACK_MODEL (opcional).
- A funcao valida o login do usuario no proprio codigo; "Verify JWT with legacy secret" fica desligado.
- Banco: supabase/migrations/20261201120000_assistente_lancamentos.sql (ja aplicada em producao).
