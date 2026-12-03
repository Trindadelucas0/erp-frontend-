import { describe, expect, it } from 'vitest'
import { itemOrcamentoVazio, resumirOrcamento } from '@/lib/orcamento-layout'
import { totalDoOrcamento } from '@/lib/vendas/reabrir-orcamento'
import {
  CONDICOES_PADRAO,
  descreverCondicao,
  lerPrazos,
  limparCondicao,
  opcoesCondicaoOrcamento,
  recusaFormaNaoAceita,
  validarCondicao,
  valorAjusteCondicao,
  valorCondicaoNoSelect,
} from './condicoes-pagamento'

describe('Condições de pagamento', () => {
  it('lê prazos e limpa o que não é da forma', () => {
    expect(lerPrazos('30/60/90')).toEqual([30, 60, 90])
    expect(lerPrazos(' 28 / 56 ')).toEqual([28, 56])
    expect(lerPrazos('')).toEqual([])
    expect(lerPrazos('30,60')).toBeNull()
    // Pix não guarda prazos nem parcelas.
    expect(limparCondicao({ nome: ' Pix ', formas: ['pix'], prazos: [30], parcelasMax: 3 }, 'x')).toMatchObject({ nome: 'Pix', prazos: [], parcelasMax: null })
    // Formato antigo (uma forma, "parcelas") vira a lista; forma repetida/desconhecida some.
    expect(limparCondicao({ nome: 'C', forma: 'cartao_credito', parcelas: 6 } as never, 'c')).toMatchObject({ formas: ['cartao_credito'], parcelasMax: 6 })
    expect(limparCondicao({ nome: 'V', formas: ['boleto', 'pix', 'pix', 'cheque'] as never, prazos: [30] }, 'v').formas).toEqual(['pix', 'boleto'])
  })

  it('validações', () => {
    const base = limparCondicao({ nome: 'Boleto 30/60', formas: ['boleto'], prazos: [30, 60] }, 'b')
    expect(validarCondicao(base)).toBe('')
    expect(validarCondicao({ ...base, formas: [] })).toMatch(/pelo menos uma forma/)
    expect(validarCondicao({ ...base, prazos: [] })).toMatch(/prazos/)
    expect(validarCondicao({ ...base, prazos: [60, 30] })).toMatch(/crescentes/)
    expect(validarCondicao({ ...base, nome: '' })).toMatch(/nome/)
    expect(validarCondicao({ ...base, ajustePercentual: 80 })).toMatch(/50%/)
    expect(validarCondicao(limparCondicao({ nome: 'Crédito', formas: ['cartao_credito'], parcelasMax: 0 }, 'c'))).toMatch(/máximo de parcelas/)
    expect(validarCondicao({ ...base, id: 'outra', nome: 'boleto 30/60' }, [base])).toMatch(/Já existe/)
    expect(CONDICOES_PADRAO.every((c) => validarCondicao(c, CONDICOES_PADRAO) === '')).toBe(true)
  })

  it('recebimento só aceita as formas da condição', () => {
    expect(recusaFormaNaoAceita(['pix', 'boleto'], 'pix')).toBe('')
    expect(recusaFormaNaoAceita(['pix', 'boleto'], 'dinheiro')).toBe('Dinheiro não é aceito na condição deste orçamento. Formas aceitas: Pix, Boleto.')
    // Orçamento antigo (sem lista): qualquer forma.
    expect(recusaFormaNaoAceita([], 'dinheiro')).toBe('')
  })

  it('descrição e ajuste no total', () => {
    expect(descreverCondicao({ formas: ['boleto'], prazos: [30, 60, 90], parcelasMax: null, ajustePercentual: 0 })).toBe('Boleto · boleto 30/60/90 dias')
    expect(descreverCondicao({ formas: ['pix'], prazos: [], parcelasMax: null, ajustePercentual: -5 })).toBe('Pix · desconto de 5%')
    expect(descreverCondicao({ formas: ['pix', 'cartao_credito'], prazos: [], parcelasMax: 10, ajustePercentual: 3 })).toBe('Pix, Cartão de Crédito · crédito em até 10x · acréscimo de 3%')
    expect(valorAjusteCondicao(1000, -5)).toBe(-50)
    expect(valorAjusteCondicao(647.8, 3)).toBe(19.43)
    expect(valorAjusteCondicao(1000, 0)).toBe(0)
  })

  it('campo do orçamento: ativas, a inativa salva e a forma antiga', () => {
    const lista = [
      ...CONDICOES_PADRAO,
      { ...CONDICOES_PADRAO[1], id: 'pix-velho', nome: 'Pix 10% off', ajustePercentual: -10, ativa: false },
    ]
    const ativas = opcoesCondicaoOrcamento(lista, { condicaoPagamento: '' })
    expect(ativas.map((o) => o.value)).toEqual(CONDICOES_PADRAO.map((c) => c.id))
    expect(opcoesCondicaoOrcamento(lista, { condicaoPagamento: 'pix', condicaoPagamentoId: 'pix-velho' }).at(-1)).toEqual({ value: 'pix-velho', label: 'Pix 10% off (inativa)' })
    expect(valorCondicaoNoSelect({ condicaoPagamento: 'boleto' })).toBe('forma:boleto')
    expect(opcoesCondicaoOrcamento(lista, { condicaoPagamento: 'boleto' }).at(-1)?.label).toMatch(/^Boleto \(anterior/)
  })
})

describe('Resumo do orçamento com a condição', () => {
  it('soma o acréscimo / subtrai o desconto sobre os produtos', () => {
    const item = { ...itemOrcamentoVazio('1'), codigo: 'A', quantidade: 2, precoUnitario: 50, percentualDesconto: 10 }
    const base = { itens: [item], descontoTotal: 0, valorFrete: 20, outrasDespesas: 0 }
    expect(resumirOrcamento({ ...base, ajusteCondicaoPercentual: -5 })).toMatchObject({ ajusteCondicao: -4.5, total: 105.5 })
    expect(resumirOrcamento({ ...base, ajusteCondicaoPercentual: 3 })).toMatchObject({ ajusteCondicao: 2.7, total: 112.7 })
    expect(resumirOrcamento(base)).toMatchObject({ ajusteCondicao: 0, total: 110 })
    // Mesma conta do servidor.
    expect(totalDoOrcamento({ ...base, ajusteCondicaoPercentual: -5 })).toBe(105.5)
  })
})
