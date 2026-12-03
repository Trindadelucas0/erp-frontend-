/**
 * Missão de separação — regras puras, usadas pelo servidor e pelas telas.
 *
 *  - Uma missão = um pedido inteiro (todas as ordens de separação dele), com os itens na
 *    ordem do caminho no depósito (endereço crescente).
 *  - Convocação ativa: a missão vai para um operador disponível no coletor, que aceita ou
 *    recusa dentro do prazo; sem resposta, volta para a fila.
 *  - Tempo: conta do aceite à conclusão, descontando as pausas. A meta é base + por item
 *    (linha) + por unidade, configurável.
 *  - Indicadores por operador: itens/hora, unidades/hora, % no prazo, precisão das leituras.
 */
import { hojeLocal } from '@/lib/logistica'

export type StatusMissao = 'aguardando' | 'convocada' | 'em_execucao' | 'pausada' | 'concluida' | 'cancelada'

export const ROTULO_STATUS_MISSAO: Record<StatusMissao, string> = {
  aguardando: 'Na fila',
  convocada: 'Convocada (aguardando aceite)',
  em_execucao: 'Em execução',
  pausada: 'Pausada',
  concluida: 'Concluída',
  cancelada: 'Cancelada',
}

export const MISSAO_ATIVA: readonly StatusMissao[] = ['aguardando', 'convocada', 'em_execucao', 'pausada']
/** Status em que a missão está com alguém (a pessoa não recebe outra). */
export const MISSAO_COM_OPERADOR: readonly StatusMissao[] = ['convocada', 'em_execucao', 'pausada']

export type PausaMissao = { inicio: string; fim: string | null; motivo: string; observacao: string | null }
export type ErroLeitura = { em: string; tipo: 'endereco' | 'produto' | 'quantidade'; valor: string; requisicaoId: string }
export type RecusaMissao = { pessoaId: string; pessoaNome: string; motivo: string; em: string; automatica: boolean }

export type MetasSeparacao = {
  /** Tempo fixo da missão (deslocamento até a área, pegar carrinho), em segundos. */
  tempoBaseSeg: number
  /** Tempo por item (linha do pedido), em segundos. */
  tempoPorItemSeg: number
  /** Tempo por unidade bipada, em segundos. */
  tempoPorUnidadeSeg: number
  /** Prazo para o operador aceitar a convocação, em segundos. */
  prazoAceiteSeg: number
}

export const METAS_PADRAO: MetasSeparacao = { tempoBaseSeg: 60, tempoPorItemSeg: 45, tempoPorUnidadeSeg: 3, prazoAceiteSeg: 90 }

export const MOTIVOS_PAUSA = ['Banheiro', 'Refeição', 'Problema no coletor', 'Chamado pelo supervisor', 'Produto avariado', 'Outro'] as const
export const MOTIVOS_RECUSA = ['Em outra tarefa', 'Saindo do turno', 'Problema no coletor', 'Não tenho acesso à área', 'Outro'] as const

/** Presença no coletor: quem chamou a fila há menos que isto está disponível. */
export const PRESENCA_VALIDA_MS = 20_000
/** Quem recusou (ou deixou expirar) não recebe a mesma missão por este tempo. */
export const BLOQUEIO_APOS_RECUSA_MS = 5 * 60_000

export function validarMetas(m: Partial<MetasSeparacao>): { erro: string } | { metas: MetasSeparacao } {
  const metas = { ...METAS_PADRAO, ...m }
  const campos: [keyof MetasSeparacao, string, number, number][] = [
    ['tempoBaseSeg', 'Tempo base da missão', 0, 3600],
    ['tempoPorItemSeg', 'Tempo por item', 1, 3600],
    ['tempoPorUnidadeSeg', 'Tempo por unidade', 0, 600],
    ['prazoAceiteSeg', 'Prazo para aceitar', 15, 1800],
  ]
  for (const [campo, rotulo, min, max] of campos) {
    const v = Number(metas[campo])
    if (!Number.isFinite(v) || v < min || v > max) return { erro: `${rotulo}: informe de ${min} a ${max} segundos.` }
    metas[campo] = Math.round(v)
  }
  return { metas }
}

/** Meta de tempo da missão, em segundos. */
export function metaDaMissaoSeg(metas: MetasSeparacao, itens: number, unidades: number): number {
  return Math.round(metas.tempoBaseSeg + metas.tempoPorItemSeg * itens + metas.tempoPorUnidadeSeg * unidades)
}

/** Ordem do caminho: endereço crescente (A-01-02 antes de A-01-10); itens sem endereço por último. */
export function compararEnderecos(a: string | null | undefined, b: string | null | undefined): number {
  if (!a && !b) return 0
  if (!a) return 1
  if (!b) return -1
  return a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' })
}

const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN)

/** Segundos parados em pausa (a pausa aberta conta até `agora`). */
export function segundosPausados(pausas: readonly PausaMissao[] | null | undefined, agora: Date = new Date()): number {
  let total = 0
  for (const p of pausas ?? []) {
    const ini = ms(p.inicio)
    const fim = p.fim ? ms(p.fim) : agora.getTime()
    if (Number.isFinite(ini) && Number.isFinite(fim) && fim > ini) total += (fim - ini) / 1000
  }
  return Math.round(total)
}

/** Tempo líquido da missão (aceite → conclusão, sem as pausas), em segundos. */
export function tempoLiquidoSeg(
  m: { aceitaEm?: string | null; concluidaEm?: string | null; pausas?: readonly PausaMissao[] | null },
  agora: Date = new Date()
): number | null {
  const ini = ms(m.aceitaEm)
  if (!Number.isFinite(ini)) return null
  const fim = m.concluidaEm ? ms(m.concluidaEm) : agora.getTime()
  if (!Number.isFinite(fim) || fim < ini) return null
  return Math.max(0, Math.round((fim - ini) / 1000) - segundosPausados(m.pausas, m.concluidaEm ? new Date(m.concluidaEm) : agora))
}

/** "1 h 05 min", "12 min 05 s", "40 s". */
export function formatarDuracao(seg: number | null | undefined): string {
  if (seg == null || !Number.isFinite(seg)) return '—'
  const s = Math.max(0, Math.round(seg))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h) return `${h} h ${String(m).padStart(2, '0')} min`
  if (m) return `${m} min ${String(r).padStart(2, '0')} s`
  return `${r} s`
}

/** Missão como fica gravada (coleção missoesSeparacao). */
export type MissaoRegistro = {
  id: string
  numero: number
  status: StatusMissao
  pedidoVendaId: string | null
  pedidoVendaNumero: number | string | null
  clienteNome: string | null
  modalidade: string | null
  prioridade: number
  requisicaoIds: string[]
  responsavelId: string | null
  responsavelNome: string | null
  convocadaEm: string | null
  prazoAceiteEm: string | null
  aceitaEm: string | null
  concluidaEm: string | null
  canceladaEm?: string | null
  pausas: PausaMissao[]
  recusas: RecusaMissao[]
  erros: ErroLeitura[]
  /** Leituras certas (endereço conferido ou unidade bipada). */
  leiturasCertas: number
  /** Itens e unidades da missão quando concluída (para os indicadores). */
  itens?: number
  unidades?: number
  metaSeg?: number | null
  tempoLiquidoSeg?: number | null
  noPrazo?: boolean | null
  createdAt: string
  updatedAt: string
}

export type IndicadoresSeparacao = {
  missoes: number
  itens: number
  unidades: number
  tempoLiquidoSeg: number
  tempoPausaSeg: number
  itensPorHora: number | null
  unidadesPorHora: number | null
  /** % das missões concluídas dentro da meta. */
  noPrazoPct: number | null
  /** % de leituras certas (erros de endereço/produto derrubam). */
  precisaoPct: number | null
  erros: number
  recusas: number
  expiradas: number
  /** Tempo médio entre a convocação e o aceite. */
  tempoMedioAceiteSeg: number | null
}

const arred1 = (v: number) => Math.round(v * 10) / 10

/** Data local (AAAA-MM-DD) de um instante ISO. */
export function dataLocalDe(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : hojeLocal(d)
}

/**
 * Indicadores de um conjunto de missões no período [de, ate] (datas locais).
 * `pessoaId` filtra quem executou (e, nas recusas, quem recusou).
 */
export function calcularIndicadores(
  missoes: readonly MissaoRegistro[],
  periodo: { de: string; ate: string },
  pessoaId?: string
): IndicadoresSeparacao {
  const dentro = (iso: string | null | undefined) => {
    const d = dataLocalDe(iso)
    return !!d && d >= periodo.de && d <= periodo.ate
  }
  const concluidas = missoes.filter((m) => m.status === 'concluida' && dentro(m.concluidaEm) && (!pessoaId || m.responsavelId === pessoaId))
  let itens = 0
  let unidades = 0
  let tempo = 0
  let pausa = 0
  let comMeta = 0
  let noPrazo = 0
  let erros = 0
  let certas = 0
  const aceites: number[] = []
  for (const m of concluidas) {
    itens += Number(m.itens) || 0
    unidades += Number(m.unidades) || 0
    tempo += Number(m.tempoLiquidoSeg) || 0
    pausa += segundosPausados(m.pausas, new Date(m.concluidaEm ?? Date.now()))
    if (m.noPrazo != null) {
      comMeta++
      if (m.noPrazo) noPrazo++
    }
    erros += (m.erros ?? []).length
    certas += Number(m.leiturasCertas) || 0
    const a = ms(m.aceitaEm) - ms(m.convocadaEm)
    if (Number.isFinite(a) && a >= 0) aceites.push(a / 1000)
  }
  let recusas = 0
  let expiradas = 0
  for (const m of missoes) {
    for (const r of m.recusas ?? []) {
      if (!dentro(r.em) || (pessoaId && r.pessoaId !== pessoaId)) continue
      if (r.automatica) expiradas++
      else recusas++
    }
  }
  const horas = tempo / 3600
  const leituras = certas + erros
  return {
    missoes: concluidas.length,
    itens,
    unidades,
    tempoLiquidoSeg: tempo,
    tempoPausaSeg: pausa,
    itensPorHora: horas > 0 ? arred1(itens / horas) : null,
    unidadesPorHora: horas > 0 ? arred1(unidades / horas) : null,
    noPrazoPct: comMeta ? arred1((noPrazo / comMeta) * 100) : null,
    precisaoPct: leituras ? arred1((certas / leituras) * 100) : null,
    erros,
    recusas,
    expiradas,
    tempoMedioAceiteSeg: aceites.length ? Math.round(aceites.reduce((s, x) => s + x, 0) / aceites.length) : null,
  }
}
