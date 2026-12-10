# WhatsApp — alerta diário de contas a pagar

## O que faz

Todo dia às 8h (Brasília) o NOX4 envia pelo WhatsApp, para cada número vinculado,
as contas a pagar em aberto:

- **Atrasadas** (vencimento antes de hoje);
- **Vencem hoje**;
- **Próximos 3 dias**.

Só envia quando há pelo menos uma conta. A lista é numerada (até 15 itens; o
restante aparece como "e mais N conta(s)").

O usuário responde:

| Resposta | Efeito |
|---|---|
| `1 3`, `1, 2 e 4`, `paguei 2` | marca essas contas como pagas, com a data de hoje |
| `todas` / `paguei todas` | marca todas as contas do alerta |
| `parar alertas` | deixa de receber o alerta neste número |
| `ativar alertas` | volta a receber |

Um número sozinho (`3`) continua sendo escolha de categoria quando há uma prévia
de lançamento esperando categoria. `paguei 50` só vale como baixa se houver um
alerta com a conta 50; senão segue como pedido de lançamento.

## Quem recebe

- Vínculo ativo, com `alertas_contas = true`;
- empresa com WhatsApp liberado (`organizations.whatsapp_habilitado`);
- usuário Proprietário ou Financeiro, com acesso não bloqueado.

Perfil de consulta não recebe e não pode dar baixa.

## Segurança

- A baixa usa a lista salva em `whatsapp_alertas_contas` (válida por 36 h) e
  atualiza só despesas da empresa do vínculo que ainda estão em aberto.
- Um alerta por número por dia (índice único `vinculo_id, dia`), mesmo se o cron repetir.
- Logs sem número, nomes ou valores.
- Valor ou data diferentes: o usuário ajusta no app (a mensagem avisa).

## Configuração (Vercel)

1. Rodar a migração `supabase/migrations/20261216120000_whatsapp_alertas_contas.sql`.
2. Criar a variável **`CRON_SECRET`** (Production), um texto aleatório de 32+ caracteres.
   A Vercel envia `Authorization: Bearer <CRON_SECRET>` nas chamadas do cron.
   Sem ela, a rota responde 401 e nada é enviado.
3. O agendamento está em `vercel.json` (`0 11 * * *` = 8h em Brasília).
   No plano Hobby a Vercel pode disparar em qualquer minuto dentro dessa hora.

Desligar tudo sem novo deploy: `WHATSAPP_ALERTAS_DESLIGADOS=true`.

Teste manual (substitua o segredo):

```
curl -H "Authorization: Bearer SEU_CRON_SECRET" https://app.nox4.com.br/api/cron/alertas-contas
```
