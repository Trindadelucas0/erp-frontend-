/**
 * Estoque na API local: todo movimento passa por aqui e fica no extrato (kardex).
 *
 *  - Venda: fechar o pedido reserva o disponível; o físico só baixa quando a mercadoria
 *    sai (entregue ao cliente no balcão ou saiu para entrega).
 *  - Devolução de venda: entrada do que voltou.
 *  - Sem saldo, a venda é recusada — a não ser que o produto permita estoque negativo
 *    ou não controle estoque.
 *  - Reservado = vendido (pedido criado) que ainda não saiu do estoque.
 */
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'

export type TipoMovimento = 'venda' | 'devolucao_venda' | 'ajuste'

const ROTULO_TIPO: Record<TipoMovimento, string> = {
  venda: 'Venda',
  devolucao_venda: 'Devolução de venda',
  ajuste: 'Ajuste',
}

export type MovimentoEstoque = {
  id: string
  data: string
  produtoId: string
  tipoMovimento: TipoMovimento
  /** Positivo = entrada; negativo = saída. */
  quantidade: number
  saldo: number
  precoCusto: number | null
  origem: string
  origemId: string | null
  parceiroNome: string | null
  parceiroDocumento: string | null
  pessoaId: string | null
  motivo: string | null
  usuarioId: string | null
  usuarioNome: string | null
}

const arredQtd = (v: number) => Math.round(v * 1000) / 1000

export function produtoDoItem(banco: Banco, item: { produtoId?: unknown; codigo?: unknown }): Registro | undefined {
  const produtos = colecao(banco, 'produtos')
  return produtos.find((p) => (item.produtoId && p.id === item.produtoId) || (item.codigo && p.sku === item.codigo))
}

const controla = (p: Registro) => p.controlaEstoque !== false

/**
 * Itens sem saldo suficiente (texto para a tela); lista vazia = pode.
 * Físico (padrão): o que está na prateleira — vale para a mercadoria sair.
 * Disponível: físico − reservado por outros pedidos — vale para vender (fechar o pedido).
 */
export function faltaDeEstoque(
  banco: Banco,
  itens: { produtoId?: unknown; codigo?: unknown; descricao?: unknown; quantidade?: unknown }[],
  opcoes: { disponivel?: boolean; ignorarPedidoId?: string } = {}
): string[] {
  const pedido = new Map<string, number>()
  for (const i of itens) {
    const p = produtoDoItem(banco, i)
    if (!p || !controla(p) || p.permiteEstoqueNegativo === true) continue
    pedido.set(p.id, (pedido.get(p.id) ?? 0) + (Number(i.quantidade) || 0))
  }
  const faltas: string[] = []
  for (const [id, qtd] of pedido) {
    const p = colecao(banco, 'produtos').find((x) => x.id === id)!
    const fisico = Number(p.estoque) || 0
    const saldo = opcoes.disponivel ? arredQtd(fisico - reservado(banco, id, opcoes.ignorarPedidoId)) : fisico
    if (qtd > saldo + 1e-9) {
      faltas.push(
        `${p.nomeVenda ?? p.sku}: precisa de ${qtd.toLocaleString('pt-BR')}, há ${saldo.toLocaleString('pt-BR')} ${opcoes.disponivel ? 'disponível (descontado o reservado)' : 'em estoque'}`
      )
    }
  }
  return faltas
}

export function movimentar(
  banco: Banco,
  mov: {
    item: { produtoId?: unknown; codigo?: unknown }
    quantidade: number
    tipoMovimento: TipoMovimento
    origem: string
    origemId?: string | null
    parceiro?: { nome?: string | null; documento?: string | null; id?: string | null }
    motivo?: string | null
    usuario?: Registro | null
  }
): MovimentoEstoque | null {
  const p = produtoDoItem(banco, mov.item)
  if (!p || !mov.quantidade) return null
  const anterior = Number(p.estoque) || 0
  const saldo = controla(p) ? arredQtd(anterior + mov.quantidade) : anterior
  if (controla(p)) {
    p.estoque = saldo
    p.updatedAt = new Date().toISOString()
  }
  const registro: MovimentoEstoque = {
    id: novoId(),
    data: new Date().toISOString(),
    produtoId: p.id,
    tipoMovimento: mov.tipoMovimento,
    quantidade: arredQtd(mov.quantidade),
    saldo,
    precoCusto: p.precoCusto != null ? Number(p.precoCusto) : null,
    origem: mov.origem,
    origemId: mov.origemId ?? null,
    parceiroNome: mov.parceiro?.nome ?? null,
    parceiroDocumento: mov.parceiro?.documento ?? null,
    pessoaId: mov.parceiro?.id ?? null,
    motivo: mov.motivo ?? null,
    usuarioId: (mov.usuario?.id as string) ?? null,
    usuarioNome: (mov.usuario?.nome as string) ?? null,
  }
  colecao(banco, 'movimentosEstoque').push(registro as unknown as Registro)
  return registro
}

/**
 * Itens do pedido que de fato saem: vendido − já devolvido (devolução antes da saída
 * diminui o que sai do estoque e o que vai na nota).
 */
export function itensQueSaem(banco: Banco, pedido: Registro): Record<string, unknown>[] {
  const devolvido = new Map<string, number>()
  for (const d of colecao(banco, 'devolucoesVenda')) {
    if (d.pedidoId !== pedido.id || d.status === 'cancelada') continue
    for (const i of (d.itens as { itemId: string; quantidade: number }[] | undefined) ?? []) {
      devolvido.set(i.itemId, (devolvido.get(i.itemId) ?? 0) + (Number(i.quantidade) || 0))
    }
  }
  return ((pedido.itens as Record<string, unknown>[] | undefined) ?? [])
    .map((item) => {
      const vendida = Number(item.quantidade) || 0
      const sai = arredQtd(Math.max(0, vendida - (devolvido.get(String(item.id)) ?? 0)))
      if (sai === vendida) return item
      const total = Number(item.total) || 0
      return { ...item, quantidade: sai, total: vendida ? Math.round((total * sai * 100) / vendida) / 100 : 0 }
    })
    .filter((item) => (Number(item.quantidade) || 0) > 0)
}

/** Baixa (saída) dos itens de um pedido de venda (descontando o que já foi devolvido). */
export function baixarPedido(banco: Banco, pedido: Registro, usuario: Registro | null) {
  const cliente = colecao(banco, 'clientes').find((c) => c.id === pedido.clienteId)
  for (const item of itensQueSaem(banco, pedido)) {
    movimentar(banco, {
      item,
      quantidade: -(Number(item.quantidade) || 0),
      tipoMovimento: 'venda',
      origem: `Pedido de venda nº ${pedido.numero}`,
      origemId: pedido.id,
      parceiro: { nome: String(pedido.clienteNome ?? ''), documento: (cliente?.cnpj ?? cliente?.cpf ?? null) as string | null, id: (pedido.clienteId as string) ?? null },
      usuario,
    })
  }
  pedido.estoqueBaixado = true
}

/** Quantidade vendida que ainda não saiu (pedidos sem baixa de estoque). */
function reservado(banco: Banco, produtoId: string, ignorarPedidoId?: string): number {
  let total = 0
  for (const pedido of colecao(banco, 'pedidosVenda')) {
    if (pedido.estoqueBaixado || pedido.status === 'cancelado' || pedido.id === ignorarPedidoId) continue
    for (const item of itensQueSaem(banco, pedido)) {
      if (produtoDoItem(banco, item)?.id === produtoId) total += Number(item.quantidade) || 0
    }
  }
  return arredQtd(total)
}

export function saldosDoProduto(banco: Banco, produtoId: string) {
  const p = colecao(banco, 'produtos').find((x) => x.id === produtoId)
  const fisico = Number(p?.estoque) || 0
  const qtdReservada = reservado(banco, produtoId)
  return { qtdFisica: fisico, qtdReservada, qtdBloqueada: 0, qtdFiscal: fisico, qtdDisponivel: arredQtd(fisico - qtdReservada) }
}

/** Extrato (kardex) no formato que a tela espera. */
export function kardex(banco: Banco, params: URLSearchParams) {
  const produtoId = params.get('produtoId') ?? ''
  const p = colecao(banco, 'produtos').find((x) => x.id === produtoId)
  if (!p) return null
  const de = params.get('de') || '0000-01-01'
  const ate = params.get('ate') || '9999-12-31'
  const todos = (colecao(banco, 'movimentosEstoque') as unknown as MovimentoEstoque[])
    .filter((m) => m.produtoId === produtoId)
    .sort((a, b) => a.data.localeCompare(b.data))
  const dia = (iso: string) => {
    const d = new Date(iso)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  const antes = todos.filter((m) => dia(m.data) < de)
  const noPeriodo = todos.filter((m) => dia(m.data) >= de && dia(m.data) <= ate)
  const saldoFinal = noPeriodo.length ? noPeriodo[noPeriodo.length - 1].saldo : antes.length ? antes[antes.length - 1].saldo : Number(p.estoque) || 0
  const saldoInicial = noPeriodo.length ? arredQtd(noPeriodo[0].saldo - noPeriodo[0].quantidade) : saldoFinal
  const linhas = noPeriodo.map((m) => ({
    id: m.id,
    data: m.data,
    tipo: m.quantidade >= 0 ? 'entrada' : 'saida',
    tipoMovimento: m.tipoMovimento,
    movimento: ROTULO_TIPO[m.tipoMovimento] ?? m.tipoMovimento,
    ocorrencia: m.origem,
    parceiroNome: m.parceiroNome,
    parceiroDocumento: m.parceiroDocumento,
    motivo: m.motivo,
    qtdEntrada: m.quantidade > 0 ? m.quantidade : null,
    qtdSaida: m.quantidade < 0 ? -m.quantidade : null,
    saldo: m.saldo,
    precoCusto: m.precoCusto,
    unidade: String(p.unidade ?? 'UN'),
    dimensao: 'fisico',
    origem: m.origem,
    origemId: m.origemId,
    observacao: null,
    usuarioId: m.usuarioId,
    usuarioNome: m.usuarioNome,
    pessoaId: m.pessoaId,
  }))
  const resumo = new Map<string, { entradas: number; saidas: number }>()
  for (const m of noPeriodo) {
    const r = resumo.get(m.tipoMovimento) ?? { entradas: 0, saidas: 0 }
    if (m.quantidade > 0) r.entradas += m.quantidade
    else r.saidas -= m.quantidade
    resumo.set(m.tipoMovimento, r)
  }
  return {
    produto: {
      id: p.id,
      sku: p.sku ?? null,
      nomeVenda: p.nomeVenda ?? '',
      nomeCompra: p.nomeCompra ?? null,
      marca: p.marca ?? '',
      unidade: p.unidade ?? 'UN',
      codigoBarras: p.codigoBarras ?? null,
      ncm: p.ncm ?? null,
      codigoOrigem: p.codigoOrigem ?? null,
      multiploVenda: Number(p.multiploVenda) || 1,
      precoCusto: p.precoCusto ?? null,
      controlaEstoque: p.controlaEstoque !== false,
      permiteEstoqueNegativo: p.permiteEstoqueNegativo === true,
      bloqueadoVenda: p.bloqueadoVenda === true,
      ativo: p.ativo !== false,
      enderecosEstoque: [],
    },
    fornecedores: [],
    tipoEstoque: (params.get('tipoEstoque') as 'disponivel' | 'fisico' | 'fiscal') || 'fisico',
    periodo: { de, ate },
    saldos: saldosDoProduto(banco, p.id),
    bloqueioAtivo: null,
    saldoInicial,
    saldoFinal,
    totais: {
      entrada: arredQtd(noPeriodo.filter((m) => m.quantidade > 0).reduce((s, m) => s + m.quantidade, 0)),
      saida: arredQtd(noPeriodo.filter((m) => m.quantidade < 0).reduce((s, m) => s - m.quantidade, 0)),
    },
    linhas,
    resumoPorTipo: [...resumo.entries()].map(([tipoMovimento, r]) => ({
      tipoMovimento,
      tipoRotulo: ROTULO_TIPO[tipoMovimento as TipoMovimento] ?? tipoMovimento,
      entradas: arredQtd(r.entradas),
      saidas: arredQtd(r.saidas),
      saldo: arredQtd(r.entradas - r.saidas),
    })),
  }
}
