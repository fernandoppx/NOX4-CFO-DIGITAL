import { describe, expect, it } from 'vitest';
import { analyzeRows, detectColumns, parseCsv, parseDate, parseMoney, parseStatus, templateCsv } from '../clientImport';

const TODAY = '2026-12-10';
const existing: any[] = [
  { id: '1', company_id: 'c', name: 'Padaria Já Existe', document: '12.345.678/0001-95', email: '', phone: '', status: 'active', contract_start_date: '', created_at: '' },
  { id: '2', company_id: 'c', name: 'Sem Documento Ltda', document: '', email: '', phone: '', status: 'active', contract_start_date: '', created_at: '' },
];

describe('importação de clientes', () => {
  it('lê CSV com ; e aspas (padrão do Excel brasileiro)', () => {
    const m = parseCsv('\uFEFFNome;Mensalidade\r\n"Loja ""A""; filial";"1.234,56"\r\n\r\nLoja B;100\r\n');
    expect(m).toEqual([['Nome', 'Mensalidade'], ['Loja "A"; filial', '1.234,56'], ['Loja B', '100']]);
    expect(parseCsv('nome,email\nX,x@y.com')).toEqual([['nome', 'email'], ['X', 'x@y.com']]);
  });

  it('reconhece cabeçalhos com apelidos e acentos', () => {
    expect(detectColumns(['Razão Social', 'CNPJ', 'E-mail', 'WhatsApp', 'Início do contrato', 'Valor mensal', 'Status'])).toEqual({
      name: 0, document: 1, email: 2, phone: 3, contract_start_date: 4, mrr: 5, status: 6,
    });
  });

  it('converte valores, datas e situação', () => {
    expect(parseMoney('R$ 1.234,56')).toBe(1234.56);
    expect(parseMoney('1,234.56')).toBe(1234.56);
    expect(parseMoney('1.500')).toBe(1500);
    expect(parseMoney(99.9)).toBe(99.9);
    expect(parseMoney('')).toBe(0);
    expect(parseMoney('abc')).toBeNull();
    expect(parseDate('05/03/2026')).toBe('2026-03-05');
    expect(parseDate('2026-03-05')).toBe('2026-03-05');
    expect(parseDate(46086)).toBe('2026-03-05'); // série do Excel
    expect(parseDate(new Date(Date.UTC(2026, 2, 5)))).toBe('2026-03-05');
    expect(parseDate('31/02/2026')).toBeNull();
    expect(parseStatus('Ativo')).toBe('active');
    expect(parseStatus('Lead')).toBe('prospect');
    expect(parseStatus('Cancelado')).toBe('churned');
    expect(parseStatus('qualquer')).toBeNull();
  });

  it('classifica novos, duplicados e erros sem tocar nos existentes', () => {
    const matrix = [
      ['Relatório de clientes'],
      ['Nome', 'CPF/CNPJ', 'E-mail', 'Telefone', 'Mensalidade', 'Início', 'Situação'],
      ['Cliente Novo', '529.982.247-25', 'Novo@Exemplo.com', '12 99999-0000', '350,00', '01/02/2026', 'Ativo'],
      ['Padaria Já Existe', '12345678000195', '', '', '', '', ''],
      ['sem documento ltda', '', '', '', '', '', ''],
      ['Cliente Novo 2', '529.982.247-25', '', '', '', '', ''],
      ['', '111', 'ruim', '', '-5', '99/99/2026', 'talvez'],
      ['Cliente Exemplo Ltda', '', '', '', '', '', ''],
    ];
    const a = analyzeRows(matrix, existing, TODAY);
    expect(a.fatal).toBeUndefined();
    expect(a.rows.map((r) => r.kind)).toEqual(['new', 'duplicate', 'duplicate', 'duplicate', 'error', 'error']);
    const novo = a.rows[0].client;
    expect(novo).toMatchObject({ name: 'Cliente Novo', document: '529.982.247-25', email: 'novo@exemplo.com', phone: '(12) 99999-0000', mrr: 350, contract_start_date: '2026-02-01', status: 'active' });
    expect(a.rows[1].reason).toContain('já cadastrado');
    expect(a.rows[2].reason).toContain('nome já cadastrado');
    expect(a.rows[3].reason).toContain('repetido na planilha');
    expect(a.rows[4].reason).toContain('sem nome');
    expect(a.rows[4].reason).toContain('e-mail inválido');
    expect(a.rows[5].reason).toContain('exemplo');
    expect(a.rows[0].line).toBe(3);
  });

  it('sem coluna Nome: erro claro; data vazia usa hoje', () => {
    expect(analyzeRows([['CPF', 'Email'], ['1', 'a@b.c']], [], TODAY).fatal).toContain('Nome');
    const a = analyzeRows([['Nome'], ['Só o nome']], [], TODAY);
    expect(a.rows[0]).toMatchObject({ kind: 'new', client: { contract_start_date: TODAY, mrr: 0, status: 'active' } });
  });

  it('o modelo baixado é reconhecido pelo importador', () => {
    const a = analyzeRows(parseCsv(templateCsv()), [], TODAY);
    expect(Object.keys(a.columns).length).toBe(9);
  });
});
