import { describe, expect, it } from 'vitest'
import {
  METAS_PADRAO,
  calcularIndicadores,
  compararEnderecos,
  formatarDuracao,
  metaDaMissaoSeg,
  tempoLiquidoSeg,
  validarMetas,
  type MissaoRegistro,
} from '@/lib/missoes-separacao'

describe('Missão de separação — regras', () => {
  it('ordem do caminho: endereço crescente com números, sem endereço por último', () => {
    const lista = ['A-01-10', null, 'A-01-02', 'B-01-01']
    expect([...lista].sort(compararEnderecos)).toEqual(['A-01-02', 'A-01-10', 'B-01-01', null])
  })

  it('meta = base + itens × tempo por item + unidades × tempo por unidade', () => {
    expect(metaDaMissaoSeg(METAS_PADRAO, 3, 10)).toBe(60 + 3 * 45 + 10 * 3)
  })

  it('valida as metas e recusa valores fora da faixa', () => {
    expect(validarMetas({ tempoPorItemSeg: 0 })).toEqual({ erro: expect.stringMatching(/Tempo por item/) })
    expect(validarMetas({ prazoAceiteSeg: 120 })).toEqual({ metas: { ...METAS_PADRAO, prazoAceiteSeg: 120 } })
  })

  it('tempo líquido desconta as pausas (inclusive a que está aberta)', () => {
    const base = { aceitaEm: '2026-12-03T10:00:00.000Z', concluidaEm: '2026-12-03T10:10:00.000Z' }
    const pausas = [{ inicio: '2026-12-03T10:02:00.000Z', fim: '2026-12-03T10:05:00.000Z', motivo: 'Banheiro', observacao: null }]
    expect(tempoLiquidoSeg({ ...base, pausas })).toBe(7 * 60)
    const aberta = [{ inicio: '2026-12-03T10:04:00.000Z', fim: null, motivo: 'Refeição', observacao: null }]
    expect(tempoLiquidoSeg({ aceitaEm: base.aceitaEm, pausas: aberta }, new Date('2026-12-03T10:06:00.000Z'))).toBe(4 * 60)
    expect(tempoLiquidoSeg({ aceitaEm: null })).toBeNull()
  })

  it('formata durações em texto', () => {
    expect(formatarDuracao(40)).toBe('40 s')
    expect(formatarDuracao(725)).toBe('12 min 05 s')
    expect(formatarDuracao(3900)).toBe('1 h 05 min')
    expect(formatarDuracao(null)).toBe('—')
  })

  it('indicadores: itens/h, no prazo, precisão, recusas e expiradas por pessoa', () => {
    const m = (extra: Partial<MissaoRegistro>): MissaoRegistro => ({
      id: 'x',
      numero: 1,
      status: 'concluida',
      pedidoVendaId: null,
      pedidoVendaNumero: null,
      clienteNome: null,
      modalidade: null,
      prioridade: 2,
      requisicaoIds: [],
      responsavelId: 'f1',
      responsavelNome: 'Ana',
      convocadaEm: '2026-12-03T13:00:00.000Z',
      prazoAceiteEm: null,
      aceitaEm: '2026-12-03T13:00:30.000Z',
      concluidaEm: '2026-12-03T13:30:30.000Z',
      pausas: [],
      recusas: [],
      erros: [],
      leiturasCertas: 0,
      createdAt: '',
      updatedAt: '',
      ...extra,
    })
    const lista = [
      m({ itens: 4, unidades: 10, tempoLiquidoSeg: 1800, noPrazo: true, leiturasCertas: 18, erros: [{ em: '', tipo: 'produto', valor: 'x', requisicaoId: 'r' }, { em: '', tipo: 'endereco', valor: 'y', requisicaoId: 'r' }] }),
      m({ itens: 2, unidades: 2, tempoLiquidoSeg: 1800, noPrazo: false, leiturasCertas: 4 }),
      m({ status: 'aguardando', responsavelId: null, recusas: [{ pessoaId: 'f1', pessoaNome: 'Ana', motivo: 'x', em: '2026-12-03T14:00:00.000Z', automatica: true }] }),
      m({ responsavelId: 'f2', itens: 9, tempoLiquidoSeg: 600 }),
    ]
    const r = calcularIndicadores(lista, { de: '2026-12-03', ate: '2026-12-03' }, 'f1')
    expect(r).toMatchObject({ missoes: 2, itens: 6, unidades: 12, itensPorHora: 6, noPrazoPct: 50, precisaoPct: 91.7, erros: 2, expiradas: 1, recusas: 0, tempoMedioAceiteSeg: 30 })
    expect(calcularIndicadores(lista, { de: '2026-12-04', ate: '2026-12-04' }, 'f1').missoes).toBe(0)
  })
})
