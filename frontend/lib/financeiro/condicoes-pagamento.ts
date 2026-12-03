/**
 * Condições de pagamento (Configurações › Financeiro › Condições de Pagamento).
 *
 * Cada condição tem uma forma (a mesma lista que o recebimento e o totem entendem), os prazos
 * do boleto ou o número de parcelas do cartão de crédito, e um ajuste no total: acréscimo
 * (positivo) ou desconto (negativo), em %. O orçamento escolhe uma condição cadastrada.
 */

export const FORMAS_PAGAMENTO = [
  { valor: 'dinheiro', rotulo: 'Dinheiro' },
  { valor: 'pix', rotulo: 'Pix' },
  { valor: 'boleto', rotulo: 'Boleto' },
  { valor: 'cartao_debito', rotulo: 'Cartão de Débito' },
  { valor: 'cartao_credito', rotulo: 'Cartão de Crédito' },
] as const

export type FormaPagamento = (typeof FORMAS_PAGAMENTO)[number]['valor']

export type CondicaoPagamento = {
  id: string
  /** Ex.: "Boleto 30/60/90", "Pix à vista (5% de desconto)". */
  nome: string
  /** Formas de pagamento aceitas nesta condição (uma ou mais). */
  formas: FormaPagamento[]
  /** Boleto (quando aceito): dias de cada vencimento, contados da venda (ex.: [30, 60, 90]). */
  prazos: number[]
  /** Cartão de crédito (quando aceito): número máximo de parcelas. */
  parcelasMax: number | null
  /** Ajuste no total, em %: positivo = acréscimo, negativo = desconto. */
  ajustePercentual: number
  ativa: boolean
}

export const rotuloForma = (f: string) => FORMAS_PAGAMENTO.find((x) => x.valor === f)?.rotulo ?? f
export const rotuloFormas = (formas: readonly string[]) => formas.map(rotuloForma).join(', ')

/** Condições iniciais (sem ajuste): o sistema começa como era antes do cadastro. */
export const CONDICOES_PADRAO: CondicaoPagamento[] = [
  { id: 'cond-dinheiro', nome: 'Dinheiro', formas: ['dinheiro'], prazos: [], parcelasMax: null, ajustePercentual: 0, ativa: true },
  { id: 'cond-pix', nome: 'Pix', formas: ['pix'], prazos: [], parcelasMax: null, ajustePercentual: 0, ativa: true },
  { id: 'cond-debito', nome: 'Cartão de Débito', formas: ['cartao_debito'], prazos: [], parcelasMax: null, ajustePercentual: 0, ativa: true },
  { id: 'cond-credito-1x', nome: 'Cartão de Crédito 1x', formas: ['cartao_credito'], prazos: [], parcelasMax: 1, ajustePercentual: 0, ativa: true },
  { id: 'cond-boleto-30', nome: 'Boleto 30 dias', formas: ['boleto'], prazos: [30], parcelasMax: null, ajustePercentual: 0, ativa: true },
]

/** "30/60/90" → [30, 60, 90]; texto inválido → null. */
export function lerPrazos(texto: string): number[] | null {
  const limpo = texto.trim()
  if (!limpo) return []
  if (!/^\d+(\s*\/\s*\d+)*$/.test(limpo)) return null
  return limpo.split('/').map((p) => Number(p.trim()))
}

/** Condição como estava gravada antes de aceitar várias formas (uma forma e "parcelas"). */
type CondicaoAntiga = Partial<CondicaoPagamento> & { forma?: string; parcelas?: number | null }

/** Limpa o que veio da tela ou do banco (aceita também o formato antigo, de uma forma só). */
export function limparCondicao(c: CondicaoAntiga, id: string): CondicaoPagamento {
  const pedidas: unknown[] = Array.isArray(c.formas) ? c.formas : c.forma ? [c.forma] : []
  // Na ordem da lista de formas, sem repetir e sem forma desconhecida.
  const formas = FORMAS_PAGAMENTO.map((f) => f.valor).filter((f) => pedidas.includes(f)) as FormaPagamento[]
  const aceitaBoleto = formas.includes('boleto')
  const aceitaCredito = formas.includes('cartao_credito')
  return {
    id,
    nome: String(c.nome ?? '').trim().slice(0, 60),
    formas,
    prazos: aceitaBoleto && Array.isArray(c.prazos) ? c.prazos.map((p) => Math.floor(Number(p))).slice(0, 24) : [],
    parcelasMax: aceitaCredito ? Math.floor(Number(c.parcelasMax ?? c.parcelas)) || null : null,
    ajustePercentual: Math.round((Number(c.ajustePercentual) || 0) * 100) / 100,
    ativa: c.ativa !== false,
  }
}

export function validarCondicao(c: CondicaoPagamento, outras: readonly CondicaoPagamento[] = []): string {
  if (!c.nome) return 'Dê um nome à condição (ex.: Boleto 30/60/90).'
  if (outras.some((o) => o.id !== c.id && o.nome.trim().toLowerCase() === c.nome.trim().toLowerCase())) return `Já existe uma condição chamada “${c.nome}”.`
  if (!c.formas.length) return 'Marque pelo menos uma forma de pagamento aceita.'
  if (c.formas.includes('boleto')) {
    if (!c.prazos.length) return 'Boleto: informe os prazos em dias (ex.: 30/60/90).'
    if (c.prazos.some((p) => !Number.isInteger(p) || p < 0 || p > 720)) return 'Boleto: cada prazo entre 0 e 720 dias.'
    if (c.prazos.some((p, i) => i > 0 && p <= c.prazos[i - 1])) return 'Boleto: os prazos precisam ser crescentes (ex.: 30/60/90).'
  }
  if (c.formas.includes('cartao_credito') && !(c.parcelasMax && c.parcelasMax >= 1 && c.parcelasMax <= 24)) {
    return 'Cartão de crédito: o prazo (máximo de parcelas) deve ser de 1 a 24.'
  }
  if (!Number.isFinite(c.ajustePercentual) || c.ajustePercentual < -50 || c.ajustePercentual > 50) return 'Acréscimo/desconto entre −50% e +50%.'
  return ''
}

/** Resumo da condição, ex.: "Pix, Boleto · boleto 30/60/90 dias · desconto de 3%". */
export function descreverCondicao(c: Pick<CondicaoPagamento, 'formas' | 'prazos' | 'parcelasMax' | 'ajustePercentual'>): string {
  const partes: string[] = [c.formas.length ? rotuloFormas(c.formas) : 'Nenhuma forma marcada']
  if (c.formas.includes('boleto') && c.prazos.length) partes.push(`boleto ${c.prazos.join('/')} dias`)
  if (c.formas.includes('cartao_credito') && c.parcelasMax) partes.push(`crédito em até ${c.parcelasMax}x`)
  if (c.ajustePercentual > 0) partes.push(`acréscimo de ${c.ajustePercentual.toLocaleString('pt-BR')}%`)
  if (c.ajustePercentual < 0) partes.push(`desconto de ${Math.abs(c.ajustePercentual).toLocaleString('pt-BR')}%`)
  return partes.join(' · ')
}

/**
 * Recebimento: a forma escolhida é aceita pela condição do orçamento? Orçamento sem condição
 * cadastrada (antigo) aceita qualquer forma. Devolve a mensagem de recusa ou ''.
 */
export function recusaFormaNaoAceita(formasAceitas: readonly string[] | null | undefined, forma: string): string {
  if (!formasAceitas?.length || formasAceitas.includes(forma)) return ''
  return `${rotuloForma(forma)} não é aceito na condição deste orçamento. Formas aceitas: ${rotuloFormas(formasAceitas)}.`
}

type OrcamentoComCondicao ={ condicaoPagamento: string; condicaoPagamentoId?: string | null }

/** Valor do campo "Condição de pagamento" do orçamento: o id da condição ou, nos orçamentos antigos, "forma:<forma>". */
export function valorCondicaoNoSelect(o: OrcamentoComCondicao): string {
  if (o.condicaoPagamentoId) return o.condicaoPagamentoId
  return o.condicaoPagamento ? `forma:${o.condicaoPagamento}` : ''
}

/**
 * Opções do campo "Condição de pagamento" do orçamento: as condições ativas, mais a que o
 * orçamento já tem quando ela foi inativada/excluída, ou a forma antiga (orçamento de antes do cadastro).
 */
export function opcoesCondicaoOrcamento(condicoes: readonly CondicaoPagamento[], o: OrcamentoComCondicao): Array<{ value: string; label: string }> {
  const opcoes = condicoes.filter((c) => c.ativa).map((c) => ({ value: c.id, label: c.nome }))
  const atual = valorCondicaoNoSelect(o)
  if (!atual || opcoes.some((op) => op.value === atual)) return opcoes
  if (o.condicaoPagamentoId) {
    const salva = condicoes.find((c) => c.id === o.condicaoPagamentoId)
    return [...opcoes, { value: atual, label: `${salva?.nome ?? rotuloForma(o.condicaoPagamento)} (inativa)` }]
  }
  return [...opcoes, { value: atual, label: `${rotuloForma(o.condicaoPagamento)} (anterior — escolha uma condição cadastrada)` }]
}

/** Valor do ajuste da condição sobre o valor dos produtos (já com os descontos dos itens). */
export function valorAjusteCondicao(valorProdutos: number, ajustePercentual: number | null | undefined): number {
  const pct = Number(ajustePercentual) || 0
  if (!pct) return 0
  return Math.round(valorProdutos * pct) / 100
}
