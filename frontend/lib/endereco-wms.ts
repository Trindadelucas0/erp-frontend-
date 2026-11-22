/**
 * Endereçamento WMS: DEPARTAMENTO-RUA-PRÉDIO-NÍVEL-APARTAMENTO (ex.: 14-7-41-0-203).
 *
 * - Departamento: 2 dígitos (13, 05)
 * - Rua: até 2 dígitos (7, 16)
 * - Prédio: até 2 dígitos (4, 41)
 * - Nível: 1 dígito (0 a 9)
 * - Apartamento: 3 dígitos (203)
 *
 * Funções puras: usadas pela tela e pela API local (app/api).
 */

export type ParteEnderecoWms = 'departamento' | 'rua' | 'predio' | 'nivel' | 'apartamento'

export const PARTES_ENDERECO_WMS: readonly ParteEnderecoWms[] = [
  'departamento',
  'rua',
  'predio',
  'nivel',
  'apartamento',
]

type RegraParte = {
  rotulo: string
  /** Máximo de dígitos aceitos. */
  max: number
  /** Quantidade fixa (completa com zeros à esquerda). Ausente = sem zeros à esquerda. */
  fixo?: number
  dica: string
}

export const REGRAS_ENDERECO_WMS: Record<ParteEnderecoWms, RegraParte> = {
  departamento: { rotulo: 'Departamento', max: 2, fixo: 2, dica: '2 dígitos (ex.: 14)' },
  rua: { rotulo: 'Rua', max: 2, dica: 'até 2 dígitos (ex.: 7)' },
  predio: { rotulo: 'Prédio', max: 2, dica: 'até 2 dígitos (ex.: 41)' },
  nivel: { rotulo: 'Nível', max: 1, dica: '1 dígito (ex.: 0)' },
  apartamento: { rotulo: 'Apartamento', max: 3, fixo: 3, dica: '3 dígitos (ex.: 203)' },
}

export const FORMATO_ENDERECO_WMS = 'DEP-RUA-PRÉDIO-NÍVEL-APTO'
export const EXEMPLO_ENDERECO_WMS = '14-7-41-0-203'

/** Deixa só dígitos, no limite da parte (usar enquanto digita). */
export function mascaraParteEnderecoWms(parte: ParteEnderecoWms, valor: string): string {
  return String(valor ?? '').replace(/\D/g, '').slice(0, REGRAS_ENDERECO_WMS[parte].max)
}

/** Forma final da parte: completa zeros (dep/apto) ou tira zeros à esquerda (rua/prédio). */
export function normalizarParteEnderecoWms(parte: ParteEnderecoWms, valor: string): string {
  const digitos = mascaraParteEnderecoWms(parte, valor)
  if (!digitos) return ''
  const regra = REGRAS_ENDERECO_WMS[parte]
  if (regra.fixo) return digitos.padStart(regra.fixo, '0')
  return String(Number(digitos))
}

/** Mensagem de erro da parte, ou '' se estiver válida. */
export function validarParteEnderecoWms(parte: ParteEnderecoWms, valor: string): string {
  const regra = REGRAS_ENDERECO_WMS[parte]
  const bruto = String(valor ?? '').trim()
  if (!bruto) return `Informe ${regra.rotulo.toLowerCase()}.`
  if (!/^\d+$/.test(bruto)) return `${regra.rotulo} aceita só números.`
  if (bruto.length > regra.max) return `${regra.rotulo}: ${regra.dica}.`
  return ''
}

export type ComponentesEnderecoWms = Record<ParteEnderecoWms, string>

export function montarCodigoEnderecoWms(c: ComponentesEnderecoWms): string | null {
  const partes = PARTES_ENDERECO_WMS.map((p) => normalizarParteEnderecoWms(p, c[p]))
  if (partes.some((p) => !p)) return null
  return partes.join('-')
}

export function segmentosCodigoEnderecoWms(codigo: string): ComponentesEnderecoWms | null {
  const partes = String(codigo ?? '').trim().split('-')
  if (partes.length !== PARTES_ENDERECO_WMS.length) return null
  if (partes.some((p) => !/^\d+$/.test(p))) return null
  const [departamento, rua, predio, nivel, apartamento] = partes
  return { departamento, rua, predio, nivel, apartamento }
}

export const TIPOS_ENDERECO_WMS = [
  { value: 'PP', label: 'PP — Porta-Pallet' },
  { value: 'CX', label: 'CX — Caixa' },
  { value: 'CH', label: 'CH — Chão' },
  { value: 'BC', label: 'BC — Bancada' },
]

export function rotuloTipoEnderecoWms(tipo?: string) {
  const t = String(tipo ?? '').trim().toUpperCase()
  if (!t) return ''
  return TIPOS_ENDERECO_WMS.find((o) => o.value === t)?.label ?? t
}

export type DadosDetalheEnderecoWms = Partial<ComponentesEnderecoWms> & {
  codigoCompleto?: string
  tipoEndereco?: string
}

export type DetalheEnderecoWms = {
  codigo: string
  caminho: string
  tipo: string
}

export function montarDetalheEnderecoWms(dados: DadosDetalheEnderecoWms): DetalheEnderecoWms | null {
  const doCodigo = dados.codigoCompleto ? segmentosCodigoEnderecoWms(dados.codigoCompleto) : null
  const partes = Object.fromEntries(
    PARTES_ENDERECO_WMS.map((p) => [p, String(dados[p] || doCodigo?.[p] || '').trim()])
  ) as ComponentesEnderecoWms
  const codigo =
    dados.codigoCompleto?.trim() ||
    (PARTES_ENDERECO_WMS.every((p) => partes[p]) ? PARTES_ENDERECO_WMS.map((p) => partes[p]).join('-') : '')
  if (!codigo) return null
  return {
    codigo,
    caminho: PARTES_ENDERECO_WMS.filter((p) => partes[p])
      .map((p) => `${REGRAS_ENDERECO_WMS[p].rotulo} ${partes[p]}`)
      .join(' · '),
    tipo: rotuloTipoEnderecoWms(dados.tipoEndereco),
  }
}
