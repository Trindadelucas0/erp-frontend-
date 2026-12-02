import { describe, expect, it } from 'vitest'
import { CONFIG_COMISSAO_PADRAO, calcularComissaoVendedor, comissaoPelaRegra, completarConfigComissao, validarConfigComissao } from './comissao'
import { melhorPromocao, precoNaPromocao, situacaoPromocao, validarPromocao, type Promocao } from './promocoes'
import { contatoAtrasado, situacaoCrm } from './crm'
import { avisosMeta, metaVazia, progresso, validarMeta } from './metas'

describe('Comissão de vendas', () => {
  const faixas = { tipo: 'faixas' as const, percentual: 0, faixas: [{ ate: 50000, percentual: 1 }, { ate: null, percentual: 2 }] }

  it('percentual fixo e faixas progressivas', () => {
    expect(comissaoPelaRegra({ tipo: 'percentual', percentual: 2, faixas: [] }, 10000)).toBe(200)
    // 50.000 × 1% + 30.000 × 2%
    expect(comissaoPelaRegra(faixas, 80000)).toBe(1100)
    expect(comissaoPelaRegra(faixas, 0)).toBe(0)
  })

  it('configuração antiga (regra geral + exceção) vira regras; devoluções, produto sem flag e desconto alto', () => {
    const c = completarConfigComissao({
      excecoes: [{ vendedorId: 'v2', ...faixas }],
      descontoLimite: 10,
      percentualComDescontoAlto: 0.5,
    })
    expect(c.regras.map((r) => r.nome)).toEqual(['Regra geral', 'Regra do vendedor'])
    const itens = [
      { valor: 1000, percentualDesconto: 0, geraComissao: true },
      { valor: 500, percentualDesconto: 15, geraComissao: true },
      // Produto sem "Gera comissão": fica de fora sempre.
      { valor: 9999, percentualDesconto: 0, geraComissao: false },
    ]
    const r = calcularComissaoVendedor(c, 'v1', itens, 200)
    expect(r.baseRegra).toBe(800)
    expect(r.baseDescontoAlto).toBe(500)
    expect(r.baseSemComissao).toBe(9999)
    expect(r.comissao).toBe(16 + 2.5)
    expect(calcularComissaoVendedor(c, 'v2', itens, 0).comissao).toBe(10 + 2.5)
  })

  it('várias regras: a do produto vale mais que a geral, e produto sem flag nunca paga', () => {
    const c = completarConfigComissao({
      regras: [
        { id: 'g', nome: 'Geral', vendedorIds: [], produtoIds: [], tipo: 'percentual', percentual: 2, faixas: [] },
        { id: 'ferr', nome: 'Ferramentas', vendedorIds: [], produtoIds: ['furadeira', 'serra'], tipo: 'percentual', percentual: 5, faixas: [] },
        { id: 'ana', nome: 'Ana', vendedorIds: ['ana'], produtoIds: [], tipo: 'percentual', percentual: 3, faixas: [] },
        { id: 'ana-ferr', nome: 'Ana ferramentas', vendedorIds: ['ana'], produtoIds: ['furadeira'], tipo: 'percentual', percentual: 7, faixas: [] },
      ],
    })
    const itens = [
      { valor: 1000, percentualDesconto: 0, geraComissao: true, produtoId: 'cimento' },
      { valor: 1000, percentualDesconto: 0, geraComissao: true, produtoId: 'furadeira' },
      { valor: 1000, percentualDesconto: 0, geraComissao: false, produtoId: 'serra' },
    ]
    // Bruno: cimento 2% (geral) + furadeira 5% (ferramentas); a serra não tem "Gera comissão".
    const bruno = calcularComissaoVendedor(c, 'bruno', itens, 0)
    expect(bruno.comissao).toBe(20 + 50)
    expect(bruno.porRegra.map((x) => x.regra.id).sort()).toEqual(['ferr', 'g'])
    // Ana: cimento 3% (dela) + furadeira 7% (dela, do produto).
    expect(calcularComissaoVendedor(c, 'ana', itens, 0).comissao).toBe(30 + 70)
    // Devolução sai proporcional das bases (1.000 de 2.000 = metade de cada).
    expect(calcularComissaoVendedor(c, 'bruno', itens, 1000).comissao).toBe(10 + 25)
  })

  it('validação', () => {
    expect(validarConfigComissao(CONFIG_COMISSAO_PADRAO)).toBe('')
    const regra = CONFIG_COMISSAO_PADRAO.regras[0]
    expect(validarConfigComissao({ ...CONFIG_COMISSAO_PADRAO, regras: [{ ...regra, tipo: 'faixas', faixas: [{ ate: 100, percentual: 1 }] }] })).toMatch(/última faixa/)
    expect(validarConfigComissao({ ...CONFIG_COMISSAO_PADRAO, regras: [{ ...regra, nome: '' }] })).toMatch(/nome/)
    expect(validarConfigComissao({ ...CONFIG_COMISSAO_PADRAO, regras: [regra, { ...regra, id: 'outra', nome: 'Outra' }] })).toMatch(/mesmos vendedores e produtos/)
    expect(validarConfigComissao({ ...CONFIG_COMISSAO_PADRAO, regras: [] })).toMatch(/pelo menos uma/)
    expect(validarConfigComissao({ ...CONFIG_COMISSAO_PADRAO, descontoLimite: 10 })).toMatch(/desconto limite/)
  })
})

describe('Promoções', () => {
  const produtos = [{ id: 'p1', nome: 'Cimento', precoVenda: 40, precoCusto: 30 }]
  const base: Promocao = { id: 'x', nome: 'Semana', ativo: true, inicio: '2026-12-01', fim: '2026-12-07', tipo: 'percentual', valor: 10, produtoIds: ['p1'], observacoes: '' }

  it('preço promocional e trava de custo', () => {
    expect(precoNaPromocao(base, 40)).toBe(36)
    expect(validarPromocao(base, produtos)).toBe('')
    expect(validarPromocao({ ...base, valor: 30 }, produtos)).toMatch(/abaixo do custo/)
    expect(validarPromocao({ ...base, fim: '2026-11-01' }, produtos)).toMatch(/fim/)
  })

  it('vigência e melhor preço', () => {
    expect(situacaoPromocao(base, '2026-11-30')).toBe('agendada')
    expect(situacaoPromocao(base, '2026-12-03')).toBe('vigente')
    expect(situacaoPromocao(base, '2026-12-08')).toBe('encerrada')
    const fixo: Promocao = { ...base, id: 'y', tipo: 'preco_fixo', valor: 35 }
    expect(melhorPromocao([base, fixo], 'p1', 40, '2026-12-03')?.preco).toBe(35)
    expect(melhorPromocao([base], 'p1', 40, '2026-12-10')).toBeNull()
  })
})

describe('Metas de vendas', () => {
  it('validação e aviso da soma', () => {
    const m = { ...metaVazia('2026-12'), geral: 100000, porVendedor: { a: 40000, b: 40000 } }
    expect(validarMeta(m)).toBe('')
    expect(validarMeta({ ...m, geral: -1 })).toMatch(/negativa/)
    expect(avisosMeta(m)[0]).toMatch(/falta/)
    expect(avisosMeta({ ...m, porVendedor: { a: 60000, b: 50000 } })[0]).toMatch(/passa/)
    expect(avisosMeta({ ...m, porVendedor: { a: 50000, b: 50000 } })).toEqual([])
  })

  it('percentual, projeção e quanto falta por dia', () => {
    // dia 10 de dezembro (31 dias): vendeu 30 mil de 100 mil
    const p = progresso(100000, 30000, '2026-12', '2026-12-10')
    expect(p.percentual).toBe(30)
    expect(p.projecao).toBe(93000)
    expect(p.faltaPorDia).toBe(Math.round((70000 / 22) * 100) / 100)
    expect(progresso(100000, 120000, '2026-11', '2026-12-10').projecao).toBe(120000)
    expect(progresso(null, 5000, '2026-12', '2026-12-10').percentual).toBeNull()
  })
})

describe('CRM dos orçamentos', () => {
  it('situação e contato atrasado', () => {
    expect(situacaoCrm({ status: 'convertido' }, '2026-12-02')).toBe('ganho')
    expect(situacaoCrm({ status: 'perdido' }, '2026-12-02')).toBe('perdido')
    expect(situacaoCrm({ status: 'em_aberto', validade: '2026-12-01' }, '2026-12-02')).toBe('vencido')
    expect(situacaoCrm({ status: 'em_aberto', validade: '2026-12-05' }, '2026-12-02')).toBe('negociacao')
    expect(contatoAtrasado({ status: 'em_aberto', validade: '2026-12-09', crm: { proximoContato: '2026-12-01' } }, '2026-12-02')).toBe(true)
  })
})
