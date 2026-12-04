import {
  FORMAS_PAGAMENTO_UI,
  rotuloFormaPagamento,
  type FormaPagamentoUi,
} from '@/lib/receber-pagamento-desenvolvimento'
import { OPCOES_CONDICAO_PAGAMENTO } from '@/lib/orcamento-layout'
import { percentualDoPagamento, precoNaCondicao } from '@/lib/financeiro/condicoes-pagamento'

export type OrcamentoRecebimento = {
  id: string
  numero: string
  data: string
  validade: string
  status: string
  vendedorId: string
  clienteNome: string
  cnpj: string
  telefone: string
  email: string
  condicaoPagamento: string
  /** Condição cadastrada: nome e formas aceitas (vazio = orçamento antigo, aceita qualquer forma). */
  condicaoPagamentoNome?: string | null
  formasPagamento?: string[]
  /** Com condição cadastrada que aceita crédito: máximo de parcelas. */
  parcelasCredito?: number | null
  /** Parcelas no crédito previstas no orçamento. */
  parcelasEscolhidas?: number | null
  /** Total nas formas sem parcelas e no crédito por quantidade de parcelas (posição 0 = 1x). */
  totaisPagamento?: { geral: number; credito: number[] } | null
  /** Crédito do cliente (devoluções) disponível hoje. */
  creditoDisponivel?: number
  /** Crédito que o vendedor marcou no orçamento para usar. */
  creditoUsado?: number
  /** Crédito: acréscimo % por parcelas (posição 0 = 1x); outras formas: ajuste geral %. */
  acrescimoParcelas?: number[]
  ajusteGeralPercentual?: number
  /** % da condição gravado no orçamento (orçamento antigo usa só este). */
  ajusteCondicaoPercentual?: number
  descontoTotal: number
  valorFrete: number
  outrasDespesas: number
  total: number
  itens: Array<{
    id: string
    codigo: string
    descricao: string
    quantidade: number
    unidade: string
    precoUnitario: number
    percentualDesconto: number
  }>
  jaRecebido?: boolean
}

export type OrcamentoListaReceber = {
  id: string
  numero: string
  data: string
  clienteNome: string
  vendedorId: string
  condicaoPagamento: string
  condicaoPagamentoNome?: string | null
  total: number
  chamadoAtendente: boolean
  vendaChamadoId: string | null
}

export function rotuloCondicaoPagamento(valor: string) {
  if (!valor) return '—'
  const legados: Record<string, string> = { a_vista: 'À vista', '30_dias': '30 dias', '60_dias': '60 dias' }
  if (legados[valor]) return legados[valor]
  return OPCOES_CONDICAO_PAGAMENTO.find((item) => item.value === valor)?.label ?? valor
}

/**
 * Forma em que o caixa abre: a combinada no orçamento. Condição que é a própria forma
 * (cartão de crédito, boleto…) abre nela; "à vista" abre em dinheiro; condição cadastrada
 * abre na forma aceita (Pix, se aceito; senão a primeira). Prazo antigo (30 dias…) abre em Pix.
 */
export function formaPadraoDoOrcamento(condicao: string, formasAceitas: readonly string[] = []): FormaPagamentoUi {
  const valida = (f: string): f is FormaPagamentoUi => FORMAS_PAGAMENTO_UI.some((x) => x.valor === f)
  const aceitas = formasAceitas.filter(valida)
  const aceita = (f: FormaPagamentoUi) => !aceitas.length || aceitas.includes(f)
  if (valida(condicao) && aceita(condicao)) return condicao
  if (condicao === 'a_vista' && aceita('dinheiro')) return 'dinheiro'
  if (aceitas.length) return aceitas.includes('pix') ? 'pix' : aceitas[0]
  return 'pix'
}

export function formaConfirmavelNoTotem(condicao: string, formaEscolhida: FormaPagamentoUi) {
  void condicao
  if (formaEscolhida === 'dinheiro' || formaEscolhida === 'boleto') return false
  return true
}

/**
 * Valor a cobrar: com condição cadastrada, o crédito em N parcelas leva o acréscimo da tabela
 * e as outras formas o ajuste geral; orçamento antigo, o total gravado.
 */
export function totalNaForma(
  orcamento: Pick<OrcamentoRecebimento, 'total' | 'totaisPagamento'>,
  forma: string,
  parcelas: number | null | undefined
): number {
  const totais = orcamento.totaisPagamento
  if (!totais) return orcamento.total
  if (forma === 'cartao_credito') return totais.credito[(parcelas || 1) - 1] ?? totais.geral
  return totais.geral
}

/** % da condição na forma/parcelas escolhida (mesma regra do total cobrado). */
export function percentualNaForma(
  orcamento: Pick<OrcamentoRecebimento, 'totaisPagamento' | 'acrescimoParcelas' | 'ajusteGeralPercentual' | 'ajusteCondicaoPercentual'>,
  forma: string | null | undefined,
  parcelas: number | null | undefined
): number {
  if (!orcamento.totaisPagamento) return Number(orcamento.ajusteCondicaoPercentual) || 0
  return forma === 'cartao_credito'
    ? percentualDoPagamento(orcamento, forma, parcelas || 1)
    : percentualDoPagamento(orcamento, forma ?? null, null)
}

/** Itens com o % da condição embutido no preço unitário, como no orçamento. */
export function itensNaForma(
  orcamento: Pick<OrcamentoRecebimento, 'itens' | 'totaisPagamento' | 'acrescimoParcelas' | 'ajusteGeralPercentual' | 'ajusteCondicaoPercentual'>,
  forma: string | null | undefined,
  parcelas: number | null | undefined
): OrcamentoRecebimento['itens'] {
  const pct = percentualNaForma(orcamento, forma, parcelas)
  if (!pct) return orcamento.itens
  return orcamento.itens.map((item) => ({ ...item, precoUnitario: precoNaCondicao(item.precoUnitario, pct) }))
}

/** Parcelas que o crédito oferece: com condição, de 1x ao máximo dela; senão, as do cartão. */
export function parcelasOferecidas(
  orcamento: Pick<OrcamentoRecebimento, 'totaisPagamento'>,
  doCartao: ReadonlyArray<{ numeroParcelas: number }>
): Array<{ numeroParcelas: number }> {
  const credito = orcamento.totaisPagamento?.credito ?? []
  if (credito.length) return credito.map((_, i) => ({ numeroParcelas: i + 1 }))
  return [...doCartao]
}

export function formaEhCartao(forma: FormaPagamentoUi) {
  return forma === 'cartao_credito' || forma === 'cartao_debito'
}

export function formatarMoeda(valor: number) {
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function totalLinhaOrcamento(item: OrcamentoRecebimento['itens'][number]) {
  const preco4 = Math.round(item.precoUnitario * 10000)
  const liquido4 = Math.round((preco4 * (100 - item.percentualDesconto)) / 100)
  return (Math.round((liquido4 * item.quantidade) / 100) / 100)
}

export function rotuloFormaParaComprovante(forma: string | null | undefined) {
  return rotuloFormaPagamento(forma)
}

export type ModoBuscaTotem = 'numero' | 'documento'

export function soDigitosTotem(texto: string) {
  return texto.replace(/\D/g, '')
}

export function termoBuscaTotem(modo: ModoBuscaTotem, digitos: string): string | null {
  const limpo = soDigitosTotem(digitos)
  if (modo === 'numero') {
    if (limpo.length < 1 || limpo.length > 6) return null
    return `ORC-${limpo.padStart(6, '0')}`
  }
  if (limpo.length === 11 || limpo.length === 14) return limpo
  return null
}

/** Normaliza leitura de leitor de código ou teclado físico (Enter). */
export function termoBuscaLeitor(texto: string): string | null {
  const trimmed = texto.trim()
  if (!trimmed) return null

  const orc = /^ORC-(\d+)$/i.exec(trimmed)
  if (orc) {
    const seq = orc[1]!
    if (seq.length >= 1 && seq.length <= 6) return `ORC-${seq.padStart(6, '0')}`
    return trimmed.toUpperCase()
  }

  const digitos = soDigitosTotem(trimmed)
  if (digitos.length === 11 || digitos.length === 14) return digitos
  if (digitos.length >= 1 && digitos.length <= 6) return `ORC-${digitos.padStart(6, '0')}`
  return null
}

export function limiteDigitosTotem(modo: ModoBuscaTotem) {
  return modo === 'numero' ? 6 : 14
}

export function formatarVisorTotem(modo: ModoBuscaTotem, digitos: string): string {
  const limpo = soDigitosTotem(digitos)
  if (modo === 'numero') {
    return limpo ? `ORC-${limpo}` : 'ORC-'
  }
  if (limpo.length <= 11) {
    return limpo
      .replace(/^(\d{0,3})(\d{0,3})(\d{0,3})(\d{0,2}).*/, (_, a, b, c, d) => {
        let s = a
        if (b) s += `.${b}`
        if (c) s += `.${c}`
        if (d) s += `-${d}`
        return s
      })
      .replace(/\.$/, '')
  }
  return limpo
    .replace(/^(\d{0,2})(\d{0,3})(\d{0,3})(\d{0,4})(\d{0,2}).*/, (_, a, b, c, d, e) => {
      let s = a
      if (b) s += `.${b}`
      if (c) s += `.${c}`
      if (d) s += `/${d}`
      if (e) s += `-${e}`
      return s
    })
    .replace(/[./]$/, '')
}
