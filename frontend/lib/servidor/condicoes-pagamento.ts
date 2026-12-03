/**
 * Condições de pagamento na API local.
 *
 *   GET    /condicoes-pagamento        → lista (na primeira vez grava as condições padrão)
 *   POST   /condicoes-pagamento        → cria
 *   PUT    /condicoes-pagamento/:id    → altera
 *   DELETE /condicoes-pagamento/:id    → exclui (se nenhum orçamento usa; senão, desative)
 *
 * Quem pode gravar é decidido em lib/autorizacao.ts (Configurações); ler é livre (o orçamento usa).
 */
import { CONDICOES_PADRAO, limparCondicao, percentualDoPagamento, validarCondicao, type CondicaoPagamento } from '@/lib/financeiro/condicoes-pagamento'
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })

export function condicoesPagamento(banco: Banco): CondicaoPagamento[] {
  const lista = Array.isArray(banco.condicoesPagamento) ? (banco.condicoesPagamento as Partial<CondicaoPagamento>[]) : null
  return lista ? lista.map((c) => limparCondicao(c, String(c.id))) : CONDICOES_PADRAO.map((c) => ({ ...c }))
}

/**
 * Ao gravar um orçamento: a forma e o acréscimo/desconto vêm da condição cadastrada, nunca do
 * que a tela mandou (o vendedor não muda o % pelo navegador). Sem condição, sem ajuste.
 */
export function aplicarCondicaoNoOrcamento(banco: Banco, orcamento: Registro): void {
  const id = orcamento.condicaoPagamentoId ? String(orcamento.condicaoPagamentoId) : ''
  const condicao = id ? condicoesPagamento(banco).find((c) => c.id === id) : undefined
  if (!condicao) {
    orcamento.condicaoPagamentoId = null
    orcamento.condicaoPagamentoNome = null
    orcamento.formasPagamento = []
    orcamento.acrescimoParcelas = []
    orcamento.ajusteGeralPercentual = 0
    orcamento.parcelasEscolhidas = null
    orcamento.ajusteCondicaoPercentual = 0
    return
  }
  const aceitaCredito = condicao.formas.includes('cartao_credito')
  orcamento.condicaoPagamentoNome = condicao.nome
  orcamento.formasPagamento = [...condicao.formas]
  // Forma principal (a primeira aceita): o que as telas antigas leem em "condicaoPagamento".
  orcamento.condicaoPagamento = condicao.formas[0] ?? ''
  orcamento.prazosBoleto = condicao.formas.includes('boleto') ? [...condicao.prazos] : []
  orcamento.parcelasCredito = aceitaCredito ? condicao.parcelasMax : null
  orcamento.acrescimoParcelas = aceitaCredito ? [...condicao.acrescimoParcelas] : []
  orcamento.ajusteGeralPercentual = condicao.ajustePercentual
  if (!condicao.formas.includes('boleto')) orcamento.parametroBoletoId = null
  // Parcelas que o vendedor previu no crédito (entre 1 e o máximo); sem isso vale o ajuste geral.
  const escolhidas = Math.floor(Number(orcamento.parcelasEscolhidas)) || 0
  orcamento.parcelasEscolhidas = aceitaCredito && escolhidas >= 1 && escolhidas <= (condicao.parcelasMax ?? 0) ? escolhidas : null
  orcamento.ajusteCondicaoPercentual = percentualDoPagamento(
    { acrescimoParcelas: condicao.acrescimoParcelas, ajusteGeralPercentual: condicao.ajustePercentual },
    orcamento.parcelasEscolhidas ? 'cartao_credito' : null,
    orcamento.parcelasEscolhidas as number | null
  )
}

export async function tratarCondicoesPagamento(metodo: string, segmentos: string[], corpo: Record<string, unknown>): Promise<Resposta | null> {
  const [recurso, id] = segmentos
  if (recurso !== 'condicoes-pagamento') return null

  if (metodo === 'GET' && !id) {
    const banco = await lerBanco()
    if (!Array.isArray(banco.condicoesPagamento)) {
      // Primeira vez: grava as condições padrão para poderem ser editadas.
      await alterarBanco((b) => {
        if (!Array.isArray(b.condicoesPagamento)) b.condicoesPagamento = CONDICOES_PADRAO.map((c) => ({ ...c }))
      })
    }
    const lista = condicoesPagamento(await lerBanco()).sort((a, b) => Number(b.ativa) - Number(a.ativa) || a.nome.localeCompare(b.nome, 'pt-BR'))
    return { corpo: { condicoes: lista, total: lista.length } }
  }

  if ((metodo === 'POST' && !id) || ((metodo === 'PUT' || metodo === 'PATCH') && id)) {
    const banco = await lerBanco()
    const atuais = condicoesPagamento(banco)
    if (id && !atuais.some((c) => c.id === id)) return falha('Condição não encontrada.', 404)
    const condicao = limparCondicao(corpo as Partial<CondicaoPagamento>, id ?? novoId())
    const erro = validarCondicao(condicao, atuais)
    if (erro) return falha(erro)
    await alterarBanco((b) => {
      const lista = condicoesPagamento(b)
      b.condicoesPagamento = id ? lista.map((c) => (c.id === id ? condicao : c)) : [...lista, condicao]
    })
    return { corpo: { condicao }, status: id ? 200 : 201 }
  }

  if (metodo === 'DELETE' && id) {
    const banco = await lerBanco()
    const emUso = colecao(banco, 'orcamentos').filter((o: Registro) => o.condicaoPagamentoId === id)
    if (emUso.length) {
      return falha(`Esta condição está em ${emUso.length} orçamento(s) (ex.: nº ${emUso[0].numero}). Desmarque “Ativa” em vez de excluir.`, 409)
    }
    await alterarBanco((b) => {
      b.condicoesPagamento = condicoesPagamento(b).filter((c) => c.id !== id)
    })
    return { corpo: { ok: true } }
  }
  return null
}
