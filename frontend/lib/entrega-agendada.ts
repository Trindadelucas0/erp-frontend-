/**
 * Agendamento da entrega no orçamento (tipo de entrega "Entregar"): data + período.
 * O limite de dias vem de Configurações › Vendas › Parâmetros de vendas.
 */
import { somarDiasCivil } from './orcamento-layout'

export type PeriodoEntrega = 'manha' | 'tarde'

export const OPCOES_PERIODO_ENTREGA: ReadonlyArray<{ value: PeriodoEntrega; label: string }> = [
  { value: 'manha', label: 'Manhã' },
  { value: 'tarde', label: 'Tarde' },
]

export type ParametrosVendas = {
  /** Quantos dias à frente (contando de hoje) a entrega pode ser agendada. */
  diasMaximoEntrega: number
  /** Se não, o orçamento só aceita cliente escolhido do cadastro (sem “Digitar”). */
  permitirClienteSemCadastro: boolean
}

export const PARAMETROS_VENDAS_PADRAO: ParametrosVendas = { diasMaximoEntrega: 30, permitirClienteSemCadastro: true }

export function normalizarParametrosVendas(bruto: unknown): ParametrosVendas {
  const obj = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>
  const dias = Number(obj.diasMaximoEntrega)
  return {
    diasMaximoEntrega: Number.isInteger(dias) && dias >= 0 ? dias : PARAMETROS_VENDAS_PADRAO.diasMaximoEntrega,
    permitirClienteSemCadastro:
      typeof obj.permitirClienteSemCadastro === 'boolean'
        ? obj.permitirClienteSemCadastro
        : PARAMETROS_VENDAS_PADRAO.permitirClienteSemCadastro,
  }
}

/** Mensagem de erro, ou null se os parâmetros podem ser gravados. */
export function validarParametrosVendas(bruto: unknown): string | null {
  const obj = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>
  const dias = Number(obj.diasMaximoEntrega)
  if (!Number.isInteger(dias) || dias < 0 || dias > 365) {
    return 'A quantidade de dias máximo para entrega deve ser um número inteiro de 0 a 365.'
  }
  if (obj.permitirClienteSemCadastro !== undefined && typeof obj.permitirClienteSemCadastro !== 'boolean') {
    return 'Escolha se é permitido vender para cliente sem cadastro: sim ou não.'
  }
  return null
}

export const MENSAGEM_CLIENTE_SEM_CADASTRO =
  'Venda só para cliente cadastrado: escolha o cliente em “Buscar cliente” (Configurações › Vendas › Parâmetros de vendas).'

/**
 * Cliente digitado (sem código do cadastro) quando os parâmetros não permitem.
 * `exigirCliente`: no fechamento/recebimento, orçamento sem cliente também é recusado.
 */
export function erroClienteSemCadastro(
  parametros: ParametrosVendas,
  orcamento: Record<string, unknown>,
  exigirCliente = false
): string | null {
  if (parametros.permitirClienteSemCadastro) return null
  const codigo = typeof orcamento.clienteCodigo === 'string' ? orcamento.clienteCodigo.trim() : ''
  if (codigo) return null
  const nome = typeof orcamento.clienteNome === 'string' ? orcamento.clienteNome.trim() : ''
  return nome || exigirCliente ? MENSAGEM_CLIENTE_SEM_CADASTRO : null
}

export function exigeAgendamento(prazoEntrega: unknown): boolean {
  return prazoEntrega === 'entregar'
}

export function rotuloPeriodoEntrega(periodo: unknown): string {
  return OPCOES_PERIODO_ENTREGA.find((o) => o.value === periodo)?.label ?? ''
}

/** Hoje em AAAA-MM-DD pelo relógio local (não UTC). */
export function hojeDataCivil(agora = new Date()): string {
  const mes = String(agora.getMonth() + 1).padStart(2, '0')
  const dia = String(agora.getDate()).padStart(2, '0')
  return `${agora.getFullYear()}-${mes}-${dia}`
}

export function dataMaximaEntrega(hoje: string, diasMaximo: number): string {
  return somarDiasCivil(hoje, diasMaximo)
}

/** "10/12/2026 — Manhã" (ou '' se não agendado). */
export function rotuloAgendamento(data: unknown, periodo: unknown): string {
  if (typeof data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return ''
  const [a, m, d] = data.split('-')
  const turno = rotuloPeriodoEntrega(periodo)
  return `${d}/${m}/${a}${turno ? ` — ${turno}` : ''}`
}

/**
 * Erro do agendamento, ou null se está ok. `hoje` em AAAA-MM-DD (data civil local).
 * Só vale para "Entregar": nos outros tipos a data e o período são ignorados.
 */
export function erroAgendamentoEntrega(
  prazoEntrega: unknown,
  dataEntrega: unknown,
  periodoEntrega: unknown,
  hoje: string,
  diasMaximo: number
): string | null {
  if (!exigeAgendamento(prazoEntrega)) return null
  const data = typeof dataEntrega === 'string' ? dataEntrega : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return 'Escolha a data da entrega.'
  if (data < hoje) return 'A data da entrega não pode ser antes de hoje.'
  const limite = dataMaximaEntrega(hoje, diasMaximo)
  if (data > limite) {
    return `A entrega pode ser agendada até ${rotuloAgendamento(limite, null)} (${diasMaximo} dias a partir de hoje).`
  }
  if (!OPCOES_PERIODO_ENTREGA.some((o) => o.value === periodoEntrega)) return 'Escolha o período da entrega: manhã ou tarde.'
  return null
}
