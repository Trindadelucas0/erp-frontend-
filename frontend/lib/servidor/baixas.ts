/**
 * Baixas de contas a pagar e a receber na API local.
 *
 *   GET  /contas-a-{pagar|receber}/para-baixar        → títulos em aberto/parcial
 *   POST /contas-a-{pagar|receber}/baixas              → { contaId, pagoEm, itens:[{ parcelaId, valorPrincipal, valorJuros, valorMulta, valorDesconto }] }
 *   GET  /contas-a-{pagar|receber}/historico-baixas    → todas as baixas
 *   POST /contas-a-{pagar|receber}/baixas/:id/cancelar → desfaz a baixa
 *
 * Cada título tem uma parcela (parcelaId = id do título). O principal reduz o saldo;
 * juros e multa entram no valor pago sem reduzir o saldo. Cada baixa vira um movimento
 * financeiro na conta (banco/caixa) escolhida.
 */
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })
const arred = (v: number) => Math.round(v * 100) / 100
const num = (v: unknown) => Number(String(v ?? '').replace(',', '.')) || 0

type Baixa = {
  id: string
  pagoEm: string
  valorPrincipal: number
  valorJuros: number
  valorMulta: number
  valorDesconto: number
  valorTotalPago: number
  canceladaEm: string | null
  observacao: string | null
  createdAt: string
  usuario: { id: string; name: string } | null
  conta: { id: string; nome: string } | null
  parcelaId: string
  numeroParcela: number
}

function hojeLocal(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function statusPeloSaldo(t: Registro): string {
  const saldo = num(t.saldoDevedor)
  const pago = num(t.valorPagoPrincipal)
  if (saldo <= 0.004) return 'pago'
  return pago > 0 ? 'parcial' : 'aberto'
}

export async function tratarBaixas(metodo: string, segmentos: string[], corpo: Record<string, unknown>, usuario: Registro): Promise<Resposta | null> {
  const [recurso, acao, id, sub] = segmentos
  if (recurso !== 'contas-a-pagar' && recurso !== 'contas-a-receber') return null
  const nomeColecao = recurso === 'contas-a-pagar' ? 'contasAPagar' : 'contasAReceber'
  const chaveId = recurso === 'contas-a-pagar' ? 'contaPagarId' : 'contaReceberId'

  if (metodo === 'GET' && acao === 'para-baixar') {
    const banco = await lerBanco()
    const contas = colecao(banco, nomeColecao)
      .filter((t) => t.status === 'aberto' || t.status === 'parcial')
      .sort((a, b) => String(a.vencimento).localeCompare(String(b.vencimento)))
      .map((t) => ({ ...t, parcelaId: t.id }))
    return { corpo: { contas } }
  }

  if (metodo === 'GET' && acao === 'historico-baixas') {
    const banco = await lerBanco()
    const baixas = colecao(banco, nomeColecao)
      .flatMap((t) =>
        ((t.baixas as Baixa[] | undefined) ?? []).map((b) => ({
          ...b,
          [chaveId]: t.id,
          codigo: t.codigo,
          codigoExibicao: t.codigoExibicao ?? t.codigo,
          numeroDocumento: t.numeroDocumento ?? null,
          pessoa: t.pessoa ?? null,
          origem: t.origem ?? 'manual',
          statusConta: t.status,
          valorTotalTitulo: num(t.valorTotal),
          valorPagoPrincipalTitulo: num(t.valorPagoPrincipal),
          saldoDevedorTitulo: num(t.saldoDevedor),
          totalJurosBaixas: num(t.totalJurosBaixas),
          totalMultaBaixas: num(t.totalMultaBaixas),
        }))
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    return { corpo: { baixas } }
  }

  if (metodo === 'POST' && acao === 'baixas' && !id) {
    const itens = Array.isArray(corpo.itens) ? (corpo.itens as Record<string, unknown>[]) : []
    if (!itens.length) return falha('Selecione ao menos um título.')
    const contaId = String(corpo.contaId ?? '')
    const pagoEm = String(corpo.pagoEm || hojeLocal()).slice(0, 10)
    return alterarBanco((banco): Resposta => {
      const contaEmpresa = colecao(banco, 'contas').find((c) => c.id === contaId)
      if (!contaEmpresa) return falha('Escolha a conta (banco/caixa) da baixa.')
      const titulos = colecao(banco, nomeColecao)
      // Confere tudo antes de gravar: ou baixa todos, ou nenhum.
      for (const item of itens) {
        const t = titulos.find((x) => x.id === item.parcelaId)
        if (!t) return falha('Título não encontrado.', 404)
        if (t.status !== 'aberto' && t.status !== 'parcial') return falha(`O título ${t.codigo} não está em aberto.`, 409)
        const principal = num(item.valorPrincipal)
        if (principal <= 0) return falha(`Informe o principal do título ${t.codigo}.`)
        if (principal > num(t.saldoDevedor) + 0.009) return falha(`O principal do título ${t.codigo} passa do saldo (${num(t.saldoDevedor).toFixed(2)}).`)
        if (num(item.valorJuros) < 0 || num(item.valorMulta) < 0) return falha('Juros e multa não podem ser negativos.')
      }
      const feitas: Baixa[] = []
      for (const item of itens) {
        const t = titulos.find((x) => x.id === item.parcelaId)!
        const principal = arred(num(item.valorPrincipal))
        const juros = arred(num(item.valorJuros))
        const multa = arred(num(item.valorMulta))
        const desconto = arred(num(item.valorDesconto))
        const baixa: Baixa = {
          id: novoId(),
          pagoEm,
          valorPrincipal: principal,
          valorJuros: juros,
          valorMulta: multa,
          valorDesconto: desconto,
          valorTotalPago: arred(principal + juros + multa - desconto),
          canceladaEm: null,
          observacao: corpo.observacao ? String(corpo.observacao) : null,
          createdAt: new Date().toISOString(),
          usuario: { id: String(usuario.id), name: String(usuario.nome ?? '') },
          conta: { id: String(contaEmpresa.id), nome: String(contaEmpresa.nome ?? contaEmpresa.descricao ?? '') },
          parcelaId: t.id,
          numeroParcela: 1,
        }
        t.baixas = [...((t.baixas as Baixa[] | undefined) ?? []), baixa]
        t.valorPagoPrincipal = arred(num(t.valorPagoPrincipal) + principal)
        t.saldoDevedor = arred(num(t.saldoDevedor) - principal)
        t.totalJurosBaixas = arred(num(t.totalJurosBaixas) + juros)
        t.totalMultaBaixas = arred(num(t.totalMultaBaixas) + multa)
        t.status = statusPeloSaldo(t)
        t.updatedAt = new Date().toISOString()
        registrarMovimento(banco, {
          tipo: recurso === 'contas-a-receber' ? 'entrada' : 'saida',
          contaId: String(contaEmpresa.id),
          valor: baixa.valorTotalPago,
          data: pagoEm,
          descricao: `Baixa ${t.codigo}${t.numeroDocumento ? ` (${t.numeroDocumento})` : ''} — ${(t.pessoa as { nome?: string } | null)?.nome ?? ''}`,
          origem: recurso,
          origemId: baixa.id,
        })
        feitas.push(baixa)
      }
      return { corpo: { ok: true, baixas: feitas }, status: 201 }
    })
  }

  if (metodo === 'POST' && acao === 'baixas' && id && sub === 'cancelar') {
    return alterarBanco((banco): Resposta => {
      for (const t of colecao(banco, nomeColecao)) {
        const baixa = ((t.baixas as Baixa[] | undefined) ?? []).find((b) => b.id === id)
        if (!baixa) continue
        if (baixa.canceladaEm) return falha('Esta baixa já foi cancelada.', 409)
        baixa.canceladaEm = new Date().toISOString()
        t.valorPagoPrincipal = arred(num(t.valorPagoPrincipal) - baixa.valorPrincipal)
        t.saldoDevedor = arred(num(t.saldoDevedor) + baixa.valorPrincipal)
        t.totalJurosBaixas = arred(num(t.totalJurosBaixas) - baixa.valorJuros)
        t.totalMultaBaixas = arred(num(t.totalMultaBaixas) - baixa.valorMulta)
        t.status = statusPeloSaldo(t)
        t.updatedAt = new Date().toISOString()
        registrarMovimento(banco, {
          tipo: recurso === 'contas-a-receber' ? 'saida' : 'entrada',
          contaId: baixa.conta?.id ?? '',
          valor: baixa.valorTotalPago,
          data: hojeLocal(),
          descricao: `Estorno da baixa ${t.codigo}`,
          origem: recurso,
          origemId: baixa.id,
        })
        return { corpo: { ok: true, baixa } }
      }
      return falha('Baixa não encontrada.', 404)
    })
  }

  return null
}

/** Movimentações financeiras e fluxo de caixa (a partir das baixas). */
export async function tratarConsultasFinanceiras(metodo: string, caminho: string, params: URLSearchParams): Promise<Resposta | null> {
  if (metodo !== 'GET' || (caminho !== 'movimentacoes-financeiras' && caminho !== 'fluxo-de-caixa')) return null
  const banco = await lerBanco()
  const contaId = params.get('contaEmpresaId') || ''
  const de = params.get('dataDe') || '0000-01-01'
  const ate = params.get('dataAte') || '9999-12-31'
  const contas = colecao(banco, 'contas')
  const movimentos = colecao(banco, 'movimentacoesFinanceiras')
    .filter((m) => (!contaId || m.contaId === contaId) && String(m.data) >= de && String(m.data) <= ate)
    .sort((a, b) => String(a.data).localeCompare(String(b.data)) || String(a.createdAt).localeCompare(String(b.createdAt)))

  if (caminho === 'movimentacoes-financeiras') {
    const q = (params.get('q') ?? '').toLowerCase()
    const lista = movimentos
      .map((m) => ({
        id: m.id,
        data: m.data,
        contaNome: String(contas.find((c) => c.id === m.contaId)?.nome ?? ''),
        origem: m.origem === 'contas-a-receber' || m.origem === 'turno-caixa' ? 'receber' : 'pagar',
        documento: null,
        descricao: String(m.descricao ?? ''),
        pessoa: null,
        valor: m.tipo === 'entrada' ? num(m.valor) : -num(m.valor),
        conciliada: m.conciliada === true,
      }))
      .filter((m) => !q || m.descricao.toLowerCase().includes(q))
      .reverse()
    return { corpo: { movimentacoes: lista } }
  }

  const porDia = new Map<string, { entradas: number; saidas: number }>()
  for (const m of movimentos) {
    const d = porDia.get(String(m.data)) ?? { entradas: 0, saidas: 0 }
    if (m.tipo === 'entrada') d.entradas += num(m.valor)
    else d.saidas += num(m.valor)
    porDia.set(String(m.data), d)
  }
  let acumulado = 0
  const dias = [...porDia.entries()].map(([data, d]) => {
    const saldo = arred(d.entradas - d.saidas)
    acumulado = arred(acumulado + saldo)
    return { data, entradas: arred(d.entradas), saidas: arred(d.saidas), saldo, saldoAcumulado: acumulado }
  })
  return { corpo: { dias } }
}

export function registrarMovimento(
  banco: Banco,
  m: { tipo: 'entrada' | 'saida'; contaId: string; valor: number; data: string; descricao: string; origem: string; origemId: string }
) {
  colecao(banco, 'movimentacoesFinanceiras').push({ id: novoId(), ...m, createdAt: new Date().toISOString() })
}
