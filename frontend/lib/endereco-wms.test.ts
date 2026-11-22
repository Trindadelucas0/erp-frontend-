import { describe, expect, it } from 'vitest'
import {
  mascaraParteEnderecoWms,
  montarCodigoEnderecoWms,
  montarDetalheEnderecoWms,
  normalizarParteEnderecoWms,
  segmentosCodigoEnderecoWms,
  validarParteEnderecoWms,
} from './endereco-wms'

describe('partes do endereço', () => {
  it('limita os dígitos de cada parte', () => {
    expect(mascaraParteEnderecoWms('departamento', '1a45')).toBe('14')
    expect(mascaraParteEnderecoWms('rua', '123')).toBe('12')
    expect(mascaraParteEnderecoWms('predio', '417')).toBe('41')
    expect(mascaraParteEnderecoWms('nivel', '05')).toBe('0')
    expect(mascaraParteEnderecoWms('apartamento', '2031')).toBe('203')
  })

  it('completa departamento e apartamento e tira zeros de rua e prédio', () => {
    expect(normalizarParteEnderecoWms('departamento', '5')).toBe('05')
    expect(normalizarParteEnderecoWms('rua', '07')).toBe('7')
    expect(normalizarParteEnderecoWms('predio', '04')).toBe('4')
    expect(normalizarParteEnderecoWms('nivel', '0')).toBe('0')
    expect(normalizarParteEnderecoWms('apartamento', '5')).toBe('005')
    expect(normalizarParteEnderecoWms('rua', '')).toBe('')
  })

  it('valida tamanho e só números', () => {
    expect(validarParteEnderecoWms('rua', '7')).toBe('')
    expect(validarParteEnderecoWms('rua', '123')).toMatch(/até 2 dígitos/)
    expect(validarParteEnderecoWms('nivel', '12')).toMatch(/1 dígito/)
    expect(validarParteEnderecoWms('apartamento', 'A1')).toMatch(/só números/)
    expect(validarParteEnderecoWms('departamento', '')).toMatch(/Informe/)
  })
})

describe('código completo', () => {
  it('monta DEP-RUA-PRÉDIO-NÍVEL-APTO', () => {
    expect(
      montarCodigoEnderecoWms({ departamento: '14', rua: '07', predio: '41', nivel: '0', apartamento: '203' })
    ).toBe('14-7-41-0-203')
    expect(
      montarCodigoEnderecoWms({ departamento: '14', rua: '', predio: '41', nivel: '0', apartamento: '203' })
    ).toBeNull()
  })

  it('separa o código em partes', () => {
    expect(segmentosCodigoEnderecoWms('13-6-77-0-202')).toEqual({
      departamento: '13',
      rua: '6',
      predio: '77',
      nivel: '0',
      apartamento: '202',
    })
    expect(segmentosCodigoEnderecoWms('A-RC-20-01-2-05')).toBeNull()
  })
})

describe('montarDetalheEnderecoWms', () => {
  it('expande 14-7-41-0-203 com tipo', () => {
    const d = montarDetalheEnderecoWms({ codigoCompleto: '14-7-41-0-203', tipoEndereco: 'CX' })
    expect(d?.codigo).toBe('14-7-41-0-203')
    expect(d?.caminho).toBe('Departamento 14 · Rua 7 · Prédio 41 · Nível 0 · Apartamento 203')
    expect(d?.tipo).toBe('CX — Caixa')
  })
})
