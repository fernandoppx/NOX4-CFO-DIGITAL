-- =====================================================================
-- NOX4 CFO Digital — WhatsApp, ajustes do piloto
-- 2026-12-13
--
-- 1. A chave de serviço (Vercel Function do WhatsApp) não tinha permissão de
--    LEITURA em bank_accounts e regras_classificacao: essas tabelas só tinham
--    GRANT para authenticated. Resultado: consultas pelo WhatsApp falhavam ao ler
--    as contas, e a leitura de comprovantes ficava sem contas e sem regras
--    aprendidas. Só leitura: o WhatsApp não altera essas tabelas.
-- 2. Opções de categoria oferecidas quando a IA não define a categoria da prévia.
--
-- Rode no Supabase: SQL Editor > New query > colar > Run. Pode rodar mais de uma vez.
-- =====================================================================

grant select on public.bank_accounts, public.regras_classificacao to service_role;

alter table public.whatsapp_lancamentos_pendentes
  add column if not exists opcoes_categoria jsonb;

comment on column public.whatsapp_lancamentos_pendentes.opcoes_categoria is
  'Quando falta categoria: { "kind": "expense"|"revenue", "ids": [uuid, ...] } na ordem numerada mostrada ao usuário.';
