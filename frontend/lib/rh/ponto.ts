/**
 * Controle de ponto: um registro por funcionário e dia, com as batidas (HH:MM).
 * A apuração compara o trabalhado com o previsto pela jornada do funcionário.
 */
import {
  duracaoPeriodo,
  entradaPrevista,
  minutosDaHora,
  minutosPrevistosNoDia,
  type Jornada,
} from './jornadas'

export type RegistroPonto = {
  id: string
  funcionarioId: string
  data: string
  batidas: string[]
  observacao?: string | null
}

export type ApuracaoDia = {
  data: string
  batidas: string[]
  previsto: number
  trabalhado: number
  saldo: number
  atraso: number
  falta: boolean
  incompleto: boolean
  futuro: boolean
  foraDoContrato: boolean
}

export type ApuracaoMes = {
  dias: ApuracaoDia[]
  previsto: number
  trabalhado: number
  saldo: number
  /** Soma dos dias com saldo positivo acima da tolerância. */
  extras: number
  /** Soma dos dias com saldo negativo acima da tolerância (sem contar faltas). */
  debito: number
  faltas: number
  diasTrabalhados: number
  diasComAtraso: number
  incompletos: number
}

export function ordenarBatidas(batidas: string[]): string[] {
  return [...batidas]
    .filter((b) => !Number.isNaN(minutosDaHora(b)))
    .sort((a, b) => minutosDaHora(a) - minutosDaHora(b))
}

/** Soma dos pares entrada/saída. Batida sem par fica de fora. */
export function minutosTrabalhados(batidas: string[]): number {
  const b = ordenarBatidas(batidas)
  let total = 0
  for (let i = 0; i + 1 < b.length; i += 2) total += duracaoPeriodo(b[i], b[i + 1])
  return total
}

export function diasDaCompetencia(competencia: string): string[] {
  const [a, m] = competencia.split('-').map(Number)
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate()
  return Array.from({ length: ultimo }, (_, i) => `${competencia}-${String(i + 1).padStart(2, '0')}`)
}

type JornadaApuracao = Pick<Jornada, 'periodos' | 'dias' | 'toleranciaMinutos'>

export function apurarDia(
  data: string,
  registro: Pick<RegistroPonto, 'batidas'> | undefined,
  jornada: JornadaApuracao | null,
  opcoes: { hoje: string; admissao?: string | null; desligamento?: string | null }
): ApuracaoDia {
  const batidas = ordenarBatidas(registro?.batidas ?? [])
  const foraDoContrato =
    (!!opcoes.admissao && data < opcoes.admissao) || (!!opcoes.desligamento && data > opcoes.desligamento)
  const futuro = data > opcoes.hoje
  const previsto = jornada && !foraDoContrato ? minutosPrevistosNoDia(jornada, data) : 0
  const trabalhado = minutosTrabalhados(batidas)
  const entrada = jornada ? entradaPrevista(jornada) : null
  const tolerancia = jornada?.toleranciaMinutos ?? 0
  const atrasoBruto =
    entrada && batidas.length && previsto > 0 ? minutosDaHora(batidas[0]) - minutosDaHora(entrada) : 0
  const incompleto = batidas.length % 2 === 1
  // Hoje o dia ainda não acabou: não é falta e só entra no saldo com as batidas completas.
  const hojeEmAberto = data === opcoes.hoje && (batidas.length === 0 || incompleto)
  const contaSaldo = !futuro && !foraDoContrato && !hojeEmAberto
  return {
    data,
    batidas,
    previsto: hojeEmAberto ? 0 : previsto,
    trabalhado,
    saldo: contaSaldo ? trabalhado - previsto : 0,
    atraso: atrasoBruto > tolerancia ? atrasoBruto : 0,
    falta: contaSaldo && previsto > 0 && batidas.length === 0,
    incompleto,
    futuro,
    foraDoContrato,
  }
}

export function apurarMes(
  competencia: string,
  registros: Pick<RegistroPonto, 'data' | 'batidas'>[],
  jornada: JornadaApuracao | null,
  opcoes: { hoje: string; admissao?: string | null; desligamento?: string | null }
): ApuracaoMes {
  const porData = new Map(registros.map((r) => [r.data.slice(0, 10), r]))
  const tolerancia = jornada?.toleranciaMinutos ?? 0
  const dias = diasDaCompetencia(competencia).map((d) => apurarDia(d, porData.get(d), jornada, opcoes))
  const resumo: ApuracaoMes = {
    dias,
    previsto: 0,
    trabalhado: 0,
    saldo: 0,
    extras: 0,
    debito: 0,
    faltas: 0,
    diasTrabalhados: 0,
    diasComAtraso: 0,
    incompletos: 0,
  }
  for (const d of dias) {
    if (d.futuro || d.foraDoContrato) continue
    resumo.previsto += d.previsto
    resumo.trabalhado += d.trabalhado
    resumo.saldo += d.saldo
    if (d.falta) resumo.faltas++
    if (d.batidas.length) resumo.diasTrabalhados++
    if (d.atraso > 0) resumo.diasComAtraso++
    if (d.incompleto) resumo.incompletos++
    if (!d.falta && d.saldo > tolerancia) resumo.extras += d.saldo
    if (!d.falta && d.saldo < -tolerancia) resumo.debito += -d.saldo
  }
  return resumo
}

/** Valida uma batida digitada à mão. */
export function validarBatida(hora: string): string {
  return Number.isNaN(minutosDaHora(hora)) ? 'Horário inválido. Use HH:MM, ex.: 08:02.' : ''
}
