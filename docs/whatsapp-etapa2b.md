# WhatsApp — etapa 2B: comprovantes e lançamentos com confirmação

Continuação de `docs/whatsapp-etapa2a.md`. Áudio ficou para depois (decisão do piloto: o Claude não lê áudio, e o Gemini só seria usado com projeto pago).

## O que muda para o usuário

- **Comprovante**: envie foto (JPG/PNG/HEIC) ou PDF, até 10 MB, com ou sem legenda. O NOX4 lê com o mesmo módulo do app e responde com a prévia.
- **Texto**: "paguei 120 de luz ontem no pix", "recebi 2.000 do cliente X". Também vira prévia (parcelas aparecem como itens).
- **Prévia**: tipo, valor, fornecedor, descrição, data e situação (paga/a pagar), categoria, forma de pagamento e conta. Responda **SIM** para gravar ou **NÃO** para descartar. Vale 30 minutos; uma nova prévia substitui a anterior.
- Depois de gravado, editar ou desfazer é pelo app (o lançamento aparece com o comprovante anexado e a observação "Via WhatsApp").
- Áudio, vídeo e outros arquivos recebem um aviso.

## Regras

| Regra | Como está garantida |
|---|---|
| Nada é gravado sem confirmação | A leitura cria só uma linha em `whatsapp_lancamentos_pendentes`. `expenses`/`revenues` só recebem dados depois do "sim" do mesmo número vinculado. |
| Permissões | Só Proprietário/Financeiro (`organization_members.role`) geram prévia e confirmam; o papel é conferido de novo no "sim". Visualizador recebe aviso e a IA nem é chamada. A pendência só vale para o mesmo usuário e empresa. |
| Sem acesso cruzado | Empresa do vínculo; o contexto da IA (`loadOrgAssistantContext`) e as gravações filtram `company_id`. |
| Duplicidade | `hash_deduplicacao` do app, conferido antes da prévia e de novo antes de gravar. |
| Idempotência | Evento reenviado: chave da mensagem (etapa 1). "Sim" repetido ou simultâneo: a pendência é travada (`pendente → processando`) e só uma confirmação grava. Índice único: uma pendência aberta por vínculo. |
| Tudo ou nada | Se falhar ao gravar um dos itens, os já gravados nesta confirmação são apagados e a pendência fica como `falhou`. |
| Regras financeiras do app | Despesa: `expensePayload` (mesma função do cadastro manual). Receita: mesmas contas do Assistente (líquido = bruto − impostos − comissão − outras deduções). Origem `assistente_comprovante` / `assistente_texto`, `criado_por` = usuário vinculado. |
| Comprovante privado | Bucket `assistente-anexos` (o mesmo do app), pasta da empresa. É apagado se a leitura falhar, se a prévia for cancelada, substituída ou expirar. |
| Download da mídia | Só depois de conferir vínculo, papel e franquia: `POST /chat/getBase64FromMediaMessage/{instância}` da Evolution. Base64 global continua desligado no webhook. |
| Franquia | Comprovante (`whatsapp-comprovante`) e lançamento por texto (`whatsapp-lancamento`) contam como leitura, igual ao app. Consultas continuam sem contar. Franquia esgotada: mesma mensagem do app, sem baixar o arquivo. |
| IA e treinamento | Mesma cadeia do app (Claude). Na Vercel **não** configure `GEMINI_API_KEY`: sem ela, o Gemini nunca recebe comprovantes. |
| Logs | Sem número, texto, valores ou nome de arquivo. |

## Arquivos

**Criados**

- `api/_lib/whatsappEntries.ts` — prévia, confirmação e cancelamento.
- `supabase/migrations/20261212120000_whatsapp_lancamentos.sql`.
- `docs/whatsapp-etapa2b.md`.

**Modificados**

- `api/_lib/whatsappAssistant.ts` — mídia, "sim", "não" e lançamento por texto.
- `api/_lib/whatsappIntent.ts` — regras de confirmação/cancelamento e de pedido de lançamento.
- `api/_lib/whatsappWebhook.ts` — legenda e download da mídia sob demanda.
- `api/_lib/evolution.ts` — `getMediaBase64`.
- `api/_lib/whatsappRepo.ts` — pendências, gravação, anexos e franquia.
- `src/server/assistantService.ts` — `loadOrgAssistantContext` extraída de `authenticateAndLoadOrgContext` (mesmo comportamento; a Edge Function publicada não muda).
- `src/lib/financialRowMappers.ts` — recebe `expensePayload` e `toSystemPaymentMethod`.
- `src/lib/financialRepository.ts` e `src/App.tsx` — passam a importar essas funções (sem mudança de comportamento).
- `src/lib/__tests__/whatsappAssistant.test.ts`.

## Migration

`whatsapp_lancamentos_pendentes`: prévia (lista no formato `AssistantProposedEntry`), caminho do anexo, status (`pendente`, `processando`, `confirmado`, `cancelado`, `expirado`, `falhou`), validade de 30 min. RLS ligado, sem políticas; só a chave de serviço. Índice único de uma pendência aberta por vínculo.

## Variáveis

Nenhuma nova. Conferir que `GEMINI_API_KEY` **não** está na Vercel.

## Implantação

1. Supabase → SQL Editor → rodar `20261212120000_whatsapp_lancamentos.sql`.
2. Merge do PR (deploy automático).
3. Teste com um número Proprietário/Financeiro vinculado:
   - foto de um comprovante → conferir a prévia → **NÃO** → nada gravado;
   - de novo → **SIM** → conferir no app (despesa com anexo e "Via WhatsApp");
   - mesmo comprovante outra vez → aviso de duplicado;
   - "paguei 35 de estacionamento hoje" → prévia → SIM.

## Ponto a validar no primeiro teste

O formato da rota de download da Evolution 2.3.8 não pôde ser conferido na documentação nesta sessão (pesquisa web indisponível). O código manda a mensagem completa (`key` + `message`) e aceita `base64` ou `data` na resposta. Se a foto não for baixada, o usuário recebe "Não consegui baixar o arquivo do WhatsApp" e o log mostra `media_download_failed` com o status HTTP da Evolution.
