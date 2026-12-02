/**
 * Comissão de vendas (Configurações › Vendas › Comissão de Vendas).
 *
 * Regra geral para todos os vendedores, com exceções por vendedor. A comissão pode ser
 * um percentual fixo ou faixas progressivas sobre o total vendido no período (como o
 * IR: cada parte do valor paga o percentual da sua faixa). A base é o valor dos pedidos
 * (sem frete), só dos pedidos pagos ou de todos os fechados, menos as devoluções.
 */

export type FaixaComissaoVenda = { ate: number | null; percentual: number }

export type RegraComissaoVenda = {
  tipo: 'percentual' | 'faixas'
  percentual: number
  faixas: FaixaComissaoVenda[]
}

export type ExcecaoVendedor = RegraComissaoVenda & { vendedorId: string }

export type ConfigComissaoVendas = {
  ativo: boolean
  /** 'pago': só entra pedido pago pelo cliente; 'fechado': entra quando o pedido é fechado. */
  momento: 'pago' | 'fechado'
  regraGeral: RegraComissaoVenda
  excecoes: ExcecaoVendedor[]
  /** Só itens de produtos marcados "Gera comissão" no cadastro. */
  somenteProdutosComFlag: boolean
  /** Desconta da base o valor das devoluções do período. */
  descontarDevolucoes: boolean
  /** Item vendido com desconto acima deste percentual paga a comissão reduzida. */
  descontoLimite: number | null
  percentualComDescontoAlto: number | null
  observacoes: string
  atualizadoEm?: string
  atualizadoPor?: string
}

export const CONFIG_COMISSAO_PADRAO: ConfigComissaoVendas = {
  ativo: true,
  momento: 'pago',
  regraGeral: { tipo: 'percentual', percentual: 2, faixas: [] },
  excecoes: [],
  somenteProdutosComFlag: false,
  descontarDevolucoes: true,
  descontoLimite: null,
  percentualComDescontoAlto: null,
  observacoes: '',
}

export function completarConfigComissao(parcial: Partial<ConfigComissaoVendas> | null | undefined): ConfigComissaoVendas {
  const c = { ...CONFIG_COMISSAO_PADRAO, ...(parcial ?? {}) }
  return {
    ...c,
    regraGeral: { ...CONFIG_COMISSAO_PADRAO.regraGeral, ...(c.regraGeral ?? {}) },
    excecoes: Array.isArray(c.excecoes) ? c.excecoes : [],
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

export function validarConfigComissao(c: ConfigComissaoVendas): string {
  const geral = validarRegra(c.regraGeral, 'Regra geral')
  if (geral) return geral
  const vistos = new Set<string>()
  for (const e of c.excecoes) {
    if (!e.vendedorId) return 'Escolha o vendedor de cada exceção.'
    if (vistos.has(e.vendedorId)) return 'Há duas exceções para o mesmo vendedor.'
    vistos.add(e.vendedorId)
    const erro = validarRegra(e, 'Exceção')
    if (erro) return erro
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

export function regraDoVendedor(c: ConfigComissaoVendas, vendedorId: string): RegraComissaoVenda {
  return c.excecoes.find((e) => e.vendedorId === vendedorId) ?? c.regraGeral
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
export type ItemComissao = { valor: number; percentualDesconto: number; geraComissao: boolean }

/**
 * Comissão do vendedor no período. Itens com desconto acima do limite pagam o percentual
 * reduzido (fora da regra); o resto entra na base da regra (geral ou exceção).
 */
export function calcularComissaoVendedor(
  c: ConfigComissaoVendas,
  vendedorId: string,
  itens: ItemComissao[],
  devolucoes: number
): { baseRegra: number; baseDescontoAlto: number; comissao: number; regra: RegraComissaoVenda } {
  const regra = regraDoVendedor(c, vendedorId)
  let baseRegra = 0
  let baseDescontoAlto = 0
  for (const i of itens) {
    if (c.somenteProdutosComFlag && !i.geraComissao) continue
    if (c.descontoLimite != null && i.percentualDesconto > c.descontoLimite) baseDescontoAlto += i.valor
    else baseRegra += i.valor
  }
  if (c.descontarDevolucoes) baseRegra = Math.max(0, baseRegra - devolucoes)
  const comissao = comissaoPelaRegra(regra, baseRegra) + arred((baseDescontoAlto * (c.percentualComDescontoAlto ?? 0)) / 100)
  return { baseRegra: arred(baseRegra), baseDescontoAlto: arred(baseDescontoAlto), comissao: arred(comissao), regra }
}
