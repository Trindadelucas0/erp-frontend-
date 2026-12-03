import { describe, expect, it } from 'vitest'
import type { Banco } from '@/lib/servidor/banco-json'
import { faltaDeEstoque } from '@/lib/servidor/estoque'

function banco(permiteEstoqueNegativo?: boolean): Banco {
  return {
    produtos: [{ id: 'p1', sku: '000001', nomeVenda: 'Martelo', estoque: 2, permiteEstoqueNegativo }],
    pedidosVenda: [],
  } as unknown as Banco
}

describe('faltaDeEstoque (orçamento → pedido)', () => {
  const itens = [{ produtoId: 'p1', quantidade: 5 }]

  it('recusa quando falta estoque e o produto não permite estoque negativo', () => {
    expect(faltaDeEstoque(banco(false), itens, { disponivel: true })).toHaveLength(1)
    expect(faltaDeEstoque(banco(undefined), itens, { disponivel: true })).toHaveLength(1)
  })

  it('deixa passar quando o produto permite estoque negativo', () => {
    expect(faltaDeEstoque(banco(true), itens, { disponivel: true })).toEqual([])
  })

  it('deixa passar quando há estoque', () => {
    expect(faltaDeEstoque(banco(false), [{ produtoId: 'p1', quantidade: 2 }], { disponivel: true })).toEqual([])
  })
})
