import { describe, expect, it } from 'vitest'
import { CONFIG_FRETE_PADRAO, calcularFrete, custoHora, validarConfigFrete, type ConfigFrete } from './frete'

const config: ConfigFrete = {
  ...CONFIG_FRETE_PADRAO,
  precoDieselLitro: 6,
  consumoKmPorLitro: 5,
  custoMotoristaMensal: 4400,
  custoAjudanteMensal: 2200,
  horasTrabalhoMes: 220,
  desgastePorKm: 0.5,
  velocidadeMediaKmH: 40,
  tempoCargaDescargaMin: 30,
  idaEVolta: true,
  margemPercentual: 20,
  freteMinimo: 0,
}

describe('frete', () => {
  it('custo por hora da equipe', () => {
    expect(custoHora(4400, 220)).toBe(20)
  })

  it('ida e volta com tempo estimado pela velocidade', () => {
    const r = calcularFrete(config, { distanciaKm: 50, ajudantes: 1 })
    // 100 km; 2h30 de viagem + 30 min = 3h
    expect(r.kmTotal).toBe(100)
    expect(r.horasTotal).toBe(3)
    expect(r.tempoEstimado).toBe(true)
    const v = Object.fromEntries(r.linhas.map((l) => [l.chave, l.valor]))
    expect(v).toEqual({ combustivel: 120, desgaste: 50, motorista: 60, ajudantes: 30 })
    expect(r.custo).toBe(260)
    expect(r.preco).toBe(312)
    expect(r.custoPorKm).toBe(2.6)
  })

  it('usa o tempo informado (trânsito) e soma pedágio', () => {
    const r = calcularFrete({ ...config, idaEVolta: false, margemPercentual: 0 }, { distanciaKm: 20, tempoViagemMin: 90, ajudantes: 0, pedagio: 12.5 })
    expect(r.horasTotal).toBe(2)
    expect(r.linhas.find((l) => l.chave === 'motorista')?.valor).toBe(40)
    expect(r.linhas.some((l) => l.chave === 'ajudantes')).toBe(false)
    expect(r.custo).toBe(24 + 10 + 40 + 12.5)
  })

  it('aplica o frete mínimo', () => {
    const r = calcularFrete({ ...config, freteMinimo: 80 }, { distanciaKm: 2, ajudantes: 0 })
    expect(r.aplicouMinimo).toBe(true)
    expect(r.preco).toBe(80)
  })

  it('valida campos obrigatórios', () => {
    const e = validarConfigFrete(CONFIG_FRETE_PADRAO)
    expect(e.precoDieselLitro).toBeTruthy()
    expect(e.consumoKmPorLitro).toBeTruthy()
    expect(validarConfigFrete(config)).toEqual({})
  })
})
