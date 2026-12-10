# WhatsApp — liberação por empresa

Até aqui, só números da lista `WHATSAPP_ALLOWED_NUMBERS` (Vercel) recebiam resposta. Agora:

- **O vínculo libera o número.** Qualquer pessoa de uma empresa liberada gera o código no app (Configurações → WhatsApp) e envia `vincular 123456` do próprio celular. Cada pessoa vincula o seu número; a mesma pessoa pode vincular mais de um.
- **O System Admin libera a empresa.** Painel do System Admin → "WhatsApp por empresa" → botão Liberado/Bloqueado. Empresa bloqueada não gera código, códigos pendentes deixam de valer e números já vinculados param de receber respostas (o vínculo fica guardado e volta a funcionar ao liberar).
- Empresas que já tinham número vinculado no piloto ficam liberadas automaticamente pela migration.
- A lista `WHATSAPP_ALLOWED_NUMBERS` continua opcional. `WHATSAPP_REQUIRE_ALLOWLIST=true` volta ao modo piloto fechado (só a lista).

## Números que não estão vinculados

Recebem só a instrução de como vincular, **no máximo uma vez por dia** por número (evita loop com respostas automáticas de outras contas). Não passam pela IA e não leem nenhum dado. O comando `vincular 123456` funciona sempre, com o limite de 5 códigos errados por hora por número.

## Permissões que continuam valendo

Membro da empresa (revalidado a cada mensagem), acesso não bloqueado por atraso, Visualizador só consulta, franquia de leituras para comprovantes e lançamentos.

## Implantação

1. Supabase → SQL Editor → `supabase/migrations/20261214120000_whatsapp_liberacao_empresas.sql`.
2. Merge do PR.
3. No painel do System Admin, liberar as empresas que vão usar.
