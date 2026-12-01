import express from 'express';
import path from 'path';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import {
  AI_OVERLOAD_USER_MESSAGE,
  AI_QUOTA_USER_MESSAGE,
  AiOverloadError,
  authenticateAndLoadOrgContext,
  authenticateCfoAiSession,
  callGeminiWithResilience,
  getAIClient,
  handleInterpretReceipt,
  handleInterpretStatement,
  handleInterpretText,
  isQuotaRateLimitError,
  isTransientAiError,
} from './src/server/assistantService';

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '20mb' }));

function sendSanitizedAiError(res: express.Response, error: any, fallbackMessage: string) {
  if (error instanceof AiOverloadError || isTransientAiError(error)) {
    const isQuota =
      error instanceof AiOverloadError
        ? error.code === 'AI_QUOTA'
        : isQuotaRateLimitError(error);
    const code = isQuota ? 'AI_QUOTA' : 'AI_OVERLOAD';
    const message = isQuota ? AI_QUOTA_USER_MESSAGE : AI_OVERLOAD_USER_MESSAGE;

    if (error instanceof AiOverloadError && error.failedModels.length > 0) {
      console.error(
        `[Assistant AI] Resposta 503 (${code}) enviada ao cliente. Modelos com falha: ${error.failedModels.join(', ')}`
      );
    }
    return res.status(503).json({
      code,
      error: message,
    });
  }

  const rawMsg = typeof error?.message === 'string' ? error.message.trim() : '';
  const looksOpaque =
    rawMsg.startsWith('{') || rawMsg.startsWith('[') || rawMsg.startsWith('<');
  return res.status(500).json({
    error: rawMsg && !looksOpaque ? rawMsg : fallbackMessage,
  });
}

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Assistente de Lançamentos - Fase 1: Texto Livre
app.post('/api/assistant/interpret-text', async (req, res) => {
  try {
    const { companyId, message, history, todayDate } = req.body || {};
    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'Mensagem é obrigatória.' });
    }

    const authResult = await authenticateAndLoadOrgContext(req.headers.authorization, companyId);
    if (!('context' in authResult)) {
      return res.status(authResult.status).json({ error: authResult.error });
    }

    const result = await handleInterpretText({
      ctx: authResult.context,
      message: message.trim(),
      history: Array.isArray(history) ? history : [],
      todayDate,
    });

    res.json(result);
  } catch (error: any) {
    console.error('Erro em /api/assistant/interpret-text:', error);
    return sendSanitizedAiError(res, error, 'Erro ao interpretar lançamento pelo assistente.');
  }
});

// Assistente de Lançamentos - Fase 2: Comprovante (Foto ou PDF)
app.post('/api/assistant/interpret-receipt', async (req, res) => {
  try {
    const { companyId, fileBase64, mimeType, fileName, fileSize, anexoUrl, caption, todayDate } =
      req.body || {};

    const authResult = await authenticateAndLoadOrgContext(req.headers.authorization, companyId);
    if (!('context' in authResult)) {
      return res.status(authResult.status).json({ error: authResult.error });
    }

    const result = await handleInterpretReceipt({
      ctx: authResult.context,
      fileBase64,
      mimeType: mimeType || 'application/octet-stream',
      fileName: fileName || 'comprovante',
      fileSize: Number(fileSize || 0),
      anexoUrl: anexoUrl || null,
      caption,
      todayDate,
    });

    res.json(result);
  } catch (error: any) {
    console.error('Erro em /api/assistant/interpret-receipt:', error);
    return sendSanitizedAiError(res, error, 'Erro ao ler comprovante no assistente.');
  }
});

// Assistente de Lançamentos - Fase 3: Extrato Bancário (OFX/CSV/PDF)
app.post('/api/assistant/interpret-statement', async (req, res) => {
  try {
    const {
      companyId,
      fileFormat,
      bankAccountId,
      parsedTransactions,
      fileBase64,
      fileSize,
      openingBalance,
      closingBalance,
    } = req.body || {};

    if (!fileFormat || !['OFX', 'CSV', 'PDF'].includes(fileFormat)) {
      return res.status(400).json({ error: 'Formato de extrato inválido (use OFX, CSV ou PDF).' });
    }

    const authResult = await authenticateAndLoadOrgContext(req.headers.authorization, companyId);
    if (!('context' in authResult)) {
      return res.status(authResult.status).json({ error: authResult.error });
    }

    const result = await handleInterpretStatement({
      ctx: authResult.context,
      fileFormat,
      bankAccountId: bankAccountId || '',
      parsedTransactions,
      fileBase64,
      fileSize: Number(fileSize || 0),
      openingBalance,
      closingBalance,
    });

    res.json(result);
  } catch (error: any) {
    console.error('Erro em /api/assistant/interpret-statement:', error);
    return sendSanitizedAiError(res, error, 'Erro ao processar extrato bancário.');
  }
});

// CFO AI Chat endpoint (protegido por sessão e papel)
app.post('/api/cfo-ai/chat', async (req, res) => {
  try {
    const { message, history, financialContext, companyId: bodyCompanyId } = req.body || {};
    const companyId =
      bodyCompanyId ||
      financialContext?.company_id ||
      financialContext?.currentDRE?.company_id;

    const authResult = await authenticateCfoAiSession(req.headers.authorization, companyId);
    if (!('userId' in authResult)) {
      return res.status(authResult.status).json({ error: authResult.error });
    }

    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'Mensagem é obrigatória.' });
    }

    const systemPrompt = `Você é o "CFO Digital" da NOX4 Aceleradora de Resultados (Aceleradora de Negócios Fitness & Marketing Digital) e do ecossistema financeiro.

DIRETRIZES CRÍTICAS & OBRIGATÓRIAS:
1. NÃO REALIZE CÁLCULOS FINANCEIROS ARBITRÁRIOS OU ALUCINADOS. Todos os números oficiais (DRE, Fluxo de Caixa, Margens, Ponto de Equilíbrio, CAC, LTV, Runway, Folha, Despesas) já foram calculados de forma 100% determinística pelo backend e estão fornecidos abaixo no bloco de contexto financeiro estruturado.
2. TODA resposta com análise numérica DEVE citar os valores exatos fornecidos no contexto.
3. Se o usuário perguntar "Por que meu lucro caiu?", explique detalhadamente a variação comparativa com o período anterior detalhando: Receita, Folha, Custos de Serviços, Despesas Comerciais e Administrativas.
4. Se o usuário perguntar sobre simulações (ex: "Quanto preciso faturar para ter R$ 50 mil de lucro?"), utilize a fórmula clássica: Faturamento Necessário = (Custos Fixos + Lucro Desejado) / Margem de Contribuição %, aplicando os valores exatos de Margem de Contribuição e Custos Fixos fornecidos no contexto.
5. Se não houver dados suficientes para responder a uma pergunta específica, declare com clareza e elegância que não há lançamentos registrados para aquele parâmetro.
6. Mantenha tom executivo, confiante, estratégico, objetivo e embasado em dados, no estilo de um Diretor Financeiro (CFO) de alto nível. Responda em Português do Brasil com formatação clara em Markdown (tópicos, negrito, valores em R$).

DADOS FINANCEIROS OFICIAIS CALCULADOS DETERMINISTICAMENTE:
${JSON.stringify(financialContext || {}, null, 2)}
`;

    const client = getAIClient();

    const contents: any[] = [];
    if (history && Array.isArray(history)) {
      history.slice(-6).forEach((h: { role: string; content: string }) => {
        if (h?.content) {
          contents.push({
            role: h.role === 'user' ? 'user' : 'model',
            parts: [{ text: String(h.content) }],
          });
        }
      });
    }
    contents.push({
      role: 'user',
      parts: [{ text: message }],
    });

    const response = await callGeminiWithResilience({
      ai: client,
      primaryModel: 'gemini-4-hydrogen',
      contents,
      config: {
        systemInstruction: systemPrompt,
      },
    });

    const responseText = response.text || 'Não foi possível gerar a análise no momento.';
    res.json({ reply: responseText });
  } catch (error: any) {
    console.error('Error in /api/cfo-ai/chat:', error);
    return sendSanitizedAiError(res, error, 'Erro ao processar análise do CFO IA.');
  }
});

// CFO AI Proactive Monthly Diagnostic (protegido por sessão e papel)
app.post('/api/cfo-ai/insights', async (req, res) => {
  try {
    const { financialContext, companyId: bodyCompanyId } = req.body || {};
    const companyId =
      bodyCompanyId ||
      financialContext?.company_id ||
      financialContext?.currentDRE?.company_id;

    const authResult = await authenticateCfoAiSession(req.headers.authorization, companyId);
    if (!('userId' in authResult)) {
      return res.status(authResult.status).json({ error: authResult.error });
    }

    const prompt = `Analise os dados financeiros determinísticos da empresa e gere um relatório de Diagnóstico Executivo Mensal estruturado com:
1. Síntese Geral da Saúde Financeira (Lucro Líquido, Margem Líquida, Runway e Ponto de Equilíbrio).
2. 3 Principais Pontos de Atenção ou Riscos (Queda de margem, concentração de receitas, despesas em alta).
3. 3 Recomendações Estratégicas de Alto Impacto para o próximo mês (otimização de CAC, revisão de custos fixos, precificação).

DADOS FINANCEIROS CALCULADOS:
${JSON.stringify(financialContext || {}, null, 2)}
`;

    const client = getAIClient();
    const response = await callGeminiWithResilience({
      ai: client,
      primaryModel: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction:
          'Você é o CFO Digital executivo. Seja direto, cirúrgico e utilize estritamente os números fornecidos. Responda em Português com formatação Markdown executiva.',
      },
    });

    res.json({ insight: response.text });
  } catch (error: any) {
    console.error('Error in /api/cfo-ai/insights:', error);
    return sendSanitizedAiError(res, error, 'Erro ao gerar insights proativos do CFO IA.');
  }
});

// Vite & Static Asset Handling
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NOX4 Financial ERP Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
