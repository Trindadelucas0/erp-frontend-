/**
 * Logística da venda — regras puras, usadas pelas telas e pela API local.
 *
 *  1. Vendedor fecha o pedido → reserva o estoque disponível (o físico não mexe).
 *  2. Cliente paga no caixa → a venda entra na logística:
 *       - no ato: gera a separação na hora;
 *       - retirar depois / encomenda: a separação sai quando o cliente se identifica no totem;
 *       - entrega: entra na lista de entregas e a separação sai no dia agendado.
 *  3. A separação vai sozinha para um colaborador livre com a função "Separação" no cargo.
 *     Quem separa bipa o endereço e depois o produto.
 *  4. O estoque físico só sai quando a mercadoria sai: entregue ao cliente no balcão
 *     ou saiu para entrega.
 */

export type ModalidadeEntrega = 'no_ato' | 'a_retirar' | 'entregar' | 'encomenda'

export const ROTULO_MODALIDADE: Record<ModalidadeEntrega, string> = {
  no_ato: 'No ato',
  a_retirar: 'Retirar depois',
  entregar: 'Entrega',
  encomenda: 'Encomenda',
}

export function modalidadeDoPedido(prazoEntrega: unknown): ModalidadeEntrega {
  return prazoEntrega === 'a_retirar' || prazoEntrega === 'entregar' || prazoEntrega === 'encomenda' ? prazoEntrega : 'no_ato'
}

export type EtapaLogistica =
  | 'aguardando_pagamento'
  | 'aguardando_separacao'
  | 'em_separacao'
  | 'separado'
  | 'saiu_para_entrega'
  | 'entregue'
  | 'cancelado'

export const ROTULO_ETAPA: Record<EtapaLogistica, string> = {
  aguardando_pagamento: 'Aguardando pagamento',
  aguardando_separacao: 'Aguardando separação',
  em_separacao: 'Em separação',
  separado: 'Separado',
  saiu_para_entrega: 'Saiu para entrega',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}

/** Etapa do pedido (aceita os status antigos: "pago" e "saiu_estoque"). */
export function etapaDoPedido(pedido: Record<string, unknown>): EtapaLogistica {
  const status = String(pedido.status ?? '')
  if (status in ROTULO_ETAPA) return status as EtapaLogistica
  if (status === 'saiu_estoque' || pedido.saidaEstoque) {
    return modalidadeDoPedido(pedido.prazoEntrega) === 'entregar' ? 'saiu_para_entrega' : 'entregue'
  }
  if (status === 'pago') return 'aguardando_separacao'
  return 'aguardando_pagamento'
}

/** Funções de logística que um cargo pode ter (a distribuição automática usa isto). */
export const FUNCOES_LOGISTICA = [
  { valor: 'separacao', rotulo: 'Separação de pedidos' },
  { valor: 'entrega', rotulo: 'Entrega (motorista/ajudante)' },
] as const

export type FuncaoLogistica = (typeof FUNCOES_LOGISTICA)[number]['valor']

/** Normaliza um código bipado ou digitado (espaços, caixa). */
export function normalizarCodigo(valor: unknown): string {
  return String(valor ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
}

/** O código bipado é deste endereço? Aceita com ou sem os separadores (ex.: A-01-02 = A0102). */
export function confereEndereco(bipado: string, endereco: string | null | undefined): boolean {
  if (!endereco) return false
  const a = normalizarCodigo(bipado)
  const b = normalizarCodigo(endereco)
  return a === b || a.replace(/[^A-Z0-9]/g, '') === b.replace(/[^A-Z0-9]/g, '')
}

/** O código bipado é deste produto (código de barras, barras de embalagem ou SKU)? */
export function confereProduto(bipado: string, produto: Record<string, unknown> | null | undefined): boolean {
  if (!produto) return false
  const valor = normalizarCodigo(bipado)
  if (!valor) return false
  const embalagens = Array.isArray(produto.codigosBarrasEmbalagem) ? produto.codigosBarrasEmbalagem : []
  const codigos = [produto.codigoBarras, produto.sku, ...embalagens.map((e) => (typeof e === 'object' && e ? (e as { codigo?: unknown }).codigo : e))]
  return codigos.some((c) => c != null && normalizarCodigo(c) === valor)
}

/** Data local de hoje no formato AAAA-MM-DD. */
export function hojeLocal(agora = new Date()): string {
  return `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}-${String(agora.getDate()).padStart(2, '0')}`
}

/** Valida o agendamento da entrega. Devolve o erro em texto ou ''. */
export function validarAgendamento(data: string, hora: string, hoje = hojeLocal()): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return 'Informe a data da entrega.'
  if (data < hoje) return 'A data da entrega não pode ser no passado.'
  if (hora && !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) return 'Horário inválido. Use HH:MM.'
  return ''
}

/** A separação de uma entrega deve sair? Sai no dia agendado (ou antes, se já passou). */
export function entregaLiberadaParaSeparar(agendamento: { data?: string | null } | null | undefined, hoje = hojeLocal()): boolean {
  return !!agendamento?.data && agendamento.data <= hoje
}

/** Prioridade da separação: no ato e retirada (cliente esperando) são altas; entrega conforme horário. */
export function prioridadeDaSeparacao(modalidade: ModalidadeEntrega, hora?: string | null): number {
  if (modalidade === 'no_ato' || modalidade === 'a_retirar' || modalidade === 'encomenda') return 2
  if (hora && hora < '12:00') return 2
  return 3
}

/** Quem bateu ponto hoje e ainda não saiu (número ímpar de batidas). */
export function estaNoTurno(batidas: string[] | null | undefined): boolean {
  return Array.isArray(batidas) && batidas.length % 2 === 1
}
