// Edge Function asaas-start-checkout — contratação e renovação do NOX4 pelo Asaas.
//
// Formas de pagamento (paymentOption):
//   card_monthly  plano mensal: assinatura recorrente no cartão (MONTHLY, CREDIT_CARD)
//   pix_yearly    plano anual no Pix: assinatura anual (YEARLY, PIX), renova sozinha todo ano
//   card_12x      plano anual no cartão em 12x: cobrança parcelada (não renova sozinha)
//
// O cartão é digitado na página de pagamento do Asaas (invoiceUrl): o NOX4 nunca recebe
// dados de cartão. O ciclo começa hoje (sem dia fixo e sem cobrança proporcional).
// Preço e ciclo vêm só da tabela plans; o navegador escolhe apenas plano e forma de pagamento.
//
// Renovação (renewOrganizationId): o Proprietário de uma empresa com anual 12x paga mais
// um ano, no Pix à vista ou no cartão em 12x. O asaas-webhook soma 1 ano ao período.
//
// Secrets: ASAAS_API_KEY, ASAAS_BASE_URL (sandbox: https://api-sandbox.asaas.com/v3).

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

type PaymentOption = 'card_monthly' | 'pix_yearly' | 'card_12x'
const PAYMENT_OPTIONS: PaymentOption[] = ['card_monthly', 'pix_yearly', 'card_12x']

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function getBrazilDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** Soma 1 mês ou 1 ano a uma data AAAA-MM-DD (dia 31 vira o último dia do mês). */
function addCycle(iso: string, cycle: 'monthly' | 'yearly'): string {
  const [y, m, d] = iso.split('-').map(Number)
  const targetMonth = cycle === 'yearly' ? m - 1 : m
  const targetYear = cycle === 'yearly' ? y + 1 : y
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
  const date = new Date(Date.UTC(targetYear, targetMonth, Math.min(d, lastDay)))
  return date.toISOString().slice(0, 10)
}

function roundMoney(value: number) {
  return Math.round(value * 100) / 100
}

function getAsaasError(data: any, fallback: string) {
  if (Array.isArray(data?.errors) && data.errors.length > 0) {
    return (
      data.errors
        .map((item: any) => item?.description || item?.code)
        .filter(Boolean)
        .join(' | ') || fallback
    )
  }
  return fallback
}

async function readJson(response: Response) {
  try {
    return await response.json()
  } catch {
    return null
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405)

  try {
    // ================= AUTENTICAÇÃO =================
    const authHeader = req.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return jsonResponse({ error: 'Usuário não autenticado.' }, 401)
    }
    const token = authHeader.replace('Bearer ', '').trim()

    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return jsonResponse({ error: 'Erro interno de configuração.' }, 500)
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data: { user }, error: userError } = await userClient.auth.getUser(token)
    if (userError || !user) {
      return jsonResponse({ error: 'Sessão inválida ou expirada.' }, 401)
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })

    // ================= DADOS ENVIADOS =================
    let body: Record<string, unknown>
    try {
      body = await req.json()
    } catch {
      return jsonResponse({ error: 'Dados do checkout inválidos.' }, 400)
    }

    const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
    const renewOrganizationId = str(body.renewOrganizationId)
    const isRenewal = Boolean(renewOrganizationId)
    const requestedOption = str(body.paymentOption) as PaymentOption

    // ================= ASAAS =================
    const asaasApiKey = Deno.env.get('ASAAS_API_KEY')
    const asaasBaseUrlRaw = Deno.env.get('ASAAS_BASE_URL')
    if (!asaasApiKey || !asaasBaseUrlRaw) {
      return jsonResponse({ error: 'Integração de pagamento não configurada.' }, 500)
    }
    const asaasBaseUrl = asaasBaseUrlRaw.replace(/\/+$/, '')
    const asaasHeaders = { 'Content-Type': 'application/json', access_token: asaasApiKey }
    const asaas = (path: string, init: RequestInit = {}) =>
      fetch(`${asaasBaseUrl}${path}`, { ...init, headers: asaasHeaders })

    const today = getBrazilDate()

    // ================= EMPRESA (NOVA OU RENOVAÇÃO) =================
    let plan: any = null
    let companyName = str(body.companyName)
    let cpfCnpj = str(body.cpfCnpj).replace(/\D/g, '')
    let billingEmail = str(body.billingEmail).toLowerCase() || (user.email || '').trim().toLowerCase()
    let phone = str(body.phone).replace(/\D/g, '')
    let targetSubscription: any = null

    const planColumns =
      'id, name, tier, base_price, annual_price, annual_card_price, annual_card_installments, billing_cycle, max_organizations, unlimited_users, included_users, extra_company_price, active'

    if (isRenewal) {
      const { data: membership } = await admin
        .from('organization_members')
        .select('role')
        .eq('organization_id', renewOrganizationId)
        .eq('user_id', user.id)
        .maybeSingle()
      if (!membership || membership.role !== 'owner') {
        return jsonResponse({ error: 'Só o Proprietário da empresa pode renovar o plano.' }, 403)
      }

      const { data: sub } = await admin
        .from('subscriptions')
        .select('id, organization_id, plan_id, billing_cycle, provider_customer_id, company_name, cpf_cnpj, billing_email, phone, current_period_end, renewal_mode')
        .eq('organization_id', renewOrganizationId)
        .maybeSingle()
      if (!sub) return jsonResponse({ error: 'Assinatura da empresa não encontrada.' }, 404)
      if (sub.billing_cycle !== 'yearly') {
        return jsonResponse({ error: 'A renovação por aqui é só para o plano anual.' }, 400)
      }
      targetSubscription = sub

      const { data: subPlan } = await admin.from('plans').select(planColumns).eq('id', sub.plan_id).maybeSingle()
      plan = subPlan
      // Plano antigo (fora de venda): renova no plano anual atual do mesmo nível.
      if (plan && !plan.active && plan.tier) {
        const { data: current } = await admin
          .from('plans')
          .select(planColumns)
          .eq('tier', plan.tier)
          .eq('billing_cycle', 'yearly')
          .eq('active', true)
          .maybeSingle()
        if (current) plan = current
      }

      const { data: org } = await admin.from('organizations').select('name, document').eq('id', renewOrganizationId).maybeSingle()
      companyName = sub.company_name || org?.name || companyName
      cpfCnpj = String(sub.cpf_cnpj || org?.document || cpfCnpj).replace(/\D/g, '')
      billingEmail = sub.billing_email || billingEmail
      phone = sub.phone || phone
    } else {
      const planId = str(body.planId)
      if (!planId) return jsonResponse({ error: 'Plano não informado.' }, 400)
      if (!companyName) return jsonResponse({ error: 'Informe o nome da empresa.' }, 400)
      if (cpfCnpj.length !== 14) return jsonResponse({ error: 'Informe um CNPJ válido com 14 dígitos.' }, 400)
      if (!str(body.acceptedContractVersion)) {
        return jsonResponse({ error: 'É preciso aceitar o Contrato de Licença de Uso para continuar.' }, 400)
      }

      // O checkout cria a primeira empresa do usuário.
      const { data: memberships, error: membershipsError } = await admin
        .from('organization_members')
        .select('organization_id')
        .eq('user_id', user.id)
        .limit(1)
      if (membershipsError) return jsonResponse({ error: 'Não foi possível validar sua conta.' }, 500)
      if (memberships && memberships.length > 0) {
        return jsonResponse({ error: 'Sua conta já possui acesso a uma empresa.' }, 409)
      }

      const { data: dbPlan, error: planError } = await admin
        .from('plans')
        .select(planColumns)
        .eq('id', planId)
        .eq('active', true)
        .maybeSingle()
      if (planError) {
        console.error('Erro ao buscar plano:', planError.message)
        return jsonResponse({ error: 'Não foi possível carregar o plano.' }, 500)
      }
      plan = dbPlan
    }

    if (!plan) return jsonResponse({ error: 'Plano indisponível.' }, 404)
    if (!billingEmail) return jsonResponse({ error: 'Informe um e-mail de cobrança.' }, 400)

    const billingCycle: 'monthly' | 'yearly' = plan.billing_cycle === 'yearly' ? 'yearly' : 'monthly'

    // ================= FORMA DE PAGAMENTO E VALOR (sempre do banco) =================
    let paymentOption: PaymentOption
    if (billingCycle === 'monthly') {
      if (requestedOption && requestedOption !== 'card_monthly') {
        return jsonResponse({ error: 'O plano mensal é cobrado só no cartão de crédito.' }, 400)
      }
      paymentOption = 'card_monthly'
    } else {
      paymentOption = requestedOption === 'card_12x' ? 'card_12x' : 'pix_yearly'
      if (requestedOption && !PAYMENT_OPTIONS.includes(requestedOption)) {
        return jsonResponse({ error: 'Forma de pagamento inválida.' }, 400)
      }
      if (requestedOption === 'card_monthly') {
        return jsonResponse({ error: 'No plano anual, escolha Pix à vista ou cartão em 12x.' }, 400)
      }
    }

    const installments = paymentOption === 'card_12x' ? Math.max(1, Number(plan.annual_card_installments || 12)) : 1
    const amount = roundMoney(
      Number(
        paymentOption === 'card_monthly'
          ? plan.base_price
          : paymentOption === 'card_12x'
            ? plan.annual_card_price ?? plan.annual_price
            : plan.annual_price,
      ),
    )
    if (!Number.isFinite(amount) || amount <= 0) {
      return jsonResponse({ error: 'O plano não possui valor válido para essa forma de pagamento.' }, 400)
    }

    // Na renovação o novo ano começa ao fim do período atual (ou hoje, se já venceu).
    const periodStart = (() => {
      if (!isRenewal || !targetSubscription?.current_period_end) return today
      const end = getBrazilDate(new Date(targetSubscription.current_period_end))
      return end > today ? end : today
    })()
    const periodEnd = addCycle(periodStart, billingCycle)

    // ================= SESSÃO DE CHECKOUT =================
    const openStatuses = ['pending', 'customer_created', 'subscription_created', 'awaiting_payment']
    let sessionQuery = admin
      .from('checkout_sessions')
      .select('*')
      .eq('user_id', user.id)
      .eq('plan_id', plan.id)
      .eq('payment_option', paymentOption)
      .eq('kind', isRenewal ? 'renewal' : 'new')
      .in('status', openStatuses)
      .order('created_at', { ascending: false })
      .limit(1)
    sessionQuery = isRenewal
      ? sessionQuery.eq('target_subscription_id', targetSubscription.id)
      : sessionQuery.eq('cpf_cnpj', cpfCnpj)
    const { data: existingSessions, error: existingError } = await sessionQuery
    if (existingError) console.error('Erro ao procurar checkout:', existingError.message)

    let checkoutSession: any = existingSessions?.[0] ?? null

    // Sessão aberta há mais de 2 dias: a cobrança pode ter expirado; começa de novo.
    if (checkoutSession && Date.now() - new Date(checkoutSession.created_at).getTime() > 2 * 86400000) {
      await admin.from('checkout_sessions').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', checkoutSession.id)
      checkoutSession = null
    }

    if (!checkoutSession) {
      const { data: created, error: sessionError } = await admin
        .from('checkout_sessions')
        .insert({
          user_id: user.id,
          plan_id: plan.id,
          company_name: companyName,
          cpf_cnpj: cpfCnpj,
          billing_email: billingEmail,
          phone: phone || null,
          amount,
          billing_cycle: billingCycle,
          payment_option: paymentOption,
          kind: isRenewal ? 'renewal' : 'new',
          target_subscription_id: isRenewal ? targetSubscription.id : null,
          organization_id: isRenewal ? renewOrganizationId : null,
          asaas_customer_id: isRenewal ? targetSubscription.provider_customer_id || null : null,
          status: 'pending',
        })
        .select()
        .single()
      if (sessionError || !created) {
        console.error('Erro ao criar checkout:', sessionError?.message)
        return jsonResponse({ error: 'Não foi possível iniciar o checkout.' }, 500)
      }
      checkoutSession = created
    }

    // Aceite do contrato (nova contratação). O asaas-webhook copia para a assinatura.
    if (!isRenewal) {
      const forwardedFor = req.headers.get('x-forwarded-for') || ''
      const { error: contractError } = await admin
        .from('checkout_sessions')
        .update({
          contract_version: str(body.acceptedContractVersion).slice(0, 20) || null,
          contract_accepted_at: new Date().toISOString(),
          contract_accepted_ip: forwardedFor.split(',')[0].trim() || null,
          promo_label: null,
          promo_price: null,
          promo_cycles: null,
          regular_price: amount,
          updated_at: new Date().toISOString(),
        })
        .eq('id', checkoutSession.id)
      if (contractError) console.error('Erro ao gravar aceite do contrato:', contractError.message)
    }

    const markSession = (fields: Record<string, unknown>) =>
      admin
        .from('checkout_sessions')
        .update({ ...fields, updated_at: new Date().toISOString() })
        .eq('id', checkoutSession.id)

    // ================= CLIENTE NO ASAAS =================
    let asaasCustomerId: string | null = checkoutSession.asaas_customer_id || null
    if (!asaasCustomerId) {
      const query =
        `/customers?cpfCnpj=${encodeURIComponent(cpfCnpj)}` +
        `&externalReference=${encodeURIComponent(user.id)}&limit=1`
      const searchResponse = await asaas(query, { method: 'GET' })
      const searchData = await readJson(searchResponse)
      if (!searchResponse.ok) {
        return jsonResponse({ error: 'Não foi possível consultar o cadastro de cobrança.' }, 502)
      }
      if (Array.isArray(searchData?.data) && searchData.data.length > 0) {
        asaasCustomerId = searchData.data[0].id
      } else {
        const payload: Record<string, unknown> = {
          name: companyName,
          cpfCnpj,
          email: billingEmail,
          externalReference: user.id,
        }
        if (phone) payload.mobilePhone = phone
        const createResponse = await asaas('/customers', { method: 'POST', body: JSON.stringify(payload) })
        const customerData = await readJson(createResponse)
        if (!createResponse.ok) {
          return jsonResponse({ error: getAsaasError(customerData, 'Não foi possível criar o cliente no Asaas.') }, 400)
        }
        asaasCustomerId = customerData?.id || null
      }
      if (!asaasCustomerId) return jsonResponse({ error: 'O Asaas não retornou o cliente.' }, 502)
      await markSession({ asaas_customer_id: asaasCustomerId, status: 'customer_created' })
    }

    // ================= COBRANÇA =================
    const planLabel = String(plan.name || 'NOX4').replace(/\s+(Mensal|Anual)$/i, '')
    let asaasSubscriptionId: string | null = checkoutSession.asaas_subscription_id || null
    let asaasPaymentId: string | null = checkoutSession.asaas_payment_id || null
    let asaasInstallmentId: string | null = checkoutSession.asaas_installment_id || null
    let payment: any = null

    // Assinatura recorrente nova contratação: mensal no cartão ou anual no Pix.
    const useSubscription = !isRenewal && (paymentOption === 'card_monthly' || paymentOption === 'pix_yearly')

    if (useSubscription && !asaasSubscriptionId) {
      const subscriptionPayload = {
        customer: asaasCustomerId,
        billingType: paymentOption === 'card_monthly' ? 'CREDIT_CARD' : 'PIX',
        value: amount,
        nextDueDate: today,
        cycle: billingCycle === 'monthly' ? 'MONTHLY' : 'YEARLY',
        description:
          billingCycle === 'monthly'
            ? `Assinatura mensal ${planLabel} (NOX4 CFO)`
            : `Assinatura anual ${planLabel} (NOX4 CFO)`,
        externalReference: checkoutSession.id,
      }
      const response = await asaas('/subscriptions', { method: 'POST', body: JSON.stringify(subscriptionPayload) })
      const data = await readJson(response)
      if (!response.ok) {
        return jsonResponse({ error: getAsaasError(data, 'Não foi possível criar a assinatura.') }, 400)
      }
      asaasSubscriptionId = data?.id || null
      if (!asaasSubscriptionId) return jsonResponse({ error: 'O Asaas não retornou a assinatura.' }, 502)
      await markSession({ asaas_subscription_id: asaasSubscriptionId, status: 'subscription_created' })
    }

    // Primeira cobrança da assinatura (o Asaas gera ao criar com vencimento hoje).
    if (useSubscription && !asaasPaymentId && asaasSubscriptionId) {
      for (let attempt = 0; attempt < 4 && !payment; attempt++) {
        if (attempt > 0) await sleep(800)
        const response = await asaas(`/subscriptions/${asaasSubscriptionId}/payments?limit=1&offset=0`, { method: 'GET' })
        const data = await readJson(response)
        if (response.ok && Array.isArray(data?.data) && data.data.length > 0) payment = data.data[0]
      }
      if (!payment?.id) {
        return jsonResponse({ error: 'A assinatura foi criada, mas a primeira cobrança ainda não apareceu. Tente de novo em instantes.' }, 502)
      }
      asaasPaymentId = payment.id
    }

    // Cobrança avulsa: anual 12x (nova ou renovação) ou renovação no Pix.
    if (!useSubscription && !asaasPaymentId) {
      const paymentPayload: Record<string, unknown> = {
        customer: asaasCustomerId,
        billingType: paymentOption === 'card_12x' ? 'CREDIT_CARD' : 'PIX',
        dueDate: today,
        description: isRenewal
          ? `Renovação anual ${planLabel} (NOX4 CFO) até ${periodEnd.split('-').reverse().join('/')}`
          : `Plano anual ${planLabel} (NOX4 CFO)`,
        externalReference: checkoutSession.id,
      }
      if (paymentOption === 'card_12x' && installments > 1) {
        paymentPayload.installmentCount = installments
        paymentPayload.totalValue = amount
      } else {
        paymentPayload.value = amount
      }
      const response = await asaas('/payments', { method: 'POST', body: JSON.stringify(paymentPayload) })
      const data = await readJson(response)
      if (!response.ok) {
        return jsonResponse({ error: getAsaasError(data, 'Não foi possível criar a cobrança.') }, 400)
      }
      payment = data
      asaasPaymentId = data?.id || null
      asaasInstallmentId = data?.installment || null
      if (!asaasPaymentId) return jsonResponse({ error: 'O Asaas não retornou a cobrança.' }, 502)
    }

    if (asaasPaymentId && !payment) {
      const response = await asaas(`/payments/${asaasPaymentId}`, { method: 'GET' })
      if (response.ok) payment = await readJson(response)
    }

    const invoiceUrl: string | null = payment?.invoiceUrl ?? checkoutSession.invoice_url ?? null

    if (
      asaasPaymentId !== checkoutSession.asaas_payment_id ||
      asaasInstallmentId !== (checkoutSession.asaas_installment_id || null) ||
      invoiceUrl !== (checkoutSession.invoice_url || null)
    ) {
      await markSession({
        asaas_payment_id: asaasPaymentId,
        asaas_installment_id: asaasInstallmentId,
        invoice_url: invoiceUrl,
        status: 'awaiting_payment',
      })
    }

    // ================= PIX =================
    let pix: Record<string, unknown> | null = null
    if (paymentOption === 'pix_yearly' && asaasPaymentId) {
      const pixResponse = await asaas(`/payments/${asaasPaymentId}/pixQrCode`, { method: 'GET' })
      if (pixResponse.ok) {
        const pixData = await readJson(pixResponse)
        pix = {
          encodedImage: pixData?.encodedImage ?? null,
          payload: pixData?.payload ?? null,
          expirationDate: pixData?.expirationDate ?? null,
        }
      }
    }

    // ================= RESPOSTA =================
    return jsonResponse({
      success: true,
      checkoutSessionId: checkoutSession.id,
      kind: isRenewal ? 'renewal' : 'new',
      billingCycle,
      paymentOption,
      plan: {
        id: plan.id,
        name: plan.name,
        monthlyPrice: Number(plan.base_price),
        annualPrice: plan.annual_price == null ? null : Number(plan.annual_price),
        annualCardPrice: plan.annual_card_price == null ? null : Number(plan.annual_card_price),
        unlimitedUsers: Boolean(plan.unlimited_users),
      },
      firstPayment: {
        amount: paymentOption === 'card_12x' ? roundMoney(amount / installments) : amount,
        totalAmount: amount,
        installments,
        dueDate: today,
        periodStart,
        periodEnd,
      },
      recurring:
        paymentOption === 'card_12x' || isRenewal
          ? null
          : { amount, nextDueDate: periodEnd, cycle: billingCycle === 'monthly' ? 'MONTHLY' : 'YEARLY' },
      customerId: asaasCustomerId,
      subscriptionId: asaasSubscriptionId,
      paymentId: asaasPaymentId,
      installmentId: asaasInstallmentId,
      paymentStatus: payment?.status ?? 'PENDING',
      invoiceUrl,
      status: 'awaiting_payment',
      pix,
      message:
        paymentOption === 'pix_yearly'
          ? 'Cobrança criada. Pague o Pix para liberar o acesso.'
          : 'Cobrança criada. Pague com o cartão na página segura do Asaas.',
    })
  } catch (error) {
    console.error('Erro inesperado em asaas-start-checkout:', error instanceof Error ? error.message : error)
    return jsonResponse({ success: false, error: 'Erro interno ao iniciar pagamento.' }, 500)
  }
})
