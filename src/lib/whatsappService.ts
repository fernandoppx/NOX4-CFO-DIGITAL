// Vinculação do WhatsApp do NOX4 (app). Fala com o Supabase só por funções que
// conferem a sessão (auth.uid()); o número completo nunca volta para o navegador.
import { supabase } from './supabase';

export interface WhatsappLinkCode {
  code: string;
  expiresAt: string;
}

export interface WhatsappLinkedNumber {
  id: string;
  maskedNumber: string;
  createdAt: string;
  lastMessageAt: string | null;
}

const message = (error: any, fallback: string) => {
  const raw = String(error?.message || '').trim();
  return raw && !raw.startsWith('{') && raw.length < 200 ? raw : fallback;
};

/** A empresa está liberada para o WhatsApp? (definido pelo System Admin) */
export async function isWhatsappEnabledForCompany(organizationId: string): Promise<boolean | null> {
  const { data, error } = await supabase.rpc('whatsapp_empresa_habilitada', { p_organization_id: organizationId });
  if (error) return null;
  return Boolean(data);
}

export async function generateWhatsappLinkCode(
  organizationId: string
): Promise<{ data: WhatsappLinkCode | null; error: string | null }> {
  const { data, error } = await supabase.rpc('whatsapp_gerar_codigo_vinculo', { p_organization_id: organizationId });
  if (error) return { data: null, error: message(error, 'Não foi possível gerar o código.') };
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.codigo) return { data: null, error: 'Não foi possível gerar o código.' };
  return { data: { code: String(row.codigo), expiresAt: String(row.expira_em) }, error: null };
}

export async function listMyWhatsappLinks(
  organizationId: string
): Promise<{ data: WhatsappLinkedNumber[]; error: string | null }> {
  const { data, error } = await supabase.rpc('whatsapp_meus_vinculos', { p_organization_id: organizationId });
  if (error) return { data: [], error: message(error, 'Não foi possível carregar os números vinculados.') };
  return {
    data: ((data as any[]) || []).map((r) => ({
      id: r.id,
      maskedNumber: r.numero_mascarado,
      createdAt: r.created_at,
      lastMessageAt: r.last_message_at ?? null,
    })),
    error: null,
  };
}

export async function unlinkWhatsapp(linkId: string): Promise<{ error: string | null }> {
  const { error } = await supabase.rpc('whatsapp_desvincular', { p_vinculo_id: linkId });
  return { error: error ? message(error, 'Não foi possível desvincular.') : null };
}
