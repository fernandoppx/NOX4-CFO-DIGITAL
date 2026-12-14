import { describe, it, expect, vi } from 'vitest';
import {
  parseOFX,
  parseCSVStatement,
  detectBankAccountMatch,
  parseBrazilianAmount,
  parseDateToISO,
} from '../statementParser';
import {
  maskCpfLgpd,
  maskCpfsInText,
  computeDeduplicationHash,
  findDuplicateMatchesForEntry,
  findStatementMatchForRow,
  getAssistantEntryCardState,
  isPendingCardStale,
  matchClassificationRule,
  expandInstallments,
  normalizePaymentMethod,
  validateAttachmentFile,
} from '../assistantUtils';
import {
  AssistantProposedEntry,
  BankAccount,
  ClassificationRule,
  CostCenter,
  Expense,
  ExpenseCategory,
  Revenue,
} from '../../types';
import {
  AI_OVERLOAD_USER_MESSAGE,
  AI_QUOTA_USER_MESSAGE,
  AiOverloadError,
  callGeminiWithResilience,
  isTransientAiError,
  preserveUserPrefixesInDescription,
  translateInternalCodes,
  sanitizeBankAccountId,
  sanitizeCategoryId,
  sanitizeCostCenterId,
} from '../../server/assistantService';
import {
  AI_OVERLOAD_CLIENT_MESSAGE,
  AI_QUOTA_CLIENT_MESSAGE,
  AI_TIMEOUT_CLIENT_MESSAGE,
  isNetworkErrorLike,
  sanitizeAiClientError,
} from '../assistantClient';

describe('Assistente de Lançamentos — Parsers, Reconciliação, Regras e Segurança LGPD', () => {
  describe('parseBrazilianAmount & parseDateToISO', () => {
    it('converte valores monetários brasileiros, americanos, negativos e com D/C', () => {
      expect(parseBrazilianAmount('R$ 1.250,50')).toBeCloseTo(1250.5, 2);
      expect(parseBrazilianAmount('-1.250,50')).toBeCloseTo(-1250.5, 2);
      expect(parseBrazilianAmount('350.00 D')).toBeCloseTo(-350, 2);
      expect(parseBrazilianAmount('(100,25)')).toBeCloseTo(-100.25, 2);
      expect(parseBrazilianAmount('1,234.56')).toBeCloseTo(1234.56, 2);
    });

    it('normaliza datas OFX, ISO e BR para YYYY-MM-DD', () => {
      expect(parseDateToISO('20260415120000[-3:BRT]')).toBe('2026-04-15');
      expect(parseDateToISO('2026-04-15')).toBe('2026-04-15');
      expect(parseDateToISO('15/04/2026')).toBe('2026-04-15');
      expect(parseDateToISO('05/11/26')).toBe('2026-11-05');
    });
  });

  describe('parseOFX', () => {
    it('interpreta OFX SGML e XML extraindo BANKID, BRANCHID, ACCTID, BALAMT, débitos, créditos e saldo inicial', () => {
      const ofxSgml = `
OFXHEADER:100
<OFX>
<BANKMSGSRSV1>
<STMTTRNRS>
<STMTRS>
<BANKACCTFROM>
<BANKID>341
<BRANCHID>0192
<ACCTID>44556-7
</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260410100000[-3:BRT]
<TRNAMT>-350.00
<FITID>2026041001
<NAME>META ADS
<MEMO>PAGAMENTO META ADS
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260411120000[-3:BRT]
<TRNAMT>5000.00
<FITID>2026041102
<NAME>PIX RECEBIDO
<MEMO>CLIENTE ALFA LTDA
</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>14650.00
</LEDGERBAL>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>`;

      const parsed = parseOFX(ofxSgml);
      expect(parsed.format).toBe('OFX');
      expect(parsed.detectedBankInfo?.bank).toBe('Itaú');
      expect(parsed.detectedBankInfo?.agency).toBe('0192');
      expect(parsed.detectedBankInfo?.accountNumber).toBe('44556-7');
      expect(parsed.transactions).toHaveLength(2);
      expect(parsed.transactions[0]).toMatchObject({
        date: '2026-04-10',
        amount: 350,
        direction: 'outflow',
        fitId: '2026041001',
      });
      expect(parsed.transactions[1]).toMatchObject({
        date: '2026-04-11',
        amount: 5000,
        direction: 'inflow',
      });
      expect(parsed.closingBalance).toBeCloseTo(14650, 2);
      // 14650 - (5000 - 350) = 10000
      expect(parsed.openingBalance).toBeCloseTo(10000, 2);

      const ofxXml = `
<OFX>
  <BANKACCTFROM><BANKID>260</BANKID><ACCTID>998811-0</ACCTID></BANKACCTFROM>
  <BANKTRANLIST>
    <STMTTRN>
      <TRNTYPE>DEBIT</TRNTYPE>
      <DTPOSTED>20260412</DTPOSTED>
      <TRNAMT>-120.50</TRNAMT>
      <NAME>AWS CLOUD</NAME>
    </STMTTRN>
  </BANKTRANLIST>
  <LEDGERBAL><BALAMT>8879.50</BALAMT></LEDGERBAL>
</OFX>`;
      const parsedXml = parseOFX(ofxXml);
      expect(parsedXml.detectedBankInfo?.bank).toBe('Nubank');
      expect(parsedXml.transactions).toHaveLength(1);
      expect(parsedXml.transactions[0].amount).toBeCloseTo(120.5, 2);
      expect(parsedXml.openingBalance).toBeCloseTo(9000, 2);
    });
  });

  describe('parseCSVStatement', () => {
    it('suporta delimitador ; com formato brasileiro e ignora linhas de SALDO ANTERIOR', () => {
      const csv = [
        'Data;Historico;Valor (R$);Saldo',
        '01/04/2026;SALDO ANTERIOR;10000,00;10.000,00',
        '02/04/2026;PAGAMENTO BOLETO ENERGIA;-1.250,50;8.749,50',
        '03/04/2026;PIX CLIENTE BETA;3.500,00;12.249,50',
      ].join('\n');

      const res = parseCSVStatement(csv);
      expect(res.format).toBe('CSV');
      expect(res.transactions).toHaveLength(2);
      expect(res.transactions[0]).toMatchObject({
        date: '2026-04-02',
        description: 'PAGAMENTO BOLETO ENERGIA',
        amount: 1250.5,
        direction: 'outflow',
      });
      expect(res.transactions[1]).toMatchObject({
        date: '2026-04-03',
        description: 'PIX CLIENTE BETA',
        amount: 3500,
        direction: 'inflow',
      });
      expect(res.closingBalance).toBeCloseTo(12249.5, 2);
      // 12249.50 - (3500 - 1250.50) = 10000
      expect(res.openingBalance).toBeCloseTo(10000, 2);
    });

    it('suporta delimitador , e colunas separadas de Crédito e Débito', () => {
      const csv = [
        'Data,Descrição,Crédito,Débito',
        '10/04/2026,"AWS Cloud, Inc",,450.75',
        '11/04/2026,Mensalidade SaaS,2100.00,',
      ].join('\n');

      const res = parseCSVStatement(csv);
      expect(res.transactions).toHaveLength(2);
      expect(res.transactions[0]).toMatchObject({
        date: '2026-04-10',
        description: 'AWS Cloud, Inc',
        amount: 450.75,
        direction: 'outflow',
      });
      expect(res.transactions[1]).toMatchObject({
        date: '2026-04-11',
        description: 'Mensalidade SaaS',
        amount: 2100,
        direction: 'inflow',
      });
    });
  });

  describe('detectBankAccountMatch', () => {
    const accounts: BankAccount[] = [
      {
        id: 'acc_1',
        company_id: 'comp_1',
        name: 'Itaú Principal',
        bank: 'Itaú',
        account_type: 'checking',
        account_number: '12345-6',
        opening_balance: 0,
        current_balance: 5000,
        active: true,
      },
      {
        id: 'acc_2',
        company_id: 'comp_1',
        name: 'Conta Cora',
        bank: 'Cora',
        account_type: 'checking',
        account_number: '99887-1',
        opening_balance: 0,
        current_balance: 2000,
        active: true,
      },
    ];

    it('identifica conta pelos últimos dígitos da conta e faz fallback pelo nome do banco', () => {
      const byDigits = detectBankAccountMatch(
        { bank: 'Banco', accountNumber: '000012345-6' },
        accounts
      );
      expect(byDigits?.id).toBe('acc_1');

      const byBank = detectBankAccountMatch(
        { bank: 'Cora SCD', accountNumber: '00000-0' },
        accounts
      );
      expect(byBank?.id).toBe('acc_2');
    });
  });

  describe('LGPD CPF masking', () => {
    it('mascara CPF de 11 dígitos e preserva CNPJ de 14 dígitos', () => {
      expect(maskCpfLgpd('123.456.789-01')).toBe('***.456.789-**');
      expect(maskCpfLgpd('12345678901')).toBe('***.456.789-**');
      expect(maskCpfLgpd('12345678000199')).toBe('12.345.678/0001-99');

      const scrubbed = maskCpfsInText(
        'PIX ENVIADO JOAO 123.456.789-01 e MARIA 98765432100 para CNPJ 12345678000199'
      );
      expect(scrubbed).toContain('***.456.789-**');
      expect(scrubbed).toContain('***.654.321-**');
      expect(scrubbed).toContain('12345678000199');
    });
  });

  describe('Deduplicação e Conciliação', () => {
    const existingExpenses: Expense[] = [
      {
        id: 'exp_paid',
        company_id: 'comp_1',
        category_id: 'cat_mkt',
        supplier: 'Meta Platforms',
        description: 'Meta Ads Campanha Abril',
        competence_date: '2026-04-10',
        due_date: '2026-04-10',
        paid_date: '2026-04-10',
        amount: 350,
        status: 'paid',
        conta_bancaria_id: 'acc_1',
        hash_deduplicacao: computeDeduplicationHash('comp_1', 'acc_1', '2026-04-10', 350, 'Meta Ads Campanha Abril'),
        created_at: '2026-04-10T10:00:00Z',
      },
      {
        id: 'exp_open',
        company_id: 'comp_1',
        category_id: 'cat_infra',
        supplier: 'AWS',
        description: 'Fatura AWS Cloud',
        competence_date: '2026-04-01',
        due_date: '2026-04-15',
        amount: 820,
        status: 'pending',
        created_at: '2026-04-01T10:00:00Z',
      },
    ];

    const existingRevenues: Revenue[] = [
      {
        id: 'rev_open',
        company_id: 'comp_1',
        category_id: 'cat_srv',
        description: 'Mensalidade Cliente Alfa',
        competence_date: '2026-04-01',
        due_date: '2026-04-14',
        gross_amount: 2500,
        tax_amount: 0,
        net_amount: 2500,
        status: 'pending',
        created_at: '2026-04-01T10:00:00Z',
      },
    ];

    it('detecta duplicidade em ±2 dias ou pelo hash exato', () => {
      const matchSimilar = findDuplicateMatchesForEntry(
        {
          kind: 'expense',
          amount: 350,
          date: '2026-04-11',
          supplierOrClient: 'Meta',
          description: 'Anúncio Meta Ads',
        },
        existingExpenses,
        existingRevenues
      );
      expect(matchSimilar?.existingId).toBe('exp_paid');

      const matchByHash = findDuplicateMatchesForEntry(
        {
          kind: 'expense',
          amount: 350,
          date: '2026-04-25',
          description: 'Outro nome',
          hash_deduplicacao: existingExpenses[0].hash_deduplicacao,
        },
        existingExpenses,
        existingRevenues
      );
      expect(matchByHash?.existingId).toBe('exp_paid');
    });

    it('concilia linha de extrato como já pago ou título em aberto para dar baixa (±3 dias)', () => {
      const settledMatch = findStatementMatchForRow(
        {
          date: '2026-04-12',
          amount: 350,
          direction: 'outflow',
          hash_deduplicacao: 'different_hash',
          bankAccountId: 'acc_1',
        },
        existingExpenses,
        existingRevenues
      );
      expect(settledMatch.matched).toBe(true);
      expect(settledMatch.isSettled).toBe(true);
      expect(settledMatch.id).toBe('exp_paid');

      const openExpenseMatch = findStatementMatchForRow(
        {
          date: '2026-04-16',
          amount: 820,
          direction: 'outflow',
          hash_deduplicacao: 'other_hash',
          bankAccountId: 'acc_1',
        },
        existingExpenses,
        existingRevenues
      );
      expect(openExpenseMatch.matched).toBe(true);
      expect(openExpenseMatch.isPending).toBe(true);
      expect(openExpenseMatch.id).toBe('exp_open');

      const openRevenueMatch = findStatementMatchForRow(
        {
          date: '2026-04-15',
          amount: 2500,
          direction: 'inflow',
          hash_deduplicacao: 'rev_hash',
          bankAccountId: 'acc_1',
        },
        existingExpenses,
        existingRevenues
      );
      expect(openRevenueMatch.matched).toBe(true);
      expect(openRevenueMatch.type).toBe('revenue');
      expect(openRevenueMatch.isPending).toBe(true);
    });
  });

  describe('Regras aprendidas, Parcelamento, Formas de Pagamento e Validação de Anexos', () => {
    it('prioriza a regra de classificação mais específica/longa', () => {
      const rules: ClassificationRule[] = [
        { id: 'r1', company_id: 'c1', padrao: 'uber', tipo: 'expense', category_id: 'cat_transp' },
        { id: 'r2', company_id: 'c1', padrao: 'uber eats', tipo: 'expense', category_id: 'cat_refeicao' },
      ];

      const matched = matchClassificationRule('PAGAMENTO UBER EATS SAO PAULO', rules, 'expense');
      expect(matched?.id).toBe('r2');
      expect(matched?.category_id).toBe('cat_refeicao');
    });

    it('expande compras parceladas (6x de 800) em 6 lançamentos mensais futuros pendentes', () => {
      const base: AssistantProposedEntry = {
        tempId: 'tmp_1',
        kind: 'expense',
        description: 'Notebook Dell',
        supplier: 'Dell',
        category_id: 'cat_equip',
        amount: 800,
        cost_nature: 'FIXED',
        payment_method: 'credit_card',
        competence_date: '2026-01-31',
        due_date: '2026-01-31',
        status: 'pending',
        origem: 'assistente_texto',
      };

      const expanded = expandInstallments(base, 6, 'comp_1');
      expect(expanded).toHaveLength(6);
      expect(expanded[0].description).toBe('Notebook Dell (1/6)');
      expect(expanded[0].due_date).toBe('2026-01-31');
      // Fevereiro 2026 tem 28 dias -> ajusta para 28/02
      expect(expanded[1].due_date).toBe('2026-02-28');
      expect(expanded[5].description).toBe('Notebook Dell (6/6)');
      expect(expanded[5].due_date).toBe('2026-06-30');
      expect(expanded.every((e) => e.status === 'pending' && !e.paid_date)).toBe(true);
    });

    it('normaliza formas de pagamento padronizadas e valida limites de anexo (10 MB)', () => {
      expect(normalizePaymentMethod('PIX')).toBe('pix');
      expect(normalizePaymentMethod('Cartão de crédito')).toBe('credit_card');
      expect(normalizePaymentMethod('Débito automático')).toBe('auto_debit');
      expect(normalizePaymentMethod('Transferência TED')).toBe('wire_transfer');

      const validPdf = new File(['%PDF-1.4'], 'comprovante.pdf', { type: 'application/pdf' });
      expect(validateAttachmentFile(validPdf, 'receipt')).toEqual({
        valid: true,
        detectedFormat: 'PDF',
      });

      const invalidOfxReceipt = new File(['OFX'], 'extrato.ofx', { type: 'text/plain' });
      expect(validateAttachmentFile(invalidOfxReceipt, 'receipt').valid).toBe(false);

      const validOfxStatement = new File(['OFX'], 'extrato.ofx', { type: 'application/x-ofx' });
      expect(validateAttachmentFile(validOfxStatement, 'statement')).toEqual({
        valid: true,
        detectedFormat: 'OFX',
      });

      const oversized = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'grande.png', {
        type: 'image/png',
      });
      expect(validateAttachmentFile(oversized, 'receipt').valid).toBe(false);
    });
  });

  describe('Resiliência da IA e Preservação de Prefixos na Descrição', () => {
    it('preserva prefixos e códigos digitados pelo usuário na descrição sugerida', () => {
      expect(
        preserveUserPrefixesInDescription(
          'TESTE CLAUDE paguei 350 de freelancer de edição',
          'Freelancer de edição'
        )
      ).toBe('TESTE CLAUDE - Freelancer de edição');

      expect(
        preserveUserPrefixesInDescription(
          'Paguei NF-402 de hospedagem AWS',
          'Hospedagem AWS'
        )
      ).toBe('NF-402 - Hospedagem AWS');

      expect(
        preserveUserPrefixesInDescription(
          'TESTE CLAUDE paguei 350 de freelancer',
          'TESTE CLAUDE - Freelancer de edição'
        )
      ).toBe('TESTE CLAUDE - Freelancer de edição');
    });

    it('não transforma respostas de confirmação em prefixo da descrição', () => {
      expect(preserveUserPrefixesInDescription('CONFIRMO', 'GASOLINA')).toBe('GASOLINA');
      expect(preserveUserPrefixesInDescription('DÉBITO', 'Gasolina')).toBe('Gasolina');
      expect(preserveUserPrefixesInDescription('sim, pode lançar', 'Gasolina')).toBe('Gasolina');
    });

    it('não trata como código as palavras de uma mensagem toda em maiúsculas', () => {
      expect(preserveUserPrefixesInDescription('40 REAIS GASOLINA HOJE', 'Gasolina')).toBe('Gasolina');
      expect(preserveUserPrefixesInDescription('PAGUEI 120 NF-998 ENERGIA', 'Energia')).toBe('NF-998 - Energia');
    });

    it('traduz códigos internos em inglês no texto mostrado ao usuário', () => {
      expect(translateInternalCodes('status pago, pagamento via unspecified.')).toBe(
        'status pago, forma de pagamento não informada.'
      );
      expect(translateInternalCodes('Forma: credit_card')).toBe('Forma: cartão de crédito');
    });

    it('detecta erros transitórios (503, 429, timeout, high demand) para retry e fallback', () => {
      expect(isTransientAiError({ status: 503, message: 'high demand' })).toBe(true);
      expect(isTransientAiError({ status: 429 })).toBe(true);
      expect(isTransientAiError(new Error('AI_TIMEOUT_30S timeout'))).toBe(true);
      expect(isTransientAiError(new Error('Invalid category_id UUID'))).toBe(false);
      expect(AI_OVERLOAD_USER_MESSAGE).toBe(
        'A IA está sobrecarregada agora. Tente novamente em alguns segundos.'
      );
    });

    it('sanitiza JSON bruto e erros de sobrecarga para mensagem amigável retryable no cliente', () => {
      const rawJsonErr = sanitizeAiClientError(
        503,
        '{"error":{"code":503,"message":"This model is currently experiencing high demand"}}',
        'Erro genérico'
      );
      expect(rawJsonErr.message).toBe(AI_OVERLOAD_CLIENT_MESSAGE);
      expect(rawJsonErr.retryable).toBe(true);

      const opaqueJson = sanitizeAiClientError(
        400,
        '{"detail":"stacktrace internal"}',
        'Não foi possível processar.'
      );
      expect(opaqueJson.message).toBe('Não foi possível processar.');
      expect(opaqueJson.message.startsWith('{')).toBe(false);
    });
  });

  describe('Sanitização estrita de Categoria, Centro de Resultado e Conta Bancária', () => {
    const expenseCategories: ExpenseCategory[] = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        company_id: 'comp_1',
        name: 'Assinaturas & Softwares',
        group: 'administrative',
        type: 'fixed',
        active: true,
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        company_id: 'comp_1',
        name: 'Alimentação & Refeições',
        group: 'commercial',
        type: 'variable',
        active: true,
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        company_id: 'comp_1',
        name: 'Transporte & Deslocamento',
        group: 'operational',
        type: 'variable',
        active: true,
      },
    ];

    const costCenters: CostCenter[] = [
      {
        id: 'cc-1',
        company_id: 'comp_1',
        name: 'Administrativo',
        type: 'administrative',
        code: 'ADM',
        active: true,
      },
      {
        id: 'cc-2',
        company_id: 'comp_1',
        name: 'Comercial',
        type: 'commercial',
        code: 'COM',
        active: true,
      },
    ];

    const twoBanks: BankAccount[] = [
      {
        id: 'bank-1',
        company_id: 'comp_1',
        name: 'Itaú Principal',
        bank: 'Itaú',
        account_type: 'checking',
        account_number: '1111-1',
        opening_balance: 0,
        current_balance: 1000,
        active: true,
      },
      {
        id: 'bank-2',
        company_id: 'comp_1',
        name: 'Nubank PJ',
        bank: 'Nubank',
        account_type: 'checking',
        account_number: '2222-2',
        opening_balance: 0,
        current_balance: 2000,
        active: true,
      },
    ];

    it('casa categoria por category_name sem acento/maiúsculas quando UUID é inválido', () => {
      const res = sanitizeCategoryId({
        proposedId: 'invalid-uuid-from-ai',
        proposedName: 'alimentacao & refeicoes',
        kind: 'expense',
        expenseCategories,
        revenueCategories: [],
        rules: [],
        textForRule: 'almoço com cliente',
      });
      expect(res.categoryId).toBe('22222222-2222-4222-8222-222222222222');
      expect(res.matchedByName).toBe(true);
    });

    it('NÃO faz fallback silencioso para validList[0] quando UUID e nome não casam (retorna vazio)', () => {
      const res = sanitizeCategoryId({
        proposedId: 'uuid-inexistente',
        proposedName: 'Categoria Inventada Pela IA',
        kind: 'expense',
        expenseCategories,
        revenueCategories: [],
        rules: [],
        textForRule: 'uber 32',
      });
      expect(res.categoryId).toBe('');
    });

    it('deixa cost_center_id e conta_bancaria_id vazios quando inválidos (exceto 1 única conta ativa)', () => {
      expect(
        sanitizeCostCenterId({
          proposedId: 'cc-invalido',
          costCenters,
        })
      ).toBeUndefined();

      expect(
        sanitizeBankAccountId({
          proposedId: 'bank-invalido',
          bankAccounts: twoBanks,
        })
      ).toBeUndefined();

      expect(
        sanitizeBankAccountId({
          proposedId: 'bank-invalido',
          bankAccounts: [twoBanks[0], { ...twoBanks[1], active: false }],
        })
      ).toBe('bank-1');
    });
  });

  describe('Estado persistente dos cards e pendências antigas (> 7 dias)', () => {
    it('resolve corretamente pendente, lancado, descartado, desfeito e compatibilidade legada', () => {
      expect(getAssistantEntryCardState({})).toBe('pendente');
      expect(getAssistantEntryCardState({ card_state: 'pendente' })).toBe('pendente');
      expect(getAssistantEntryCardState({ confirmed_id: 'exp-uuid-1' })).toBe('lancado');
      expect(getAssistantEntryCardState({ card_state: 'lancado', confirmed_id: 'exp-uuid-1' })).toBe('lancado');
      expect(getAssistantEntryCardState({ discarded: true })).toBe('descartado');
      expect(getAssistantEntryCardState({ card_state: 'descartado' })).toBe('descartado');
      expect(getAssistantEntryCardState({ card_state: 'desfeito' })).toBe('desfeito');
      expect(getAssistantEntryCardState({ card_state: 'desfeito', confirmed_id: 'old' })).toBe('desfeito');
    });

    it('marca como pendente antigo apenas cards pendentes com mais de 7 dias', () => {
      const now = new Date('2026-04-20T12:00:00Z').getTime();
      const eightDaysAgo = new Date(now - 8 * 24 * 60 * 60 * 1000).toISOString();
      const sixDaysAgo = new Date(now - 6 * 24 * 60 * 60 * 1000).toISOString();

      expect(isPendingCardStale({ card_state: 'pendente' }, eightDaysAgo, now)).toBe(true);
      expect(isPendingCardStale({ card_state: 'pendente' }, sixDaysAgo, now)).toBe(false);
      expect(isPendingCardStale({ card_state: 'lancado', confirmed_id: 'exp-1' }, eightDaysAgo, now)).toBe(false);
      expect(isPendingCardStale({ card_state: 'descartado', discarded: true }, eightDaysAgo, now)).toBe(false);
      expect(isPendingCardStale({ card_state: 'desfeito' }, eightDaysAgo, now)).toBe(false);
    });
  });

  describe('Fallback GEMINI_FALLBACK_MODEL e tratamento de erros 401/403/500/timeout/rede', () => {
    it('tenta GEMINI_FALLBACK_MODEL após falhas do modelo principal e registra modelos falhos no AiOverloadError', async () => {
      const prevFallback = process.env.GEMINI_FALLBACK_MODEL;
      process.env.GEMINI_FALLBACK_MODEL = 'gemini-3.1-flash-lite';
      const calledModels: string[] = [];

      const fakeAi = {
        models: {
          generateContent: vi.fn(async ({ model }: { model: string }) => {
            calledModels.push(model);
            const err: any = new Error('503 model overloaded');
            err.status = 503;
            throw err;
          }),
        },
      } as any;

      let caught: any = null;
      try {
        await callGeminiWithResilience({
          ai: fakeAi,
          primaryModel: 'gemini-4-hydrogen',
          contents: 'teste',
          retryDelaysMs: [1, 1],
          fallbackRetryDelaysMs: [1],
        });
      } catch (err) {
        caught = err;
      } finally {
        if (prevFallback === undefined) delete process.env.GEMINI_FALLBACK_MODEL;
        else process.env.GEMINI_FALLBACK_MODEL = prevFallback;
      }

      expect(caught).toBeInstanceOf(AiOverloadError);
      expect(calledModels).toEqual([
        'gemini-4-hydrogen',
        'gemini-4-hydrogen',
        'gemini-4-hydrogen',
        'gemini-3.1-flash-lite',
        'gemini-3.1-flash-lite',
      ]);
      expect((caught as AiOverloadError).failedModels).toEqual([
        'gemini-4-hydrogen',
        'gemini-3.1-flash-lite',
      ]);
    });

    it('retorna sucesso via GEMINI_FALLBACK_MODEL quando principal falha com 503', async () => {
      const prevFallback = process.env.GEMINI_FALLBACK_MODEL;
      process.env.GEMINI_FALLBACK_MODEL = 'gemini-3.1-flash-lite';
      let usedMeta: any = null;

      const fakeAi = {
        models: {
          generateContent: vi.fn(async ({ model }: { model: string }) => {
            if (model === 'gemini-4-hydrogen') {
              const err: any = new Error('503 high demand');
              err.status = 503;
              throw err;
            }
            return { text: '{"ok":true}' };
          }),
        },
      } as any;

      try {
        const res = await callGeminiWithResilience({
          ai: fakeAi,
          primaryModel: 'gemini-4-hydrogen',
          contents: 'teste',
          retryDelaysMs: [1, 1],
          fallbackRetryDelaysMs: [1],
          onModelUsed: (meta) => {
            usedMeta = meta;
          },
        });
        expect(res.text).toBe('{"ok":true}');
        expect(usedMeta).toEqual({ model: 'gemini-3.1-flash-lite', tier: 'fallback' });
      } finally {
        if (prevFallback === undefined) delete process.env.GEMINI_FALLBACK_MODEL;
        else process.env.GEMINI_FALLBACK_MODEL = prevFallback;
      }
    });

    it('mapeia corretamente 401, 403, 500, timeout, overload e erro de rede para mensagens amigáveis', () => {
      const err401 = sanitizeAiClientError(401, '', 'Fallback');
      expect(err401.retryable).toBe(false);
      expect(err401.message).toContain('sessão expirou');

      const err403 = sanitizeAiClientError(403, 'Acesso negado ao visualizador', 'Fallback');
      expect(err403.retryable).toBe(false);
      expect(err403.message).toBe('Acesso negado ao visualizador');

      const err500 = sanitizeAiClientError(500, '<html><body>500 Error</body></html>', 'Erro interno no servidor.');
      expect(err500.retryable).toBe(false);
      expect(err500.message).toBe('Erro interno no servidor.');

      const errTimeout = sanitizeAiClientError(504, '', 'Fallback');
      expect(errTimeout.retryable).toBe(true);
      expect(errTimeout.message).toBe(AI_TIMEOUT_CLIENT_MESSAGE);

      const errOverload = sanitizeAiClientError(503, AI_OVERLOAD_CLIENT_MESSAGE, 'Fallback');
      expect(errOverload.retryable).toBe(true);
      expect(errOverload.message).toBe(AI_OVERLOAD_CLIENT_MESSAGE);

      expect(isNetworkErrorLike(new TypeError('Failed to fetch'))).toBe(true);
      expect(isNetworkErrorLike(new Error('Normal validation error'))).toBe(false);
    });

    it('diferencia AI_OVERLOAD (429+503 mistos) de AI_QUOTA (todos 429) e limita espera de 429 a <= 3s', async () => {
      const prevFallback = process.env.GEMINI_FALLBACK_MODEL;
      process.env.GEMINI_FALLBACK_MODEL = 'gemini-3.1-flash-lite';

      // Caso 1: Principal retorna 429 e 503, fallback retorna 503 => AI_OVERLOAD
      let callCount = 0;
      const mixedAi = {
        models: {
          generateContent: vi.fn(async () => {
            callCount++;
            if (callCount === 1) {
              const err429: any = new Error('429 RESOURCE_EXHAUSTED quota exceeded');
              err429.status = 429;
              throw err429;
            }
            const err503: any = new Error('503 high demand');
            err503.status = 503;
            throw err503;
          }),
        },
      } as any;

      let mixedErr: any = null;
      try {
        await callGeminiWithResilience({
          ai: mixedAi,
          primaryModel: 'gemini-4-hydrogen',
          contents: 'teste',
          retryDelaysMs: [1, 1],
          fallbackRetryDelaysMs: [1],
        });
      } catch (err) {
        mixedErr = err;
      }

      expect(mixedErr).toBeInstanceOf(AiOverloadError);
      expect((mixedErr as AiOverloadError).code).toBe('AI_OVERLOAD');
      expect((mixedErr as AiOverloadError).message).toBe(AI_OVERLOAD_USER_MESSAGE);

      // Caso 2: Todos os erros são 429 => AI_QUOTA e espera entre tentativas <= 3000ms
      const quotaAi = {
        models: {
          generateContent: vi.fn(async () => {
            const err429: any = new Error('429 RESOURCE_EXHAUSTED quota exceeded');
            err429.status = 429;
            throw err429;
          }),
        },
      } as any;

      const recordedSleepDelays: number[] = [];
      const origSetTimeout = globalThis.setTimeout;
      const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
        fn: any,
        ms?: number,
        ...args: any[]
      ) => {
        if (typeof ms === 'number' && ms !== 30000) {
          recordedSleepDelays.push(ms);
        }
        return origSetTimeout(fn, 0, ...args);
      }) as any);

      let quotaErr: any = null;
      try {
        await callGeminiWithResilience({
          ai: quotaAi,
          primaryModel: 'gemini-4-hydrogen',
          contents: 'teste',
          retryDelaysMs: [4000, 9000],
          fallbackRetryDelaysMs: [5000],
        });
      } catch (err) {
        quotaErr = err;
      } finally {
        setTimeoutSpy.mockRestore();
        if (prevFallback === undefined) delete process.env.GEMINI_FALLBACK_MODEL;
        else process.env.GEMINI_FALLBACK_MODEL = prevFallback;
      }

      expect(quotaErr).toBeInstanceOf(AiOverloadError);
      expect((quotaErr as AiOverloadError).code).toBe('AI_QUOTA');
      expect((quotaErr as AiOverloadError).message).toBe(AI_QUOTA_USER_MESSAGE);
      expect(recordedSleepDelays.length).toBeGreaterThan(0);
      expect(recordedSleepDelays.every((d) => d <= 3000)).toBe(true);

      // Caso 3: Cliente trata explicitamente code AI_OVERLOAD e AI_QUOTA como retryable
      const clientOverload = sanitizeAiClientError(
        503,
        AI_OVERLOAD_CLIENT_MESSAGE,
        'Erro genérico',
        'AI_OVERLOAD'
      );
      expect(clientOverload.code).toBe('AI_OVERLOAD');
      expect(clientOverload.retryable).toBe(true);
      expect(clientOverload.message).toBe(AI_OVERLOAD_CLIENT_MESSAGE);

      const clientQuota = sanitizeAiClientError(
        503,
        AI_QUOTA_CLIENT_MESSAGE,
        'Erro genérico',
        'AI_QUOTA'
      );
      expect(clientQuota.code).toBe('AI_QUOTA');
      expect(clientQuota.retryable).toBe(true);
      expect(clientQuota.message).toBe(AI_QUOTA_CLIENT_MESSAGE);
    });
  });
});

describe('provedor Claude (conversão do formato Gemini)', () => {
  it('converte schema do Gemini em JSON Schema com nullable', async () => {
    const { geminiSchemaToJsonSchema } = await import('../../server/assistantService');
    const out = geminiSchemaToJsonSchema({
      type: 'OBJECT',
      properties: {
        reply: { type: 'STRING' },
        amount: { type: 'NUMBER', nullable: true },
        items: { type: 'ARRAY', items: { type: 'OBJECT', properties: { idx: { type: 'INTEGER' } }, required: ['idx'] } },
      },
      required: ['reply'],
    });
    expect(out.type).toBe('object');
    expect(out.properties.amount.type).toEqual(['number', 'null']);
    expect(out.properties.items.items.properties.idx.type).toBe('integer');
    expect(out.required).toEqual(['reply']);
  });

  it('converte contents (histórico, imagem e PDF) em messages alternadas', async () => {
    const { geminiContentsToClaudeMessages } = await import('../../server/assistantService');
    const msgs = geminiContentsToClaudeMessages([
      { role: 'model', parts: [{ text: 'olá' }] },
      { role: 'user', parts: [{ text: 'a' }] },
      { role: 'user', parts: [{ inlineData: { mimeType: 'image/png', data: 'AAA' } }, { inlineData: { mimeType: 'application/pdf', data: 'BBB' } }] },
      { role: 'model', parts: [{ text: 'ok' }] },
    ]);
    expect(msgs.map((m: any) => m.role)).toEqual(['user', 'assistant']);
    expect(msgs[0].content.map((b: any) => b.type)).toEqual(['text', 'image', 'document']);
    expect(geminiContentsToClaudeMessages('só texto')).toEqual([{ role: 'user', content: [{ type: 'text', text: 'só texto' }] }]);
  });
});

describe('cadeia de modelos Claude (Haiku -> Sonnet -> Gemini)', () => {
  const okClaude = (model: string, input: any) =>
    new Response(
      JSON.stringify({
        model,
        stop_reason: 'tool_use',
        usage: { input_tokens: 10, output_tokens: 5 },
        content: [{ type: 'tool_use', name: 'responder', input }],
      }),
      { status: 200 }
    );
  const schemaConfig = { responseSchema: { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' } } } };

  const withEnv = async (env: Record<string, string | undefined>, fn: () => Promise<void>) => {
    const saved: Record<string, string | undefined> = {};
    for (const k of Object.keys(env)) {
      saved[k] = process.env[k];
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
    try {
      await fn();
    } finally {
      for (const k of Object.keys(saved)) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
      vi.unstubAllGlobals();
    }
  };

  it('usa o Haiku como padrão e o Sonnet como reserva quando não há secrets', async () => {
    await withEnv({ CLAUDE_MODEL: undefined, CLAUDE_FALLBACK_MODEL: undefined }, async () => {
      const { claudeModelName, claudeFallbackModelName } = await import('../../server/assistantService');
      expect(claudeModelName()).toBe('claude-haiku-5-5');
      expect(claudeFallbackModelName()).toBe('claude-sonnet-5-5');
    });
  });

  it('lê os modelos dos secrets e permite desligar a reserva', async () => {
    await withEnv({ CLAUDE_MODEL: 'modelo-x', CLAUDE_FALLBACK_MODEL: 'none' }, async () => {
      const { claudeModelName, claudeFallbackModelName } = await import('../../server/assistantService');
      expect(claudeModelName()).toBe('modelo-x');
      expect(claudeFallbackModelName()).toBeNull();
    });
  });

  it('cai no Sonnet quando o Haiku devolve a leitura incompleta', async () => {
    await withEnv({ ANTHROPIC_API_KEY: 'k', CLAUDE_MODEL: undefined, CLAUDE_FALLBACK_MODEL: undefined }, async () => {
      const calls: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init: any) => {
          const model = JSON.parse(init.body).model;
          calls.push(model);
          if (model === 'claude-haiku-5-5') {
            return new Response(
              JSON.stringify({ model, stop_reason: 'max_tokens', usage: {}, content: [{ type: 'text', text: '...' }] }),
              { status: 200 }
            );
          }
          return okClaude(model, { ok: true });
        })
      );
      const { callGeminiWithResilience } = await import('../../server/assistantService');
      let used: any = null;
      const res: any = await callGeminiWithResilience({
        ai: null as any,
        contents: 'oi',
        config: schemaConfig,
        onModelUsed: (m) => (used = m),
      });
      expect(JSON.parse(res.text)).toEqual({ ok: true });
      expect(calls).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
      expect(used).toEqual({ model: 'claude-sonnet-5-5', tier: 'fallback' });
    });
  });

  it('não tenta o Sonnet quando a chave é inválida (401)', async () => {
    await withEnv({ ANTHROPIC_API_KEY: 'k', CLAUDE_MODEL: undefined, CLAUDE_FALLBACK_MODEL: undefined }, async () => {
      const calls: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init: any) => {
          calls.push(JSON.parse(init.body).model);
          return new Response('{"error":"invalid x-api-key"}', { status: 401 });
        })
      );
      const { callGeminiWithResilience } = await import('../../server/assistantService');
      await expect(
        callGeminiWithResilience({ ai: null as any, contents: 'oi', config: schemaConfig })
      ).rejects.toBeTruthy();
      expect(calls).toEqual(['claude-haiku-5-5']);
    });
  });

  it('usa só o Haiku quando ele responde', async () => {
    await withEnv({ ANTHROPIC_API_KEY: 'k', CLAUDE_MODEL: undefined, CLAUDE_FALLBACK_MODEL: undefined }, async () => {
      const calls: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init: any) => {
          const model = JSON.parse(init.body).model;
          calls.push(model);
          return okClaude(model, { ok: true });
        })
      );
      const { callGeminiWithResilience } = await import('../../server/assistantService');
      await callGeminiWithResilience({ ai: null as any, contents: 'oi', config: schemaConfig });
      expect(calls).toEqual(['claude-haiku-5-5']);
    });
  });
});
