// Edge Function asaas-webhook — avisos de pagamento do Asaas.
//
//   PAYMENT_CONFIRMED / PAYMENT_RECEIVED
//     - 1º pagamento de uma contratação: libera a empresa (provision_paid_checkout),
//       copia o aceite do contrato e envia o contrato por e-mail.
//     - pagamento de renovação do anual: soma 1 ano (renovar_assinatura_paga).
//     - mensalidades e anuidades seguintes: volta a assinatura para "active",
//       limpa o atraso e estende o fim do período.
//   PAYMENT_OVERDUE
//     - marca a assinatura como "past_due" e guarda o link da cobrança. O app avisa
//       na hora e bloqueia o acesso depois de 7 dias (função situacao_acesso).
//
// Secret: ASAAS_WEBHOOK_TOKEN (o mesmo cadastrado no painel do Asaas).

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, asaas-access-token',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

const PAID_EVENTS = ['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED']
const OVERDUE_EVENTS = ['PAYMENT_OVERDUE']

/** Soma 1 mês ou 1 ano a uma data AAAA-MM-DD (dia 31 vira o último dia do mês). */
function addCycle(iso: string, cycle: 'monthly' | 'yearly'): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const targetMonth = cycle === 'yearly' ? m - 1 : m
  const targetYear = cycle === 'yearly' ? y + 1 : y
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
  return new Date(Date.UTC(targetYear, targetMonth, Math.min(d, lastDay))).toISOString().slice(0, 10)
}

/** Meia-noite de uma data AAAA-MM-DD no horário de Brasília (UTC-3). */
function brMidnightIso(isoDate: string) {
  return `${isoDate}T03:00:00.000Z`
}

// Copia o aceite do contrato do checkout para a assinatura e dispara o contrato
// (PDF + e-mail). Nunca derruba o webhook.
async function finalizeSubscription(admin: any, checkout: any, organizationId: string) {
  try {
    const { data: sub, error: subError } = await admin
      .from('subscriptions')
      .select('id, contract_accepted_at, contract_email_sent_at')
      .eq('organization_id', organizationId)
      .maybeSingle()
    if (subError || !sub) {
      console.error('Assinatura não encontrada para o contrato:', subError?.message || organizationId)
      return
    }

    if (!sub.contract_accepted_at && checkout.contract_accepted_at) {
      const { error: copyError } = await admin
        .from('subscriptions')
        .update({
          company_name: checkout.company_name,
          cpf_cnpj: checkout.cpf_cnpj,
          billing_email: checkout.billing_email,
          phone: checkout.phone,
          contract_version: checkout.contract_version,
          contract_accepted_at: checkout.contract_accepted_at,
          contract_accepted_ip: checkout.contract_accepted_ip,
          promo_label: null,
          promo_price: null,
          promo_cycles: null,
          promo_cycles_remaining: 0,
          regular_price: checkout.regular_price,
        })
        .eq('id', sub.id)
      if (copyError) {
        console.error('Erro ao copiar aceite para a assinatura:', copyError.message)
        return
      }
    }

    if (sub.contract_email_sent_at || !checkout.contract_accepted_at) return

    const response = await fetch(Deno.env.get('SUPABASE_URL') + '/functions/v1/generate-contract', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ subscriptionId: sub.id }),
    })
    if (!response.ok) console.error('generate-contract falhou:', response.status, await response.text())
  } catch (error) {
    console.error('Erro ao finalizar assinatura:', error instanceof Error ? error.message : error)
  }
}

async function findCheckout(admin: any, payment: any) {
  const tries: Array<[string, unknown]> = [
    ['asaas_payment_id', payment.id],
    ['asaas_subscription_id', payment.subscription],
    ['asaas_installment_id', payment.installment],
    ['id', payment.externalReference],
  ]
  for (const [column, value] of tries) {
    if (typeof value !== 'string' || !value) continue
    if (column === 'id' && !/^[0-9a-f-]{36}$/i.test(value)) continue
    const { data, error } = await admin
      .from('checkout_sessions')
      .select('*')
      .eq(column, value)
      .order('created_at', { ascending: false })
      .limit(1)
    if (error) console.error(`Erro buscando checkout por ${column}:`, error.message)
    if (data && data.length > 0) return data[0]
  }
  return null
}

async function findSubscription(admin: any, payment: any, checkout: any) {
  const columns = 'id, organization_id, billing_cycle, status, overdue_since, current_period_end, renewal_mode'
  if (payment.subscription) {
    const { data } = await admin.from('subscriptions').select(columns).eq('provider_subscription_id', payment.subscription).maybeSingle()
    if (data) return data
  }
  if (payment.installment) {
    const { data } = await admin.from('subscriptions').select(columns).eq('provider_installment_id', payment.installment).maybeSingle()
    if (data) return data
  }
  const orgId = checkout?.organization_id
  if (orgId) {
    const { data } = await admin.from('subscriptions').select(columns).eq('organization_id', orgId).maybeSingle()
    if (data) return data
  }
  return null
}

/** Registra o par (pagamento, evento); devolve false se já tinha sido processado. */
async function firstTime(admin: any, paymentId: string, event: string) {
  const { error } = await admin.from('asaas_eventos_processados').insert({ payment_id: paymentId, event })
  return !error
}

// Mensalidades e anuidades seguintes de uma assinatura já liberada.
async function handleRecurringPaid(admin: any, payment: any, event: string, sub: any) {
  if (!(await firstTime(admin, payment.id, 'paid'))) return { duplicate: true }

  const update: Record<string, unknown> = {
    status: 'active',
    overdue_since: null,
    updated_at: new Date().toISOString(),
  }
  if (payment.invoiceUrl) update.last_invoice_url = payment.invoiceUrl

  // Cobrança da assinatura recorrente: o período vai até o vencimento + 1 ciclo.
  if (payment.subscription && payment.dueDate) {
    const cycle = sub.billing_cycle === 'yearly' ? 'yearly' : 'monthly'
    const newEnd = brMidnightIso(addCycle(payment.dueDate, cycle))
    if (!sub.current_period_end || new Date(newEnd) > new Date(sub.current_period_end)) {
      update.current_period_start = brMidnightIso(String(payment.dueDate).slice(0, 10))
      update.current_period_end = newEnd
    }
  }

  const { error } = await admin.from('subscriptions').update(update).eq('id', sub.id)
  if (error) throw new Error('Erro ao atualizar assinatura: ' + error.message)
  console.log('Pagamento recorrente registrado:', payment.id, event, sub.organization_id)
  return { renewed: true }
}

async function handleOverdue(admin: any, payment: any, checkout: any) {
  // Cobrança inicial de uma contratação que nunca foi paga: não há empresa para bloquear.
  if (checkout && checkout.status !== 'provisioned') {
    return jsonResponse({ received: true, ignored: true, reason: 'Checkout ainda não liberado.' })
  }
  const sub = await findSubscription(admin, payment, checkout)
  if (!sub) return jsonResponse({ received: true, matched: false, paymentId: payment.id })

  if (!(await firstTime(admin, payment.id, 'overdue'))) {
    return jsonResponse({ received: true, duplicate: true })
  }

  const { error } = await admin
    .from('subscriptions')
    .update({
      status: 'past_due',
      overdue_since: sub.overdue_since || new Date().toISOString(),
      last_invoice_url: payment.invoiceUrl || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', sub.id)
  if (error) {
    console.error('Erro ao marcar atraso:', error.message)
    return jsonResponse({ error: 'Não foi possível registrar o atraso.' }, 500)
  }
  console.log('Pagamento em atraso:', payment.id, sub.organization_id)
  return jsonResponse({ received: true, overdue: true, organizationId: sub.organization_id })
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405)

  try {
    // 1. Token do Asaas
    const receivedToken = req.headers.get('asaas-access-token')
    const expectedToken = Deno.env.get('ASAAS_WEBHOOK_TOKEN')
    if (!expectedToken) {
      console.error('ASAAS_WEBHOOK_TOKEN não configurado.')
      return jsonResponse({ error: 'Webhook não configurado.' }, 500)
    }
    if (!receivedToken || receivedToken !== expectedToken) {
      console.warn('Webhook rejeitado: token inválido.')
      return jsonResponse({ error: 'Não autorizado.' }, 401)
    }

    // 2. Evento
    let payload: any
    try {
      payload = await req.json()
    } catch {
      return jsonResponse({ error: 'Payload inválido.' }, 400)
    }
    const event = typeof payload?.event === 'string' ? payload.event : ''
    const payment = payload?.payment
    console.log('Webhook Asaas recebido:', payload?.id, event, payment?.id)

    if (!payment?.id) return jsonResponse({ received: true, ignored: true, reason: 'Evento sem payment.id.' })
    if (!PAID_EVENTS.includes(event) && !OVERDUE_EVENTS.includes(event)) {
      return jsonResponse({ received: true, ignored: true, event })
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!supabaseUrl || !serviceRoleKey) {
      console.error('Secrets internos do Supabase ausentes.')
      return jsonResponse({ error: 'Erro interno de configuração.' }, 500)
    }
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })

    const checkout = await findCheckout(admin, payment)

    if (OVERDUE_EVENTS.includes(event)) return await handleOverdue(admin, payment, checkout)

    // 3. Pagamento de checkout ainda não liberado (contratação ou renovação)
    if (checkout && checkout.status !== 'provisioned') {
      if (checkout.status !== 'paid') {
        const { error: updateError } = await admin
          .from('checkout_sessions')
          .update({
            status: 'paid',
            asaas_payment_id: checkout.asaas_payment_id || payment.id,
            asaas_installment_id: checkout.asaas_installment_id || payment.installment || null,
            invoice_url: checkout.invoice_url || payment.invoiceUrl || null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', checkout.id)
        if (updateError) {
          console.error('Erro ao marcar checkout como paid:', updateError.message)
          return jsonResponse({ error: 'Não foi possível atualizar o checkout.' }, 500)
        }
      }

      const isRenewal = checkout.kind === 'renewal'
      const { data: organizationId, error: rpcError } = await admin.rpc(
        isRenewal ? 'renovar_assinatura_paga' : 'provision_paid_checkout',
        { p_checkout_id: checkout.id },
      )
      if (rpcError || !organizationId) {
        // 500 de propósito: o Asaas reenvia o aviso; as funções SQL não duplicam nada.
        console.error(isRenewal ? 'Erro ao renovar:' : 'Erro ao liberar empresa:', rpcError?.message)
        return jsonResponse({ error: 'Pagamento recebido, mas houve erro ao liberar o acesso.' }, 500)
      }

      await firstTime(admin, payment.id, 'paid')
      if (!isRenewal) await finalizeSubscription(admin, checkout, organizationId)

      console.log(isRenewal ? 'Renovação registrada:' : 'Empresa liberada:', organizationId)
      return jsonResponse({
        received: true,
        paid: true,
        provisioned: !isRenewal,
        renewed: isRenewal,
        checkoutSessionId: checkout.id,
        organizationId,
      })
    }

    // 4. Pagamentos seguintes (mensalidades, anuidades, parcelas)
    const sub = await findSubscription(admin, payment, checkout)
    if (!sub) {
      console.error('Assinatura não encontrada para o pagamento:', payment.id)
      return jsonResponse({ received: true, matched: false, paymentId: payment.id })
    }
    const result = await handleRecurringPaid(admin, payment, event, sub)
    return jsonResponse({ received: true, paid: true, ...result, organizationId: sub.organization_id })
  } catch (error) {
    console.error('Erro inesperado no asaas-webhook:', error instanceof Error ? error.message : error)
    return jsonResponse({ error: 'Erro interno no processamento do webhook.' }, 500)
  }
})
