/**
 * Devolução de vendas: o cliente devolve parte (ou tudo) de um pedido de venda.
 *
 *  - Cada devolução consome o saldo dos itens do pedido: vendeu 3 torneiras e
 *    devolveu 1 → saldo 2; tentar devolver 3 depois é recusado.
 *  - O frete (vendas com entrega) pode ser devolvido uma única vez; o padrão é não devolver.
 *  - Valor devolvido de cada item = valor líquido pago por unidade (com desconto) × quantidade.
 */

export type ItemPedidoParaDevolucao = {
  id: string
  codigo?: string | null
  descricao: string
  unidade?: string | null
  quantidade: number
  precoUnitario?: number
  percentualDesconto?: number
  total?: number
}

export type PedidoParaDevolucao = {
  id: string
  numero: string | number
  clienteId?: string | null
  clienteNome: string
  valorFrete?: number | null
  itens: ItemPedidoParaDevolucao[]
}

export type ItemDevolvido = {
  itemId: string
  codigo: string
  descricao: string
  unidade: string
  quantidade: number
  valorUnitario: number
  total: number
}

export type DevolucaoVenda = {
  id: string
  numero: string
  data: string
  pedidoId: string
  pedidoNumero: string
  clienteId: string | null
  clienteNome: string
  itens: ItemDevolvido[]
  devolveuFrete: boolean
  valorFrete: number
  totalItens: number
  total: number
  motivo: string
  registradoPor?: string
  /** Nota de entrada gerada automaticamente (devolução de venda). */
  notaFiscal?: { id: string; numero: number } | null
  /** Motivo de a nota de entrada não ter sido gerada. */
  avisoNota?: string | null
  /** Quanto foi abatido das parcelas em aberto do pedido. */
  abatidoNoFinanceiro?: number
  /** Conta a pagar de reembolso ao cliente (quando a venda já estava paga). */
  reembolso?: { id: string; codigo: unknown; valor: unknown } | null
  createdAt?: string
}

export type PedidoDeDevolucao = {
  itens: { itemId: string; quantidade: number }[]
  devolverFrete: boolean
  motivo?: string
}

export type SaldoItem = { vendida: number; devolvida: number; saldo: number }

const arred = (v: number) => Math.round(v * 100) / 100
/** Quantidades com até 3 casas (kg, m), sem ruído de ponto flutuante. */
const arredQtd = (v: number) => Math.round(v * 1000) / 1000

/** Valor líquido pago por unidade do item (já com desconto). */
export function valorUnitarioLiquido(item: ItemPedidoParaDevolucao): number {
  const qtd = Number(item.quantidade) || 0
  if (item.total != null && qtd > 0) return Number(item.total) / qtd
  const preco = Number(item.precoUnitario) || 0
  const desconto = Number(item.percentualDesconto) || 0
  return preco * (1 - desconto / 100)
}

function devolucoesDoPedido(pedidoId: string, devolucoes: DevolucaoVenda[]) {
  return devolucoes.filter((d) => d.pedidoId === pedidoId)
}

/** Saldo de cada item do pedido (vendido − já devolvido). */
export function saldoDosItens(pedido: PedidoParaDevolucao, devolucoes: DevolucaoVenda[]): Record<string, SaldoItem> {
  const doPedido = devolucoesDoPedido(pedido.id, devolucoes)
  const saldos: Record<string, SaldoItem> = {}
  for (const item of pedido.itens) {
    const vendida = Number(item.quantidade) || 0
    const devolvida = arredQtd(
      doPedido.reduce((s, d) => s + d.itens.filter((i) => i.itemId === item.id).reduce((x, i) => x + i.quantidade, 0), 0)
    )
    saldos[item.id] = { vendida, devolvida, saldo: arredQtd(Math.max(0, vendida - devolvida)) }
  }
  return saldos
}

/** O frete deste pedido ainda pode ser devolvido? (só vendas com frete, e uma vez). */
export function freteDisponivel(pedido: PedidoParaDevolucao, devolucoes: DevolucaoVenda[]): number {
  const valor = Number(pedido.valorFrete) || 0
  if (valor <= 0) return 0
  return devolucoesDoPedido(pedido.id, devolucoes).some((d) => d.devolveuFrete) ? 0 : valor
}

/** Pedido já devolvido por inteiro (nada mais a devolver)? */
export function pedidoTotalmenteDevolvido(pedido: PedidoParaDevolucao, devolucoes: DevolucaoVenda[]): boolean {
  const saldos = saldoDosItens(pedido, devolucoes)
  return pedido.itens.length > 0 && pedido.itens.every((i) => saldos[i.id].saldo <= 0)
}

export type ResultadoDevolucao = {
  erros: string[]
  /** Erro por item (chave = id do item do pedido), para mostrar na linha. */
  errosPorItem: Record<string, string>
  itens: ItemDevolvido[]
  valorFrete: number
  totalItens: number
  total: number
}

/** Confere a devolução contra o saldo do pedido e calcula os valores. */
export function montarDevolucao(
  pedido: PedidoParaDevolucao,
  devolucoesAnteriores: DevolucaoVenda[],
  pedidoDevolucao: PedidoDeDevolucao
): ResultadoDevolucao {
  const saldos = saldoDosItens(pedido, devolucoesAnteriores)
  const erros: string[] = []
  const errosPorItem: Record<string, string> = {}
  const itens: ItemDevolvido[] = []

  for (const pedida of pedidoDevolucao.itens) {
    const quantidade = Number(pedida.quantidade)
    if (!quantidade) continue
    const item = pedido.itens.find((i) => i.id === pedida.itemId)
    if (!item) {
      erros.push('Item não pertence a este pedido.')
      continue
    }
    const saldo = saldos[item.id].saldo
    if (!Number.isFinite(quantidade) || quantidade < 0) {
      errosPorItem[item.id] = 'Quantidade inválida.'
    } else if (quantidade > saldo + 1e-9) {
      errosPorItem[item.id] =
        saldo <= 0
          ? `${item.descricao}: já foi todo devolvido.`
          : `${item.descricao}: saldo para devolver é ${saldo.toLocaleString('pt-BR')}; você informou ${quantidade.toLocaleString('pt-BR')}.`
    } else {
      const valorUnitario = valorUnitarioLiquido(item)
      itens.push({
        itemId: item.id,
        codigo: String(item.codigo ?? ''),
        descricao: item.descricao,
        unidade: String(item.unidade ?? ''),
        quantidade: arredQtd(quantidade),
        valorUnitario: arred(valorUnitario),
        total: arred(valorUnitario * quantidade),
      })
    }
  }
  erros.push(...Object.values(errosPorItem))

  const frete = freteDisponivel(pedido, devolucoesAnteriores)
  let valorFrete = 0
  if (pedidoDevolucao.devolverFrete) {
    if (frete > 0) valorFrete = frete
    else erros.push(Number(pedido.valorFrete) > 0 ? 'O frete deste pedido já foi devolvido.' : 'Este pedido não tem frete para devolver.')
  }

  if (!itens.length && !valorFrete && !erros.length) erros.push('Informe a quantidade de pelo menos um item a devolver.')

  const totalItens = arred(itens.reduce((s, i) => s + i.total, 0))
  return { erros, errosPorItem, itens, valorFrete, totalItens, total: arred(totalItens + valorFrete) }
}
