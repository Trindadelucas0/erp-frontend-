/**
 * Férias (CLT): a cada 12 meses de contrato (período aquisitivo) o funcionário
 * ganha 30 dias, que devem ser gozados nos 12 meses seguintes (período concessivo).
 * Pode dividir em até 3 partes (uma com 14+ dias, as outras com 5+) e vender até 10 dias (abono).
 */

export type ProgramacaoFerias = {
  id: string
  funcionarioId: string
  /** Início do período aquisitivo a que as férias se referem. */
  periodoAquisitivoInicio: string
  inicio: string
  dias: number
  abonoDias: number
  observacao?: string | null
}

export type PeriodoAquisitivo = {
  inicio: string
  fim: string
  limiteConcessivo: string
  completo: boolean
  direito: number
  usados: number
  saldo: number
  vencido: boolean
  programacoes: ProgramacaoFerias[]
}

export const DIAS_DIREITO = 30
export const MAX_ABONO = 10

function somarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10)
}

function somarAnos(iso: string, anos: number): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(a + anos, m - 1, d)).toISOString().slice(0, 10)
}

export function fimDasFerias(inicio: string, dias: number): string {
  return somarDias(inicio, dias - 1)
}

export function statusProgramacao(p: Pick<ProgramacaoFerias, 'inicio' | 'dias'>, hoje: string) {
  const fim = fimDasFerias(p.inicio, p.dias)
  if (hoje < p.inicio) return 'programada' as const
  if (hoje > fim) return 'concluida' as const
  return 'em_gozo' as const
}

export const ROTULO_STATUS_FERIAS = { programada: 'Programada', em_gozo: 'Em férias', concluida: 'Concluída' } as const

/** Períodos aquisitivos desde a admissão até hoje (ou desligamento). */
export function periodosAquisitivos(
  admissao: string,
  hoje: string,
  programacoes: ProgramacaoFerias[],
  desligamento?: string | null
): PeriodoAquisitivo[] {
  const limite = desligamento && desligamento < hoje ? desligamento : hoje
  const periodos: PeriodoAquisitivo[] = []
  let inicio = admissao.slice(0, 10)
  while (inicio <= limite && periodos.length < 60) {
    const fim = somarDias(somarAnos(inicio, 1), -1)
    const completo = fim < limite
    const proprias = programacoes.filter((p) => p.periodoAquisitivoInicio === inicio)
    const usados = proprias.reduce((s, p) => s + p.dias + (p.abonoDias || 0), 0)
    const limiteConcessivo = somarDias(somarAnos(fim, 1), 0)
    periodos.push({
      inicio,
      fim,
      limiteConcessivo,
      completo,
      direito: DIAS_DIREITO,
      usados,
      saldo: DIAS_DIREITO - usados,
      vencido: completo && hoje > limiteConcessivo && DIAS_DIREITO - usados > 0,
      programacoes: proprias.sort((a, b) => a.inicio.localeCompare(b.inicio)),
    })
    inicio = somarAnos(inicio, 1)
  }
  return periodos
}

export function validarProgramacao(
  nova: Omit<ProgramacaoFerias, 'id'>,
  periodo: PeriodoAquisitivo | undefined,
  outrasDoPeriodo: ProgramacaoFerias[],
  todasDoFuncionario: ProgramacaoFerias[] = []
): string[] {
  const erros: string[] = []
  if (!periodo) return ['Escolha o período aquisitivo.']
  if (!nova.inicio) erros.push('Informe a data de início.')
  if (!Number.isInteger(nova.dias) || nova.dias < 5) erros.push('As férias precisam ter pelo menos 5 dias.')
  if (!Number.isInteger(nova.abonoDias) || nova.abonoDias < 0 || nova.abonoDias > MAX_ABONO) {
    erros.push(`O abono (venda de dias) vai de 0 a ${MAX_ABONO} dias.`)
  }
  const usados = outrasDoPeriodo.reduce((s, p) => s + p.dias + (p.abonoDias || 0), 0)
  const saldo = DIAS_DIREITO - usados
  if (nova.dias + nova.abonoDias > saldo) erros.push(`Saldo do período: ${saldo} dias. Pedido: ${nova.dias + nova.abonoDias}.`)
  const partes = [...outrasDoPeriodo.map((p) => p.dias), nova.dias]
  if (partes.length > 3) erros.push('As férias podem ser divididas em no máximo 3 partes.')
  const totalGozo = partes.reduce((s, d) => s + d, 0) + outrasDoPeriodo.reduce((s, p) => s + (p.abonoDias || 0), 0) + nova.abonoDias
  if (totalGozo >= DIAS_DIREITO && !partes.some((d) => d >= 14)) {
    erros.push('Uma das partes precisa ter pelo menos 14 dias.')
  }
  if (nova.inicio && nova.dias > 0) {
    const fim = fimDasFerias(nova.inicio, nova.dias)
    const conflito = todasDoFuncionario.find((p) => !(fim < p.inicio || nova.inicio > fimDasFerias(p.inicio, p.dias)))
    if (conflito) erros.push(`Conflita com as férias de ${conflito.inicio.split('-').reverse().join('/')}.`)
  }
  return erros
}
