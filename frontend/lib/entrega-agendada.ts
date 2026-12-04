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
  /**
   * Quantidade de dias para validade do orçamento. Fica gravada em parametrizacaoCustos
   * (é de lá que o servidor lê); a tela Parâmetros de vendas é onde se altera.
   */
  validadeOrcamentoDias: number
  /** Pedido “A retirar”: quantos dias (a partir da data do pedido) o cliente tem para retirar. */
  diasRetirada: number
  /** O que fazer quando o cliente não retira no prazo. */
  acaoRetiradaVencida: AcaoRetiradaVencida
}

export type AcaoRetiradaVencida = 'bloquear_supervisor' | 'devolver_credito'

export const OPCOES_ACAO_RETIRADA_VENCIDA: ReadonlyArray<{ value: AcaoRetiradaVencida; label: string; explicacao: string }> = [
  {
    value: 'bloquear_supervisor',
    label: 'Bloquear entrega e informar supervisor',
    explicacao:
      'A mercadoria não sai (balcão e totem) até um supervisor liberar no pedido. O pedido aparece nas Pendências.',
  },
  {
    value: 'devolver_credito',
    label: 'Devolver automaticamente e gerar crédito',
    explicacao:
      'O pedido é devolvido sozinho: o estoque reservado volta, as parcelas em aberto são abatidas e o que o cliente já pagou vira crédito (conta a pagar do tipo crédito), que ele usa nas próximas compras.',
  },
]

export const PARAMETROS_VENDAS_PADRAO: ParametrosVendas = {
  diasMaximoEntrega: 30,
  permitirClienteSemCadastro: true,
  validadeOrcamentoDias: 14,
  diasRetirada: 7,
  acaoRetiradaVencida: 'bloquear_supervisor',
}

function acaoValida(valor: unknown): valor is AcaoRetiradaVencida {
  return OPCOES_ACAO_RETIRADA_VENCIDA.some((o) => o.value === valor)
}

export function normalizarParametrosVendas(bruto: unknown): ParametrosVendas {
  const obj = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>
  const dias = Number(obj.diasMaximoEntrega)
  return {
    diasMaximoEntrega: Number.isInteger(dias) && dias >= 0 ? dias : PARAMETROS_VENDAS_PADRAO.diasMaximoEntrega,
    permitirClienteSemCadastro:
      typeof obj.permitirClienteSemCadastro === 'boolean'
        ? obj.permitirClienteSemCadastro
        : PARAMETROS_VENDAS_PADRAO.permitirClienteSemCadastro,
    validadeOrcamentoDias: validadeValida(Number(obj.validadeOrcamentoDias))
      ? Number(obj.validadeOrcamentoDias)
      : PARAMETROS_VENDAS_PADRAO.validadeOrcamentoDias,
    diasRetirada: diasRetiradaValido(Number(obj.diasRetirada)) ? Number(obj.diasRetirada) : PARAMETROS_VENDAS_PADRAO.diasRetirada,
    acaoRetiradaVencida: acaoValida(obj.acaoRetiradaVencida) ? obj.acaoRetiradaVencida : PARAMETROS_VENDAS_PADRAO.acaoRetiradaVencida,
  }
}

/**
 * Pedido “A retirar” com o prazo vencido e a mercadoria ainda na loja (não saiu, não foi
 * cancelado nem devolvido, e o supervisor não liberou). `hoje` em AAAA-MM-DD.
 */
export function retiradaVencida(pedido: Record<string, unknown>, hoje: string): boolean {
  if (pedido.prazoEntrega !== 'a_retirar') return false
  const ate = typeof pedido.retirarAte === 'string' ? pedido.retirarAte : ''
  if (!ate || ate >= hoje) return false
  if (pedido.saidaEstoque || pedido.estoqueBaixado) return false
  if (pedido.status === 'cancelado' || pedido.devolvidoPorPrazo || pedido.retiradaLiberada) return false
  // O cliente já veio buscar (pediu a retirada no totem/balcão): não está mais "sem retirar".
  if (pedido.retiradaSolicitadaEm) return false
  return true
}

function diasRetiradaValido(dias: number): boolean {
  return Number.isInteger(dias) && dias >= 0 && dias <= 365
}

/** Pedido “A retirar”: data limite para o cliente retirar (AAAA-MM-DD), ou null nos outros tipos. */
export function prazoRetirada(prazoEntrega: unknown, dataPedido: string, diasRetirada: number): string | null {
  if (prazoEntrega !== 'a_retirar' || !/^\d{4}-\d{2}-\d{2}$/.test(dataPedido)) return null
  return somarDiasCivil(dataPedido, diasRetirada)
}

/** Texto do prazo de retirada para a tela: '' sem prazo; avisa quando venceu e a mercadoria não saiu. */
export function textoPrazoRetirada(retirarAte: unknown, hoje: string, jaRetirado: boolean): string {
  const rotulo = rotuloAgendamento(retirarAte, null)
  if (!rotulo) return ''
  if (jaRetirado) return `${rotulo} (retirado)`
  if (String(retirarAte) < hoje) return `${rotulo} (prazo vencido)`
  if (retirarAte === hoje) return `${rotulo} (vence hoje)`
  return rotulo
}

function validadeValida(dias: number): boolean {
  return Number.isInteger(dias) && dias >= 1 && dias <= 365
}

/** Mensagem de erro, ou null se os parâmetros podem ser gravados. */
export function validarParametrosVendas(bruto: unknown): string | null {
  const obj = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>
  const dias = Number(obj.diasMaximoEntrega)
  if (!Number.isInteger(dias) || dias < 0 || dias > 365) {
    return 'A quantidade de dias máximo para entrega deve ser um número inteiro de 0 a 365.'
  }
  if (obj.validadeOrcamentoDias !== undefined && !validadeValida(Number(obj.validadeOrcamentoDias))) {
    return 'A quantidade de dias para validade do orçamento deve ser um número inteiro de 1 a 365.'
  }
  if (obj.diasRetirada !== undefined && !diasRetiradaValido(Number(obj.diasRetirada))) {
    return 'A quantidade de dias para o cliente retirar a mercadoria deve ser um número inteiro de 0 a 365.'
  }
  if (obj.acaoRetiradaVencida !== undefined && !acaoValida(obj.acaoRetiradaVencida)) {
    return 'Escolha a ação para quem não retira no prazo: bloquear e informar supervisor, ou devolver e gerar crédito.'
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
