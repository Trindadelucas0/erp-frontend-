/**
 * Limite e metas de compras na API local (regras em lib/compras-gestao.ts):
 *
 *   GET /configuracoes-compras                              → { config }
 *   PUT /configuracoes-compras                              → grava a configuração
 *   GET /configuracoes-compras/acompanhamento?competencia=  → limite x comprometido e metas x realizado
 *
 * A trava fica na aprovação do pedido de compra (conferirAprovacaoPedido).
 */
import {
  CONFIG_COMPRAS_PADRAO,
  DEFINICAO_METAS,
  limiteGeralDoMes,
  metaAtingida,
  prazoMedioCondicao,
  usoDoLimite,
  validarConfigCompras,
  type ConfigCompras,
  type UsoLimite,
} from '@/lib/compras-gestao'
import { produtoDoItem } from '@/lib/servidor/estoque'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'

export class ErroCompras extends Error {
  constructor(mensagem: string, public status = 400) {
    super(mensagem)
  }
}

type Resposta = { corpo: unknown; status?: number }

const num = (v: unknown) => Number(String(v ?? '').replace(',', '.')) || 0
const arred = (v: number) => Math.round(v * 100) / 100
const formatarMoeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** Pedidos que comprometem o orçamento (aprovados em diante, não cancelados). */
const STATUS_COMPROMETIDO = new Set(['aprovado', 'enviado', 'parcial', 'recebido'])

export function configCompras(banco: Banco): ConfigCompras {
  const salva = banco.configCompras as Partial<ConfigCompras> | undefined
  return { ...CONFIG_COMPRAS_PADRAO, ...(salva ?? {}), metas: { ...CONFIG_COMPRAS_PADRAO.metas, ...(salva?.metas ?? {}) } }
}

export function mesAtualLocal(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** Mês em que o pedido comprometeu o orçamento: o da aprovação (antigos: o da criação). */
function competenciaDoPedido(p: Registro): string {
  return String(p.aprovadoEm ?? p.createdAt ?? '').slice(0, 7)
}

const totalDoPedido = (p: Registro) => num(p.totalLiquido) || num(p.totalPedido)

function pedidosDoMes(banco: Banco, competencia: string, ignorarId?: string): Registro[] {
  return colecao(banco, 'pedidosCompra').filter(
    (p) => p.id !== ignorarId && STATUS_COMPROMETIDO.has(String(p.status)) && competenciaDoPedido(p) === competencia
  )
}

function porMarca(pedidos: Registro[]): Map<string, number> {
  const mapa = new Map<string, number>()
  for (const p of pedidos) {
    for (const item of (p.itens as Record<string, unknown>[] | undefined) ?? []) {
      const marca = String(item.produtoMarca ?? '').trim()
      if (!marca) continue
      const valor = num(item.totalLiquido) || num(item.total)
      mapa.set(marca.toLowerCase(), (mapa.get(marca.toLowerCase()) ?? 0) + valor)
    }
  }
  return mapa
}

function porFornecedor(pedidos: Registro[]): Map<string, number> {
  const mapa = new Map<string, number>()
  for (const p of pedidos) mapa.set(String(p.fornecedorPessoaId), (mapa.get(String(p.fornecedorPessoaId)) ?? 0) + totalDoPedido(p))
  return mapa
}

// ─── Indicadores das metas ──────────────────────────────────────────────────

function indicadores(banco: Banco, competencia: string, pedidos: Registro[]) {
  const totalCompras = pedidos.reduce((s, p) => s + totalDoPedido(p), 0)

  // Prazo médio ponderado pelo valor.
  let somaPrazo = 0
  let pesoPrazo = 0
  for (const p of pedidos) {
    const prazos = Array.isArray(p.prazos) && p.prazos.length ? (p.prazos as Record<string, unknown>[]).map((x) => num(x.dias ?? x.prazo)) : null
    const prazo = prazos?.length ? prazos.reduce((s, d) => s + d, 0) / prazos.length : prazoMedioCondicao(p.condicaoPagamento)
    if (prazo == null) continue
    somaPrazo += prazo * totalDoPedido(p)
    pesoPrazo += totalDoPedido(p)
  }

  // Desconto médio sobre o valor cheio.
  let bruto = 0
  let desconto = 0
  for (const p of pedidos) {
    for (const item of (p.itens as Record<string, unknown>[] | undefined) ?? []) {
      const valorCheio = num(item.quantidade) * num(item.precoUnitario)
      bruto += valorCheio
      desconto += num(item.valorDesconto) || (valorCheio * num(item.percentualDesconto)) / 100
    }
  }

  // Estoque e custo das vendas (CMV) para giro e cobertura.
  const produtos = colecao(banco, 'produtos')
  const valorEstoque = produtos.reduce((s, p) => s + Math.max(0, num(p.estoque)) * num(p.precoCusto), 0)
  const hoje = new Date()
  const limite12 = new Date(hoje.getFullYear() - 1, hoje.getMonth(), hoje.getDate()).toISOString().slice(0, 10)
  const limite90 = new Date(hoje.getTime() - 90 * 86400000).toISOString().slice(0, 10)
  let cmv12 = 0
  let cmv90 = 0
  let faturamentoMes = 0
  for (const pedido of colecao(banco, 'pedidosVenda')) {
    if (pedido.status === 'cancelado') continue
    const data = String(pedido.data ?? pedido.createdAt ?? '').slice(0, 10)
    if (data.slice(0, 7) === competencia) faturamentoMes += num(pedido.total)
    for (const item of (pedido.itens as Record<string, unknown>[] | undefined) ?? []) {
      const custo = num(produtoDoItem(banco, item)?.precoCusto) * num(item.quantidade)
      if (data >= limite12) cmv12 += custo
      if (data >= limite90) cmv90 += custo
    }
  }

  const fornecedores = porFornecedor(pedidos)
  const maior = [...fornecedores.values()].reduce((m, v) => Math.max(m, v), 0)

  const realizado: Record<string, number | null> = {
    prazoMedioPagamentoMin: pesoPrazo > 0 ? arred(somaPrazo / pesoPrazo) : null,
    descontoMedioMin: bruto > 0 ? arred((desconto / bruto) * 100) : null,
    giroEstoqueMin: valorEstoque > 0 ? arred(cmv12 / valorEstoque) : null,
    coberturaEstoqueMax: cmv90 > 0 ? Math.round(valorEstoque / (cmv90 / 90)) : null,
    concentracaoFornecedorMax: totalCompras > 0 ? arred((maior / totalCompras) * 100) : null,
    comprasSobreVendasMax: faturamentoMes > 0 ? arred((totalCompras / faturamentoMes) * 100) : null,
  }
  return { realizado, totalCompras: arred(totalCompras), faturamentoMes: arred(faturamentoMes), valorEstoque: arred(valorEstoque) }
}

export function acompanhamento(banco: Banco, competencia: string) {
  const config = configCompras(banco)
  const pedidos = pedidosDoMes(banco, competencia)
  const fornecedores = porFornecedor(pedidos)
  const marcas = porMarca(pedidos)
  const ind = indicadores(banco, competencia, pedidos)
  return {
    competencia,
    pedidosNoMes: pedidos.length,
    totalCompras: ind.totalCompras,
    faturamentoMes: ind.faturamentoMes,
    valorEstoque: ind.valorEstoque,
    geral: usoDoLimite(limiteGeralDoMes(config, competencia), ind.totalCompras, config.alertaPercentual),
    fornecedores: config.limitesFornecedor.map((l) => ({
      ...l,
      ...usoDoLimite(l.valorMensal, fornecedores.get(l.fornecedorId) ?? 0, config.alertaPercentual),
    })),
    marcas: config.limitesMarca.map((l) => ({ ...l, ...usoDoLimite(l.valorMensal, marcas.get(l.marca.toLowerCase()) ?? 0, config.alertaPercentual) })),
    metas: DEFINICAO_METAS.map((d) => ({
      ...d,
      meta: config.metas[d.chave],
      realizado: ind.realizado[d.chave],
      atingida: metaAtingida(d.sentido, config.metas[d.chave], ind.realizado[d.chave]),
    })),
    volumeFornecedores: config.metasVolumeFornecedor.map((m) => {
      const realizado = arred(fornecedores.get(m.fornecedorId) ?? 0)
      return { ...m, realizado, percentual: m.valorMensal > 0 ? arred((realizado / m.valorMensal) * 100) : null, falta: arred(Math.max(0, m.valorMensal - realizado)) }
    }),
  }
}

// ─── Trava na aprovação do pedido de compra ─────────────────────────────────

/**
 * Confere o pedido contra o limite do mês (geral, do fornecedor e das marcas) e a alçada.
 * Devolve o erro (para recusar) ou o aviso (para informar), conforme a política.
 */
export function conferirAprovacaoPedido(banco: Banco, pedido: Registro, ehAdmin: boolean): { erro?: string; status?: number; aviso?: string } {
  const config = configCompras(banco)
  const competencia = mesAtualLocal()
  const valor = totalDoPedido(pedido)

  if (config.alcadaAprovacao != null && valor > config.alcadaAprovacao + 0.005 && !ehAdmin) {
    return { erro: `Pedido de ${formatarMoeda(valor)} passa da alçada de ${formatarMoeda(config.alcadaAprovacao)}: só o Administrador aprova.`, status: 403 }
  }

  const outros = pedidosDoMes(banco, competencia, String(pedido.id))
  const estouros: string[] = []
  const conferir = (rotulo: string, limite: number | null, jaComprometido: number, deste: number) => {
    if (limite == null || deste <= 0) return
    const total = jaComprometido + deste
    if (total > limite + 0.005) {
      estouros.push(`${rotulo}: limite ${formatarMoeda(limite)}, já comprometido ${formatarMoeda(jaComprometido)}, este pedido ${formatarMoeda(deste)} (passa ${formatarMoeda(total - limite)})`)
    }
  }
  conferir('Limite geral do mês', limiteGeralDoMes(config, competencia), outros.reduce((s, p) => s + totalDoPedido(p), 0), valor)
  const doFornecedor = config.limitesFornecedor.find((l) => l.fornecedorId === pedido.fornecedorPessoaId)
  if (doFornecedor) conferir(`Limite de ${doFornecedor.fornecedorNome}`, doFornecedor.valorMensal, porFornecedor(outros).get(doFornecedor.fornecedorId) ?? 0, valor)
  if (config.limitesMarca.length) {
    const marcasOutros = porMarca(outros)
    const marcasDeste = porMarca([pedido])
    for (const l of config.limitesMarca) conferir(`Limite da marca ${l.marca}`, l.valorMensal, marcasOutros.get(l.marca.toLowerCase()) ?? 0, marcasDeste.get(l.marca.toLowerCase()) ?? 0)
  }
  if (!estouros.length) return {}
  const texto = estouros.join('; ')
  if (config.politica === 'bloquear') return { erro: `Pedido bloqueado pelo limite de compras. ${texto}.`, status: 409 }
  if (config.politica === 'exigir_aprovacao' && !ehAdmin) return { erro: `Este pedido estoura o limite de compras e precisa da aprovação do Administrador. ${texto}.`, status: 403 }
  return { aviso: `Atenção: limite de compras estourado. ${texto}.` }
}

export function tratarConfigCompras(banco: Banco, metodo: string, segmentos: string[], params: URLSearchParams, corpo: Record<string, unknown>): Resposta {
  const [, acao] = segmentos
  if (metodo === 'GET' && !acao) return { corpo: { config: configCompras(banco) } }
  if (metodo === 'GET' && acao === 'acompanhamento') {
    const competencia = params.get('competencia') ?? mesAtualLocal()
    if (!/^\d{4}-\d{2}$/.test(competencia)) throw new ErroCompras('Mês inválido (use AAAA-MM).')
    return { corpo: acompanhamento(banco, competencia) }
  }
  if ((metodo === 'PUT' || metodo === 'PATCH') && !acao) {
    const { config, erro } = validarConfigCompras(corpo)
    if (erro) throw new ErroCompras(erro)
    banco.configCompras = config
    return { corpo: { config } }
  }
  throw new ErroCompras('Rota não encontrada.', 404)
}
