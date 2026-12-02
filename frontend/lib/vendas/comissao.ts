/**
 * Comissão de vendas (Pessoas › Salários › aba "Comissão de vendas").
 *
 * Várias regras, cada uma para todos ou alguns vendedores (a do vendedor ganha da de todos).
 * Se o cargo do vendedor tem regra de salário (Pessoas › Salários), vale a comissão escolhida
 * lá — inclusive "Sem comissão" (ver regraEfetiva).
 * Na regra, o percentual (ou as faixas progressivas) vale para todos os produtos; alguns
 * produtos podem ter um percentual próprio, maior ou menor, que substitui o da regra.
 * Faixas progressivas: cada parte do total vendido no período paga o percentual da sua faixa
 * (como o IR).
 *
 * Produto sem "Gera comissão" no cadastro NUNCA gera comissão, nem com percentual próprio.
 * A base é o valor dos itens (sem frete), dos pedidos pagos ou de todos os fechados, menos
 * as devoluções.
 */

export type FaixaComissaoVenda = { ate: number | null; percentual: number }

export type RegraComissaoVenda = {
  tipo: 'percentual' | 'faixas'
  percentual: number
  faixas: FaixaComissaoVenda[]
}

/** Produto com comissão diferente da regra (maior ou menor). */
export type ProdutoComissaoEspecial = { produtoId: string; percentual: number }

export type RegraComissaoNomeada = RegraComissaoVenda & {
  id: string
  nome: string
  /** Vazio = todos os vendedores. */
  vendedorIds: string[]
  /** Produtos que pagam um percentual próprio em vez do da regra. */
  produtosEspeciais: ProdutoComissaoEspecial[]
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
  observacoes: string
  atualizadoEm?: string
  atualizadoPor?: string
}

export const REGRA_GERAL_PADRAO: RegraComissaoNomeada = {
  id: 'geral',
  nome: 'Regra geral',
  vendedorIds: [],
  produtosEspeciais: [],
  tipo: 'percentual',
  percentual: 2,
  faixas: [],
}

export const CONFIG_COMISSAO_PADRAO: ConfigComissaoVendas = {
  ativo: true,
  momento: 'pago',
  regras: [REGRA_GERAL_PADRAO],
  descontarDevolucoes: true,
  observacoes: '',
}

function regraLimpa(r: Partial<RegraComissaoNomeada>, i: number): RegraComissaoNomeada {
  return {
    id: String(r.id || `regra-${i + 1}`),
    nome: String(r.nome ?? '').slice(0, 80),
    vendedorIds: Array.isArray(r.vendedorIds) ? r.vendedorIds.map(String) : [],
    produtosEspeciais: Array.isArray(r.produtosEspeciais)
      ? r.produtosEspeciais.filter((p) => p && p.produtoId).map((p) => ({ produtoId: String(p.produtoId), percentual: Number(p.percentual) || 0 }))
      : [],
    tipo: r.tipo === 'faixas' ? 'faixas' : 'percentual',
    percentual: Number(r.percentual) || 0,
    faixas: Array.isArray(r.faixas) ? r.faixas : [],
  }
}

/** Completa a configuração salva e converte o formato antigo (regra geral + exceções). */
export function completarConfigComissao(
  parcial: (Partial<ConfigComissaoVendas> & { regraGeral?: RegraComissaoVenda; excecoes?: ExcecaoVendedorAntiga[] }) | null | undefined
): ConfigComissaoVendas {
  const p = parcial ?? {}
  let regras: RegraComissaoNomeada[]
  if (Array.isArray(p.regras)) {
    regras = p.regras.map(regraLimpa)
  } else if (p.regraGeral || p.excecoes) {
    regras = [
      { ...REGRA_GERAL_PADRAO, ...(p.regraGeral ?? {}), id: 'geral', nome: 'Regra geral', vendedorIds: [], produtosEspeciais: [] },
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

/**
 * Várias regras podem valer para os mesmos vendedores (o cargo escolhe a sua na regra de
 * salário); para quem não tem regra de salário vale a primeira da lista (ver regraDoVendedor).
 * Os nomes precisam ser diferentes, porque é pelo nome que o cargo escolhe.
 */
export function validarConfigComissao(c: ConfigComissaoVendas): string {
  if (!c.regras.length) return 'Cadastre pelo menos uma regra de comissão.'
  const nomes = new Set<string>()
  for (const [i, r] of c.regras.entries()) {
    if (!r.nome.trim()) return `Dê um nome à regra ${i + 1}.`
    const nome = r.nome.trim()
    const chaveNome = nome.toLocaleLowerCase('pt-BR')
    if (nomes.has(chaveNome)) return `Já existe uma regra chamada “${nome}”. Use outro nome.`
    nomes.add(chaveNome)
    const erro = validarRegra(r, nome)
    if (erro) return erro
    const vistos = new Set<string>()
    for (const p of r.produtosEspeciais) {
      if (vistos.has(p.produtoId)) return `${nome}: o mesmo produto aparece duas vezes na lista de comissão diferente.`
      vistos.add(p.produtoId)
      if (!Number.isFinite(p.percentual) || p.percentual < 0 || p.percentual > 50) return `${nome}: percentual de cada produto entre 0 e 50%.`
    }
  }
  return ''
}

/**
 * Regra do vendedor (quando o cargo dele não tem regra de salário): a que escolhe o vendedor
 * ganha da de todos os vendedores; havendo mais de uma, vale a primeira da lista.
 */
export function regraDoVendedor(c: Pick<ConfigComissaoVendas, 'regras'>, vendedorId: string): RegraComissaoNomeada | null {
  return c.regras.find((r) => r.vendedorIds.includes(vendedorId)) ?? c.regras.find((r) => !r.vendedorIds.length) ?? null
}

/**
 * Regra que vale para o vendedor. A regra de salário do cargo (Pessoas › Salários) manda:
 *   - escolhaDoCargo undefined → o cargo não tem regra de salário: vale a escolha por vendedor;
 *   - null/'' → a regra de salário diz "Sem comissão";
 *   - id → a regra de comissão escolhida no cargo (null se ela foi excluída).
 */
export function regraEfetiva(c: Pick<ConfigComissaoVendas, 'regras'>, vendedorId: string, escolhaDoCargo?: string | null): RegraComissaoNomeada | null {
  if (escolhaDoCargo === undefined) return regraDoVendedor(c, vendedorId)
  if (!escolhaDoCargo) return null
  return c.regras.find((r) => r.id === escolhaDoCargo) ?? null
}

/** Percentual próprio do produto na regra, ou null (segue o da regra). */
export function percentualEspecial(r: RegraComissaoNomeada, produtoId: string | null | undefined): number | null {
  if (!produtoId) return null
  return r.produtosEspeciais.find((p) => p.produtoId === produtoId)?.percentual ?? null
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

export function descreverRegra(r: RegraComissaoVenda & { produtosEspeciais?: ProdutoComissaoEspecial[] }): string {
  let texto: string
  if (r.tipo === 'percentual') {
    texto = `${r.percentual}% sobre as vendas`
  } else {
    let inicio = 0
    texto = r.faixas
      .map((f) => {
        const t = f.ate == null ? `acima de R$ ${inicio.toLocaleString('pt-BR')}: ${f.percentual}%` : `até R$ ${f.ate.toLocaleString('pt-BR')}: ${f.percentual}%`
        if (f.ate != null) inicio = f.ate
        return t
      })
      .join(' · ')
  }
  const especiais = r.produtosEspeciais?.length ?? 0
  return especiais ? `${texto} · ${especiais} produto${especiais > 1 ? 's' : ''} com % próprio` : texto
}

/** Item de venda para o cálculo. */
export type ItemComissao = { valor: number; geraComissao: boolean; produtoId?: string | null; percentualDesconto?: number }

export type ResultadoComissao = {
  /** Base que segue o percentual/faixas da regra. */
  baseRegra: number
  /** Base dos produtos com percentual próprio. */
  baseEspecial: number
  comissao: number
  regra: RegraComissaoNomeada | null
  /** Itens de produtos sem "Gera comissão" (nunca pagam). */
  baseSemComissao: number
}

/**
 * Comissão do vendedor no período. Produto sem "Gera comissão" fica de fora sempre; produto com
 * percentual próprio paga o dele; o resto entra na base da regra (percentual ou faixas).
 * As devoluções saem das bases na proporção do que foi vendido.
 */
export function calcularComissaoVendedor(
  c: ConfigComissaoVendas,
  vendedorId: string,
  itens: ItemComissao[],
  devolucoes: number,
  escolhaDoCargo?: string | null
): ResultadoComissao {
  const regra = regraEfetiva(c, vendedorId, escolhaDoCargo)
  let baseRegra = 0
  let baseSemComissao = 0
  const especiais = new Map<number, number>()
  for (const i of itens) {
    if (!i.geraComissao || !regra) {
      baseSemComissao += i.valor
      continue
    }
    const proprio = percentualEspecial(regra, i.produtoId)
    if (proprio == null) baseRegra += i.valor
    else especiais.set(proprio, (especiais.get(proprio) ?? 0) + i.valor)
  }
  const baseEspecial = [...especiais.values()].reduce((s, v) => s + v, 0)
  const total = baseRegra + baseEspecial
  const fator = c.descontarDevolucoes && total ? Math.max(0, total - devolucoes) / total : 1
  const comissaoRegra = regra ? comissaoPelaRegra(regra, baseRegra * fator) : 0
  const comissaoEspecial = [...especiais.entries()].reduce((s, [pct, base]) => s + (base * fator * pct) / 100, 0)
  return {
    baseRegra: arred(baseRegra * fator),
    baseEspecial: arred(baseEspecial * fator),
    comissao: arred(comissaoRegra + comissaoEspecial),
    regra,
    baseSemComissao: arred(baseSemComissao),
  }
}
