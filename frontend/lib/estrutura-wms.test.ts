import { describe, expect, it } from 'vitest'
import {
  FORM_GERAR_WMS_VAZIO,
  cadastroWmsProntoParaPreview,
  completarCodigoNivelWms,
  corpoGerarEstruturaWms,
  formGerarAPartirDoNo,
} from './estrutura-wms'

describe('corpoGerarEstruturaWms', () => {
  it('no modo um envia o mesmo valor como início e fim', () => {
    const corpo = corpoGerarEstruturaWms({
      ...FORM_GERAR_WMS_VAZIO,
      modo: 'um',
      novoDepartamento: true,
      departamentoCodigo: '14',
      ruaInicio: '7',
      ruaFim: '9',
      predioInicio: '41',
      predioFim: '50',
      nivelInicio: '0',
      nivelFim: '3',
      apartamentoInicio: '203',
      apartamentoFim: '205',
    })
    expect(corpo.departamentoCodigo).toBe('14')
    expect(corpo.departamentoId).toBeUndefined()
    expect(corpo.ruaInicio).toBe('7')
    expect(corpo.ruaFim).toBe('7')
    expect(corpo.predioFim).toBe('41')
    expect(corpo.apartamentoFim).toBe('203')
  })
})

describe('cadastroWmsProntoParaPreview', () => {
  it('exige departamento', () => {
    expect(cadastroWmsProntoParaPreview(FORM_GERAR_WMS_VAZIO)).toBe(false)
    expect(cadastroWmsProntoParaPreview({ ...FORM_GERAR_WMS_VAZIO, departamentoId: 'd1' })).toBe(true)
  })
})

describe('completarCodigoNivelWms', () => {
  it('aplica o padrão de cada nível', () => {
    expect(completarCodigoNivelWms('departamento', '3')).toBe('03')
    expect(completarCodigoNivelWms('rua', '07')).toBe('7')
    expect(completarCodigoNivelWms('apartamento', '12')).toBe('012')
  })
})

describe('formGerarAPartirDoNo', () => {
  it('trava ancestrais da rua e deixa faixa de prédio em diante', () => {
    const arvore = [
      {
        id: 'dep-14',
        nivel: 'departamento',
        codigo: '14',
        nome: 'Hidráulica',
        ativo: true,
        filhos: [
          { id: 'rua-7', nivel: 'rua', codigo: '7', nome: '7', ativo: true, parentId: 'dep-14', filhos: [] },
        ],
      },
    ]
    const form = formGerarAPartirDoNo(arvore, arvore[0]!.filhos![0]!)
    expect(form.departamentoId).toBe('dep-14')
    expect(form.ruaId).toBe('rua-7')
    expect(form.novoDepartamento).toBe(false)
  })
})
