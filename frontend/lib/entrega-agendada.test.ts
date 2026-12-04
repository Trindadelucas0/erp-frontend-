import { describe, expect, it } from 'vitest'
import {
  erroAgendamentoEntrega,
  erroClienteSemCadastro,
  hojeDataCivil,
  normalizarParametrosVendas,
  rotuloAgendamento,
  validarParametrosVendas,
} from './entrega-agendada'
import { montarCorpoOrcamento, orcamentoEmBranco } from './orcamento-api'

const HOJE = '2026-12-03'

describe('erroAgendamentoEntrega', () => {
  it('só exige data e período para "Entregar"', () => {
    expect(erroAgendamentoEntrega('no_ato', '', '', HOJE, 10)).toBeNull()
    expect(erroAgendamentoEntrega('a_retirar', '', '', HOJE, 10)).toBeNull()
    expect(erroAgendamentoEntrega('entregar', '', 'manha', HOJE, 10)).toMatch(/data da entrega/)
    expect(erroAgendamentoEntrega('entregar', '2026-12-05', '', HOJE, 10)).toMatch(/período/)
  })

  it('aceita de hoje até o limite de dias', () => {
    expect(erroAgendamentoEntrega('entregar', HOJE, 'manha', HOJE, 10)).toBeNull()
    expect(erroAgendamentoEntrega('entregar', '2026-12-13', 'tarde', HOJE, 10)).toBeNull()
    expect(erroAgendamentoEntrega('entregar', '2026-12-14', 'tarde', HOJE, 10)).toMatch(/até 13\/12\/2026 \(10 dias/)
    expect(erroAgendamentoEntrega('entregar', '2026-12-02', 'tarde', HOJE, 10)).toMatch(/antes de hoje/)
  })

  it('limite zero: só hoje', () => {
    expect(erroAgendamentoEntrega('entregar', HOJE, 'manha', HOJE, 0)).toBeNull()
    expect(erroAgendamentoEntrega('entregar', '2026-12-04', 'manha', HOJE, 0)).not.toBeNull()
  })
})

describe('parâmetros de vendas', () => {
  it('padrão de 30 dias e validação de 0 a 365 inteiros', () => {
    expect(normalizarParametrosVendas(undefined)).toEqual({ diasMaximoEntrega: 30, permitirClienteSemCadastro: true })
    expect(normalizarParametrosVendas({ diasMaximoEntrega: 7, permitirClienteSemCadastro: false })).toEqual({
      diasMaximoEntrega: 7,
      permitirClienteSemCadastro: false,
    })
    expect(validarParametrosVendas({ diasMaximoEntrega: 5, permitirClienteSemCadastro: 'sim' })).not.toBeNull()
    expect(validarParametrosVendas({ diasMaximoEntrega: 15 })).toBeNull()
    expect(validarParametrosVendas({ diasMaximoEntrega: 1.5 })).not.toBeNull()
    expect(validarParametrosVendas({ diasMaximoEntrega: -1 })).not.toBeNull()
    expect(validarParametrosVendas({ diasMaximoEntrega: 400 })).not.toBeNull()
  })
})

describe('rótulos e corpo', () => {
  it('rótulo da entrega agendada', () => {
    expect(rotuloAgendamento('2026-12-10', 'manha')).toBe('10/12/2026 — Manhã')
    expect(rotuloAgendamento('', 'manha')).toBe('')
  })

  it('hoje pela data local', () => {
    expect(hojeDataCivil(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05')
  })

  it('grava data e período só em "Entregar"', () => {
    const base = { ...orcamentoEmBranco(), dataEntrega: '2026-12-10', periodoEntrega: 'tarde' }
    const vazio = { cep: '', logradouro: '', numero: '', bairro: '', cidade: '', uf: '' }
    const entregar = montarCorpoOrcamento({ ...base, prazoEntrega: 'entregar' }, vazio, '', '')
    expect([entregar.dataEntrega, entregar.periodoEntrega]).toEqual(['2026-12-10', 'tarde'])
    const retirar = montarCorpoOrcamento({ ...base, prazoEntrega: 'a_retirar' }, vazio, '', '')
    expect([retirar.dataEntrega, retirar.periodoEntrega]).toEqual([null, null])
  })
})

describe('Permitir vender para cliente sem cadastro', () => {
  const sim = { diasMaximoEntrega: 30, permitirClienteSemCadastro: true }
  const nao = { diasMaximoEntrega: 30, permitirClienteSemCadastro: false }

  it('sim: aceita cliente digitado', () => {
    expect(erroClienteSemCadastro(sim, { clienteCodigo: '', clienteNome: 'João' }, true)).toBeNull()
  })

  it('não: recusa cliente digitado e aceita cliente do cadastro', () => {
    expect(erroClienteSemCadastro(nao, { clienteCodigo: '', clienteNome: 'João' })).not.toBeNull()
    expect(erroClienteSemCadastro(nao, { clienteCodigo: '123.456.789-09', clienteNome: 'João' })).toBeNull()
  })

  it('não: rascunho sem cliente grava, mas não fecha', () => {
    expect(erroClienteSemCadastro(nao, { clienteCodigo: '', clienteNome: '' })).toBeNull()
    expect(erroClienteSemCadastro(nao, { clienteCodigo: '', clienteNome: '' }, true)).not.toBeNull()
  })
})
