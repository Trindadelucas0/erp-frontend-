import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { ErroRecebimento, gerarContasDaVenda, gerarRecebiveisCartao, lancarDevolucaoNoFinanceiro } from '@/lib/servidor/financeiro-vendas'
import {
  cartaoDoRecebimento,
  conferirPartes,
  emitirBoletosDaVenda,
  lancarDinheiroNoTurno,
  lancarPartes,
  partesParaRegistro,
} from '@/lib/servidor/recebimento'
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

describe('Pagamento em até 3 formas', () => {
  const contexto = { total: 300, formasAceitas: [] as string[], parcelasMaximas: 0, usuarioId: 'u1', hoje: '2026-12-03' }

  function comTurno(): Banco {
    const banco = bancoBase()
    ;(banco.turnosCaixa as Registro[]).push({ id: 't1', numero: 1, status: 'aberto', operadorId: 'u1', valorAbertura: 0, entradas: [] })
    ;(banco.cartoesPagamento as Registro[]).push({
      id: 'car2',
      bandeira: 'master',
      tipo: 'credito',
      nomeExibicao: 'Master Crédito',
      ativo: true,
      permitirParcelamento: false,
      adquirenteId: 'adq1',
      taxas: [{ numeroParcelas: 1, taxaPercentual: 2, prazoDias: 30, valorFixo: 0 }],
    })
    return banco
  }

  it('confere soma, formas repetidas, turno e limite de 3', () => {
    const banco = comTurno()
    const falta = conferirPartes(banco, [{ forma: 'dinheiro', valor: 100 }, { forma: 'pix', valor: 150 }], contexto)
    expect(falta).toEqual({ erro: expect.stringMatching(/faltam R\$\s?50,00/) })
    const passa = conferirPartes(banco, [{ forma: 'dinheiro', valor: 200 }, { forma: 'pix', valor: 150 }], contexto)
    expect(passa).toEqual({ erro: expect.stringMatching(/passam R\$\s?50,00/) })
    expect(conferirPartes(banco, [{ forma: 'pix', valor: 100 }, { forma: 'pix', valor: 200 }], contexto)).toEqual({ erro: 'Use o Pix em uma parte só.' })
    const quatro = Array.from({ length: 4 }, () => ({ forma: 'cartao_credito', valor: 75, cartaoId: 'car2' }))
    expect(conferirPartes(banco, quatro, contexto)).toEqual({ erro: expect.stringMatching(/no máximo 3/) })
    expect(conferirPartes(bancoBase(), [{ forma: 'dinheiro', valor: 100 }, { forma: 'pix', valor: 200 }], contexto)).toEqual({
      erro: expect.stringMatching(/Abra o turno/),
    })
    expect(conferirPartes(banco, [{ forma: 'dinheiro', valor: 100, valorRecebido: 50 }, { forma: 'pix', valor: 200 }], contexto)).toEqual({
      erro: expect.stringMatching(/menor que o valor/),
    })
    // Forma fora da condição do orçamento é recusada.
    const soPix = conferirPartes(banco, [{ forma: 'dinheiro', valor: 100 }, { forma: 'pix', valor: 200 }], { ...contexto, formasAceitas: ['pix'] })
    expect('erro' in soPix).toBe(true)
  })

  it('dinheiro + dois cartões: conta paga no turno e contas de cada adquirente', () => {
    const banco = comTurno()
    const p = pedido()
    gerarContasDaVenda(banco, p, { pago: false }) // pedido fechado antes: a conta do cliente vai ser trocada
    const r = conferirPartes(
      banco,
      [
        { forma: 'dinheiro', valor: 100, valorRecebido: 120 },
        { forma: 'cartao_credito', valor: 120, cartaoId: 'car1', numeroParcelas: 2 },
        { forma: 'cartao_credito', valor: 80, cartaoId: 'car2' },
      ],
      contexto
    )
    if ('erro' in r) throw new Error(r.erro)
    expect(r.partes[0].troco).toBe(20)
    expect(r.turno?.id).toBe('t1')
    lancarPartes(banco, p, r.partes, r.turno)

    const contas = banco.contasAReceber as Registro[]
    const ativas = contas.filter((c) => c.status !== 'cancelado')
    expect(contas.filter((c) => c.status === 'cancelado')).toHaveLength(1)
    const dinheiro = ativas.filter((c) => !c.cartao)
    expect(dinheiro).toHaveLength(1)
    expect(dinheiro[0]).toMatchObject({ valorTotal: 100, status: 'pago', turnoCaixaId: 't1' })
    const cartao = ativas.filter((c) => c.cartao)
    expect(cartao).toHaveLength(3) // 2 parcelas do Visa + 1 do Master
    expect(cartao.reduce((s, c) => s + Number(c.valorTotal), 0)).toBe(200)
    const entradas = (banco.turnosCaixa as Registro[])[0].entradas as Registro[]
    expect(entradas).toHaveLength(1)
    expect(entradas[0].valor).toBe(100)
    expect(partesParaRegistro(r.partes)[2]).toMatchObject({ forma: 'cartao_credito', cartaoId: 'car2', valor: 80 })
  })

  it('Pix + boleto: só a parte do boleto fica em aberto com boleto', () => {
    const banco = comTurno()
    const p = pedido({ prazosBoleto: [30] })
    const r = conferirPartes(banco, [{ forma: 'pix', valor: 100 }, { forma: 'boleto', valor: 200 }], contexto)
    if ('erro' in r) throw new Error(r.erro)
    const boletos = lancarPartes(banco, p, r.partes, r.turno)
    expect(boletos).toHaveLength(1)
    const contas = banco.contasAReceber as Registro[]
    expect(contas.find((c) => c.status === 'pago')).toMatchObject({ valorTotal: 100 })
    expect(contas.find((c) => c.boleto)).toMatchObject({ valorTotal: 200, status: 'aberto' })
  })
})
