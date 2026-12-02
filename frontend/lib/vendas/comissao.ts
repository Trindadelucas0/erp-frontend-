/**
 * Comissão de vendas (Configurações › Vendas › Comissão de Vendas).
 *
 * Várias regras, cada uma para alguns (ou todos os) vendedores e alguns (ou todos os)
 * produtos. Cada item vendido usa a regra mais específica: regra do produto ganha da regra
 * de todos os produtos, e regra do vendedor ganha da regra de todos os vendedores.
 * A comissão pode ser um percentual fixo ou faixas progressivas sobre o total da regra no
 * período (como o IR: cada parte do valor paga o percentual da sua faixa).
 *
 * Produto sem "Gera comissão" no cadastro NUNCA gera comissão, mesmo que esteja numa regra.
 * A base é o valor dos itens (sem frete), dos pedidos pagos ou de todos os fechados, menos
 * as devoluções.
 */

export type FaixaComissaoVenda = { ate: number | null; percentual: number }

export type RegraComissaoVenda = {
  tipo: 'percentual' | 'faixas'
  percentual: number
  faixas: FaixaComissaoVenda[]
}

export type RegraComissaoNomeada = RegraComissaoVenda & {
  id: string
  nome: string
  /** Vazio = todos os vendedores. */
  vendedorIds: string[]
  /** Vazio = todos os produtos (que geram comissão). */
  produtoIds: string[]
}

/** Formato antigo (uma regra geral + exceções por vendedor): só lido para converter. */
type ExcecaoVendedorAntiga = RegraComissaoVenda & { vendedorId: string }

export type ConfigComissaoVendas = {
  ativo: boolean
  /** 'pago': só entra pedido pago pelo cliente; 'fechado': entra quando o pedido é fechado. */
  momento: 'pago' | 'fechado'
  regras: RegraComissaoNomeada[]
  /** Desconta da base o valor das devoluções do período. */
  descontarDevolucoes: boolean
  /** Item vendido com desconto acima deste percentual paga a comissão reduzida. */
  descontoLimite: number | null
  percentualComDescontoAlto: number | null
  observacoes: string
  atualizadoEm?: string
  atualizadoPor?: string
}

export const REGRA_GERAL_PADRAO: RegraComissaoNomeada = {
  id: 'geral',
  nome: 'Regra geral',
  vendedorIds: [],
  produtoIds: [],
  tipo: 'percentual',
  percentual: 2,
  faixas: [],
}

export const CONFIG_COMISSAO_PADRAO: ConfigComissaoVendas = {
  ativo: true,
  momento: 'pago',
  regras: [REGRA_GERAL_PADRAO],
  descontarDevolucoes: true,
  descontoLimite: null,
  percentualComDescontoAlto: null,
  observacoes: '',
}

function regraLimpa(r: Partial<RegraComissaoNomeada>, i: number): RegraComissaoNomeada {
  return {
    id: String(r.id || `regra-${i + 1}`),
    nome: String(r.nome ?? '').slice(0, 80),
    vendedorIds: Array.isArray(r.vendedorIds) ? r.vendedorIds.map(String) : [],
    produtoIds: Array.isArray(r.produtoIds) ? r.produtoIds.map(String) : [],
    tipo: r.tipo === 'faixas' ? 'faixas' : 'percentual',
    percentual: Number(r.percentual) || 0,
    faixas: Array.isArray(r.faixas) ? r.faixas : [],
  }
}

/** Completa a configuração salva e converte o formato antigo (regra geral + exceções). */
export function completarConfigComissao(parcial: (Partial<ConfigComissaoVendas> & { regraGeral?: RegraComissaoVenda; excecoes?: ExcecaoVendedorAntiga[] }) | null | undefined): ConfigComissaoVendas {
  const p = parcial ?? {}
  let regras: RegraComissaoNomeada[]
  if (Array.isArray(p.regras)) {
    regras = p.regras.map(regraLimpa)
  } else if (p.regraGeral || p.excecoes) {
    regras = [
      { ...REGRA_GERAL_PADRAO, ...(p.regraGeral ?? {}), id: 'geral', nome: 'Regra geral', vendedorIds: [], produtoIds: [] },
      ...(p.excecoes ?? []).map((e, i) => ({ ...regraLimpa(e, i), id: `vendedor-${e.vendedorId || i}`, nome: 'Regra do vendedor', vendedorIds: e.vendedorId ? [e.vendedorId] : [] })),
    ]
  } else {
    regras = [REGRA_GERAL_PADRAO]
  }
  return {
    ativo: p.ativo ?? CONFIG_COMISSAO_PADRAO.ativo,
    momento: p.momento === 'fechado' ? 'fechado' : 'pago',
    regras,
    descontarDevolucoes: p.descontarDevolucoes ?? CONFIG_COMISSAO_PADRAO.descontarDevolucoes,
    descontoLimite: p.descontoLimite ?? null,
    percentualComDescontoAlto: p.percentualComDescontoAlto ?? null,
    observacoes: p.observacoes ?? '',
    ...(p.atualizadoEm ? { atualizadoEm: p.atualizadoEm, atualizadoPor: p.atualizadoPor } : {}),
  }
}

function validarRegra(r: RegraComissaoVenda, onde: string): string {
  if (r.tipo === 'percentual') {
    if (!Number.isFinite(r.percentual) || r.percentual < 0 || r.percentual > 50) return `${onde}: percentual entre 0 e 50%.`
    return ''
  }
  if (!r.faixas.length) return `${onde}: cadastre pelo menos uma faixa.`
  let anterior = 0
  for (const [i, f] of r.faixas.entries()) {
    if (!Number.isFinite(f.percentual) || f.percentual < 0 || f.percentual > 50) return `${onde}, faixa ${i + 1}: percentual entre 0 e 50%.`
    const ultima = i === r.faixas.length - 1
    if (f.ate == null && !ultima) return `${onde}: só a última faixa pode ficar sem limite.`
    if (f.ate != null && f.ate <= anterior) return `${onde}, faixa ${i + 1}: o limite precisa ser maior que o da faixa anterior.`
    if (f.ate != null) anterior = f.ate
  }
  if (r.faixas[r.faixas.length - 1].ate != null) return `${onde}: deixe a última faixa sem limite ("acima de").`
  return ''
}

const chaveAlvo = (r: RegraComissaoNomeada) => `${[...r.vendedorIds].sort().join(',')}|${[...r.produtoIds].sort().join(',')}`

export function validarConfigComissao(c: ConfigComissaoVendas): string {
  if (!c.regras.length) return 'Cadastre pelo menos uma regra de comissão.'
  const alvos = new Map<string, string>()
  for (const [i, r] of c.regras.entries()) {
    const nome = r.nome.trim() || `Regra ${i + 1}`
    if (!r.nome.trim()) return `Dê um nome à regra ${i + 1}.`
    const erro = validarRegra(r, nome)
    if (erro) return erro
    const alvo = chaveAlvo(r)
    if (alvos.has(alvo)) return `As regras “${alvos.get(alvo)}” e “${nome}” valem para os mesmos vendedores e produtos: junte ou diferencie as duas.`
    alvos.set(alvo, nome)
  }
  if ((c.descontoLimite == null) !== (c.percentualComDescontoAlto == null)) {
    return 'Para reduzir a comissão com desconto alto, informe o desconto limite e o percentual reduzido.'
  }
  if (c.descontoLimite != null && (c.descontoLimite <= 0 || c.descontoLimite >= 100)) return 'Desconto limite entre 0 e 100%.'
  if (c.percentualComDescontoAlto != null && (c.percentualComDescontoAlto < 0 || c.percentualComDescontoAlto > 50)) {
    return 'Comissão reduzida entre 0 e 50%.'
  }
  return ''
}

/**
 * Regra que vale para o item: a mais específica entre as que servem para o vendedor e o produto
 * (produto específico pesa mais que vendedor específico). Empate: a primeira da lista.
 */
export function regraDoItem(c: Pick<ConfigComissaoVendas, 'regras'>, vendedorId: string, produtoId: string | null | undefined): RegraComissaoNomeada | null {
  let melhor: RegraComissaoNomeada | null = null
  let pontos = -1
  for (const r of c.regras) {
    const vendedorOk = !r.vendedorIds.length || r.vendedorIds.includes(vendedorId)
    const produtoOk = !r.produtoIds.length || (!!produtoId && r.produtoIds.includes(produtoId))
    if (!vendedorOk || !produtoOk) continue
    const p = (r.produtoIds.length ? 2 : 0) + (r.vendedorIds.length ? 1 : 0)
    if (p > pontos) {
      melhor = r
      pontos = p
    }
  }
  return melhor
}

const arred = (v: number) => Math.round(v * 100) / 100

/** Comissão sobre um valor pela regra (faixas progressivas). */
export function comissaoPelaRegra(regra: RegraComissaoVenda, base: number): number {
  if (base <= 0) return 0
  if (regra.tipo === 'percentual') return arred((base * regra.percentual) / 100)
  let total = 0
  let inicio = 0
  for (const f of regra.faixas) {
    const fim = f.ate ?? Infinity
    if (base <= inicio) break
    total += ((Math.min(base, fim) - inicio) * f.percentual) / 100
    inicio = fim
  }
  return arred(total)
}

export function descreverRegra(r: RegraComissaoVenda): string {
  if (r.tipo === 'percentual') return `${r.percentual}% sobre as vendas`
  let inicio = 0
  return r.faixas
    .map((f) => {
      const texto = f.ate == null ? `acima de R$ ${inicio.toLocaleString('pt-BR')}: ${f.percentual}%` : `até R$ ${f.ate.toLocaleString('pt-BR')}: ${f.percentual}%`
      if (f.ate != null) inicio = f.ate
      return texto
    })
    .join(' · ')
}

/** Item de venda para o cálculo. */
export type ItemComissao = { valor: number; percentualDesconto: number; geraComissao: boolean; produtoId?: string | null }

export type ResultadoComissao = {
  baseRegra: number
  baseDescontoAlto: number
  comissao: number
  /** Base e comissão de cada regra usada. */
  porRegra: { regra: RegraComissaoNomeada; base: number; comissao: number }[]
  /** Itens de produtos sem "Gera comissão" (não entram em regra nenhuma). */
  baseSemComissao: number
}

/**
 * Comissão do vendedor no período. Produto sem "Gera comissão" fica de fora sempre; item com
 * desconto acima do limite paga o percentual reduzido; o resto vai para a regra do item.
 * As devoluções saem da base de cada regra na proporção do que foi vendido nela.
 */
export function calcularComissaoVendedor(c: ConfigComissaoVendas, vendedorId: string, itens: ItemComissao[], devolucoes: number): ResultadoComissao {
  const bases = new Map<string, { regra: RegraComissaoNomeada; base: number }>()
  let baseDescontoAlto = 0
  let baseSemComissao = 0
  for (const i of itens) {
    if (!i.geraComissao) {
      baseSemComissao += i.valor
      continue
    }
    if (c.descontoLimite != null && i.percentualDesconto > c.descontoLimite) {
      baseDescontoAlto += i.valor
      continue
    }
    const regra = regraDoItem(c, vendedorId, i.produtoId)
    if (!regra) {
      baseSemComissao += i.valor
      continue
    }
    const atual = bases.get(regra.id) ?? { regra, base: 0 }
    atual.base += i.valor
    bases.set(regra.id, atual)
  }
  const totalRegras = [...bases.values()].reduce((s, b) => s + b.base, 0)
  const abatimento = c.descontarDevolucoes ? Math.min(devolucoes, totalRegras) : 0
  const porRegra = [...bases.values()].map(({ regra, base }) => {
    const liquida = Math.max(0, base - (totalRegras ? (abatimento * base) / totalRegras : 0))
    return { regra, base: arred(liquida), comissao: comissaoPelaRegra(regra, liquida) }
  })
  const comissao = porRegra.reduce((s, r) => s + r.comissao, 0) + arred((baseDescontoAlto * (c.percentualComDescontoAlto ?? 0)) / 100)
  return {
    baseRegra: arred(porRegra.reduce((s, r) => s + r.base, 0)),
    baseDescontoAlto: arred(baseDescontoAlto),
    comissao: arred(comissao),
    porRegra,
    baseSemComissao: arred(baseSemComissao),
  }
}
