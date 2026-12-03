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
import { CONDICOES_PADRAO, limparCondicao, validarCondicao, type CondicaoPagamento } from '@/lib/financeiro/condicoes-pagamento'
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
    orcamento.ajusteCondicaoPercentual = 0
    return
  }
  orcamento.condicaoPagamentoNome = condicao.nome
  orcamento.formasPagamento = [...condicao.formas]
  // Forma principal (a primeira aceita): o que as telas antigas leem em "condicaoPagamento".
  orcamento.condicaoPagamento = condicao.formas[0] ?? ''
  orcamento.ajusteCondicaoPercentual = condicao.ajustePercentual
  orcamento.prazosBoleto = condicao.formas.includes('boleto') ? [...condicao.prazos] : []
  orcamento.parcelasCredito = condicao.formas.includes('cartao_credito') ? condicao.parcelasMax : null
  if (!condicao.formas.includes('boleto')) orcamento.parametroBoletoId = null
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
