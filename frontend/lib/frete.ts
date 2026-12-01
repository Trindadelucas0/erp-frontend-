/**
 * Cálculo do frete por distância e tempo (custo real da viagem + margem).
 *
 *   km da viagem   = distância × 2 (ida e volta) ou × 1
 *   horas          = tempo de viagem (informado ou km ÷ velocidade média) + carga/descarga
 *   combustível    = km ÷ consumo (km/L) × preço do diesel
 *   desgaste       = km × desgaste por km
 *   equipe         = horas × (custo/hora do motorista + ajudantes × custo/hora do ajudante)
 *   custo          = combustível + desgaste + equipe + pedágio
 *   preço do frete = máximo(frete mínimo, custo × (1 + margem%))
 */

export type ConfigFrete = {
  precoDieselLitro: number
  consumoKmPorLitro: number
  custoMotoristaMensal: number
  custoAjudanteMensal: number
  horasTrabalhoMes: number
  desgastePorKm: number
  velocidadeMediaKmH: number
  tempoCargaDescargaMin: number
  idaEVolta: boolean
  margemPercentual: number
  freteMinimo: number
}

export const CONFIG_FRETE_PADRAO: ConfigFrete = {
  precoDieselLitro: 0,
  consumoKmPorLitro: 0,
  custoMotoristaMensal: 0,
  custoAjudanteMensal: 0,
  horasTrabalhoMes: 220,
  desgastePorKm: 0,
  velocidadeMediaKmH: 40,
  tempoCargaDescargaMin: 30,
  idaEVolta: true,
  margemPercentual: 0,
  freteMinimo: 0,
}

export type EntradaFrete = {
  /** Distância só de ida, em km. */
  distanciaKm: number
  /** Tempo de viagem só de ida, em minutos. Vazio = estimado pela velocidade média. */
  tempoViagemMin?: number | null
  ajudantes: number
  pedagio?: number
}

export type LinhaFrete = { chave: string; descricao: string; detalhe: string; valor: number }

export type ResultadoFrete = {
  kmTotal: number
  horasTotal: number
  tempoEstimado: boolean
  linhas: LinhaFrete[]
  custo: number
  margem: number
  precoCalculado: number
  aplicouMinimo: boolean
  preco: number
  custoPorKm: number
}

const arred = (v: number) => Math.round(v * 100) / 100

export function custoHora(mensal: number, horasMes: number): number {
  return horasMes > 0 ? mensal / horasMes : 0
}

export function formatarHoras(horas: number): string {
  const total = Math.round(horas * 60)
  const h = Math.floor(total / 60)
  const m = total % 60
  return `${h}h${m ? String(m).padStart(2, '0') : ''}`
}

function moeda(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function validarConfigFrete(c: ConfigFrete): Record<string, string> {
  const e: Record<string, string> = {}
  const positivo = (v: number) => Number.isFinite(v) && v > 0
  const naoNegativo = (v: number) => Number.isFinite(v) && v >= 0
  if (!positivo(c.precoDieselLitro)) e.precoDieselLitro = 'Informe o preço do diesel por litro.'
  if (!positivo(c.consumoKmPorLitro)) e.consumoKmPorLitro = 'Informe quantos km o veículo faz por litro.'
  else if (c.consumoKmPorLitro > 50) e.consumoKmPorLitro = 'Consumo acima de 50 km/L — confira.'
  if (!naoNegativo(c.custoMotoristaMensal)) e.custoMotoristaMensal = 'Valor inválido.'
  if (!naoNegativo(c.custoAjudanteMensal)) e.custoAjudanteMensal = 'Valor inválido.'
  if (!positivo(c.horasTrabalhoMes)) e.horasTrabalhoMes = 'Informe as horas de trabalho no mês.'
  if (!naoNegativo(c.desgastePorKm)) e.desgastePorKm = 'Valor inválido.'
  if (!positivo(c.velocidadeMediaKmH)) e.velocidadeMediaKmH = 'Informe a velocidade média.'
  if (!naoNegativo(c.tempoCargaDescargaMin)) e.tempoCargaDescargaMin = 'Valor inválido.'
  if (!Number.isFinite(c.margemPercentual) || c.margemPercentual < 0 || c.margemPercentual > 500) {
    e.margemPercentual = 'Margem entre 0% e 500%.'
  }
  if (!naoNegativo(c.freteMinimo)) e.freteMinimo = 'Valor inválido.'
  return e
}

export function calcularFrete(c: ConfigFrete, entrada: EntradaFrete): ResultadoFrete {
  const vezes = c.idaEVolta ? 2 : 1
  const kmTotal = Math.max(0, entrada.distanciaKm) * vezes
  const tempoInformado = entrada.tempoViagemMin != null && entrada.tempoViagemMin > 0
  const horasViagem = tempoInformado
    ? ((entrada.tempoViagemMin as number) / 60) * vezes
    : c.velocidadeMediaKmH > 0
      ? kmTotal / c.velocidadeMediaKmH
      : 0
  const horasTotal = horasViagem + Math.max(0, c.tempoCargaDescargaMin) / 60
  const ajudantes = Math.max(0, Math.floor(entrada.ajudantes))

  const litros = c.consumoKmPorLitro > 0 ? kmTotal / c.consumoKmPorLitro : 0
  const horaMotorista = custoHora(c.custoMotoristaMensal, c.horasTrabalhoMes)
  const horaAjudante = custoHora(c.custoAjudanteMensal, c.horasTrabalhoMes)

  const linhas: LinhaFrete[] = [
    {
      chave: 'combustivel',
      descricao: 'Combustível',
      detalhe: `${kmTotal.toLocaleString('pt-BR')} km ÷ ${c.consumoKmPorLitro.toLocaleString('pt-BR')} km/L = ${litros.toFixed(1).replace('.', ',')} L × ${moeda(c.precoDieselLitro)}`,
      valor: arred(litros * c.precoDieselLitro),
    },
    {
      chave: 'desgaste',
      descricao: 'Desgaste do veículo',
      detalhe: `${kmTotal.toLocaleString('pt-BR')} km × ${moeda(c.desgastePorKm)}`,
      valor: arred(kmTotal * c.desgastePorKm),
    },
    {
      chave: 'motorista',
      descricao: 'Motorista',
      detalhe: `${formatarHoras(horasTotal)} × ${moeda(horaMotorista)}/h`,
      valor: arred(horasTotal * horaMotorista),
    },
  ]
  if (ajudantes > 0) {
    linhas.push({
      chave: 'ajudantes',
      descricao: ajudantes > 1 ? `Ajudantes (${ajudantes})` : 'Ajudante',
      detalhe: `${formatarHoras(horasTotal)} × ${moeda(horaAjudante)}/h${ajudantes > 1 ? ` × ${ajudantes}` : ''}`,
      valor: arred(horasTotal * horaAjudante * ajudantes),
    })
  }
  if (entrada.pedagio && entrada.pedagio > 0) {
    linhas.push({ chave: 'pedagio', descricao: 'Pedágio', detalhe: 'informado', valor: arred(entrada.pedagio) })
  }

  const custo = arred(linhas.reduce((s, l) => s + l.valor, 0))
  const margem = arred(custo * (c.margemPercentual / 100))
  const precoCalculado = arred(custo + margem)
  const aplicouMinimo = c.freteMinimo > 0 && precoCalculado < c.freteMinimo
  return {
    kmTotal,
    horasTotal,
    tempoEstimado: !tempoInformado,
    linhas,
    custo,
    margem,
    precoCalculado,
    aplicouMinimo,
    preco: aplicouMinimo ? c.freteMinimo : precoCalculado,
    custoPorKm: kmTotal > 0 ? arred(custo / kmTotal) : 0,
  }
}
