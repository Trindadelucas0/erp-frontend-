import { describe, expect, it } from 'vitest'
import { comissaoDoFuncionario } from './vendas-gestao'
import type { Banco } from './banco-json'

/** Banco em memória: dois pedidos fechados da Ana em dezembro, um para cada cliente. */
function bancoDeTeste(calculaComissaoDoCliente2: boolean | undefined): Banco {
  return {
    configComissaoVendas: {
      ativo: true,
      momento: 'fechado',
      descontarDevolucoes: true,
      regras: [{ id: 'g', nome: 'Geral', vendedorIds: [], tipo: 'percentual', percentual: 2, faixas: [], produtosEspeciais: [] }],
    },
    funcionarios: [{ id: 'ana', nome: 'Ana' }],
    produtos: [{ id: 'p1', sku: '1', flagComissao: true }],
    clientes: [
      { id: 'c1', nome: 'Cliente 1', calculaComissao: true },
      { id: 'c2', nome: 'Cliente 2', ...(calculaComissaoDoCliente2 === undefined ? {} : { calculaComissao: calculaComissaoDoCliente2 }) },
    ],
    pedidosVenda: [
      { id: 'pv1', numero: '1', data: '2026-12-05', vendedorId: 'ana', clienteId: 'c1', itens: [{ produtoId: 'p1', total: 1000 }] },
      { id: 'pv2', numero: '2', data: '2026-12-06', vendedorId: 'ana', clienteId: 'c2', itens: [{ produtoId: 'p1', total: 1000 }] },
    ],
    devolucoesVenda: [{ id: 'd1', pedidoId: 'pv2', data: '2026-12-07', status: 'concluida', total: 500 }],
  } as unknown as Banco
}

describe('Comissão do funcionário (contracheque e relatório)', () => {
  it('cliente marcado "não calcula comissão" fica fora, com a devolução dele', () => {
    // Só o pedido do cliente 1 conta: 1.000 × 2%. A devolução do cliente 2 não abate nada.
    expect(comissaoDoFuncionario(bancoDeTeste(false), 'ana', '2026-12')).toMatchObject({ base: 1000, comissao: 20 })
  })

  it('cliente marcado "sim" ou sem a marcação: entra normalmente', () => {
    // 2.000 vendidos − 500 devolvidos = 1.500 × 2%.
    expect(comissaoDoFuncionario(bancoDeTeste(true), 'ana', '2026-12')).toMatchObject({ base: 1500, comissao: 30 })
    expect(comissaoDoFuncionario(bancoDeTeste(undefined), 'ana', '2026-12')).toMatchObject({ base: 1500, comissao: 30 })
  })
})
