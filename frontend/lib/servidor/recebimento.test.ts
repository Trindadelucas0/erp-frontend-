import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { ErroRecebimento, gerarContasDaVenda, gerarRecebiveisCartao, lancarDevolucaoNoFinanceiro } from '@/lib/servidor/financeiro-vendas'
import { cartaoDoRecebimento, emitirBoletosDaVenda, lancarDinheiroNoTurno } from '@/lib/servidor/recebimento'
import { calcularRecebiveisCartao } from '@/lib/financeiro/recebimento-cartao'

function bancoBase(): Banco {
  return {
    clientes: [{ id: 'cli1', nome: 'Padaria Boa' }],
    adquirentes: [{ id: 'adq1', nome: 'Cielo', ativo: true }],
    cartoesPagamento: [
      {
        id: 'car1',
        bandeira: 'visa',
        tipo: 'credito',
        nomeExibicao: 'Visa Crédito',
        ativo: true,
        permitirParcelamento: true,
        adquirenteId: 'adq1',
        taxas: [{ numeroParcelas: 2, taxaPercentual: 4, prazoDias: 30, valorFixo: 0 }],
      },
    ],
    parametrosBoleto: [
      { id: 'pb1', nome: 'Itaú teste', ativo: true, padrao: true, banco: 'itau', ambiente: 'homologacao', permitirParcelamento: true, quantidadeMaximaParcelas: 3 },
    ],
    contasAReceber: [],
    contasAPagar: [],
    planosFinanceiros: [],
    turnosCaixa: [],
  } as unknown as Banco
}

const pedido = (extra: Partial<Registro> = {}): Registro => ({ id: 'ped1', numero: 12, clienteId: 'cli1', clienteNome: 'Padaria Boa', total: 300, data: '2026-12-03', ...extra })

describe('Financeiro do recebimento', () => {
  it('cartão: contas da adquirente com retenção e as do cliente canceladas', () => {
    const banco = bancoBase()
    const p = pedido()
    gerarContasDaVenda(banco, p, { pago: false }) // pedido fechado antes pelo vendedor
    const cartao = cartaoDoRecebimento(banco, 'cartao_credito', undefined)
    const r = calcularRecebiveisCartao(cartao, 300, 2, '2026-12-03')
    if ('erro' in r) throw new Error(r.erro)
    const criadas = gerarRecebiveisCartao(banco, p, cartao, r, 'cartao_credito')
    expect(criadas).toHaveLength(2)
    expect(criadas[0]).toMatchObject({ valorTotal: 150, valorDesconto: 6, valorLiquido: 144, saldoDevedor: 144, vencimento: '2027-01-02' })
    expect((criadas[0].pessoa as { nome: string }).nome).toBe('Cielo')
    const doCliente = (banco.contasAReceber as Registro[]).filter((c) => !c.cartao)
    expect(doCliente.every((c) => c.status === 'cancelado')).toBe(true)
    // Devolução não abate o que a adquirente deve: vira reembolso ao cliente.
    const dev = lancarDevolucaoNoFinanceiro(banco, { id: 'd1', numero: '1', pedidoId: 'ped1', total: 50 }, p)
    expect(dev.abatido).toBe(0)
    expect(dev.reembolso?.valorTotal).toBe(50)
  })

  it('cartão sem configuração do tipo explica o que fazer', () => {
    expect(() => cartaoDoRecebimento(bancoBase(), 'cartao_debito', undefined)).toThrow(/Cartões de pagamento/)
  })

  it('boleto: gera nosso número e linha digitável por parcela, só em homologação', () => {
    const banco = bancoBase()
    const p = pedido({ prazosBoleto: [30, 60] })
    gerarContasDaVenda(banco, p, { pago: false })
    const boletos = emitirBoletosDaVenda(banco, p)
    expect(boletos.map((b) => b.nossoNumero)).toEqual(['0000000001', '0000000002'])
    expect(boletos[0].linhaDigitavel.replace(/\D/g, '')).toHaveLength(47)
    expect((banco.contasAReceber as Registro[])[0].boleto).toMatchObject({ ambiente: 'homologacao', codigoBanco: '341' })

    const producao = bancoBase()
    ;(producao.parametrosBoleto as Registro[])[0].ambiente = 'producao'
    gerarContasDaVenda(producao, p, { pago: false })
    expect(() => emitirBoletosDaVenda(producao, p)).toThrow(ErroRecebimento)
  })

  it('boleto respeita o limite de parcelas do parâmetro', () => {
    const banco = bancoBase()
    const p = pedido({ prazosBoleto: [30, 60, 90, 120] })
    gerarContasDaVenda(banco, p, { pago: false })
    expect(() => emitirBoletosDaVenda(banco, p)).toThrow(/até 3 parcelas/)
  })

  it('dinheiro entra no turno do caixa', () => {
    const banco = bancoBase()
    const turno: Registro = { id: 't1', numero: 1, status: 'aberto', operadorId: 'u1', valorAbertura: 100, entradas: [] }
    ;(banco.turnosCaixa as Registro[]).push(turno)
    const p = pedido()
    gerarContasDaVenda(banco, p, { pago: true, forma: 'dinheiro' })
    lancarDinheiroNoTurno(banco, turno, p, 300)
    expect(turno.entradas).toHaveLength(1)
    const conta = (banco.contasAReceber as Registro[])[0]
    expect(conta.turnoCaixaId).toBe('t1')
    expect((conta.baixas as Registro[])[0].turnoCaixaId).toBe('t1')
  })
})
