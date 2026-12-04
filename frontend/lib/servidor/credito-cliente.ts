/**
 * Crédito do cliente na API local.
 *
 * O crédito é uma conta a pagar do tipo "credito" (gerada na devolução de venda já paga).
 * O saldo do cliente é a soma do saldo em aberto dessas contas, pelo CPF/CNPJ do cliente.
 * Ao usar o crédito no recebimento (forma "credito_cliente"), o valor é baixado dessas
 * contas, da mais antiga para a mais nova (total ou parcial).
 */
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'

export const FORMA_CREDITO_CLIENTE = 'credito_cliente'

const arred = (v: number) => Math.round(v * 100) / 100
const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')

function hojeLocal(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function ehContaDeCredito(conta: Registro): boolean {
  return conta.tipo === 'credito' || conta.creditoCliente === true
}

/** CPF/CNPJ (só dígitos) do cliente de um orçamento: código do cadastro ou o documento. */
export function documentoDoOrcamento(o: Registro): string {
  return digitos(o.clienteCodigo) || digitos(o.cnpj)
}

/** CPF/CNPJ (só dígitos) do cliente de um pedido: cadastro, documento gravado ou o do orçamento. */
export function documentoDoPedido(banco: Banco, pedido: Registro): string {
  const cliente = pedido.clienteId ? colecao(banco, 'clientes').find((c) => c.id === pedido.clienteId) : undefined
  const doCadastro = digitos(cliente?.cnpj ?? cliente?.cpf ?? cliente?.documento)
  if (doCadastro) return doCadastro
  if (digitos(pedido.clienteDocumento)) return digitos(pedido.clienteDocumento)
  const orcamento = colecao(banco, 'orcamentos').find((o) => o.id === pedido.orcamentoId)
  return orcamento ? documentoDoOrcamento(orcamento) : ''
}

/** Cliente do cadastro com esse CPF/CNPJ (só dígitos). */
export function clientePorDocumento(banco: Banco, documento: string): Registro | undefined {
  if (!documento) return undefined
  return colecao(banco, 'clientes').find((c) => digitos(c.cnpj ?? c.cpf ?? c.documento) === documento)
}

/** Contas de crédito com saldo do cliente, da mais antiga para a mais nova. */
export function creditosEmAberto(banco: Banco, documento: string): Registro[] {
  if (!documento) return []
  return colecao(banco, 'contasAPagar')
    .filter(
      (c) =>
        ehContaDeCredito(c) &&
        (c.status === 'aberto' || c.status === 'parcial') &&
        (Number(c.saldoDevedor) || 0) > 0 &&
        digitos((c.pessoa as { documento?: string } | null)?.documento) === documento
    )
    .sort((a, b) => String(a.createdAt ?? a.dataEmissao).localeCompare(String(b.createdAt ?? b.dataEmissao)))
}

export function saldoDeCredito(banco: Banco, documento: string): number {
  return arred(creditosEmAberto(banco, documento).reduce((s, c) => s + (Number(c.saldoDevedor) || 0), 0))
}

/**
 * Baixa `valor` do crédito do cliente (total ou parcial), da conta mais antiga para a mais nova.
 * Devolve a mensagem de erro se o saldo não cobre o valor (nada é alterado nesse caso).
 */
export function usarCredito(banco: Banco, documento: string, valor: number, referencia: string): string {
  const alvo = arred(valor)
  if (!(alvo > 0)) return ''
  const saldo = saldoDeCredito(banco, documento)
  if (!documento || saldo + 0.005 < alvo) {
    return `O cliente tem ${saldo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} de crédito; não cobre ${alvo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.`
  }
  let restante = alvo
  const hoje = hojeLocal()
  for (const conta of creditosEmAberto(banco, documento)) {
    if (restante <= 0) break
    const saldoConta = Number(conta.saldoDevedor) || 0
    const usa = arred(Math.min(saldoConta, restante))
    conta.saldoDevedor = arred(saldoConta - usa)
    conta.valorPagoPrincipal = arred((Number(conta.valorPagoPrincipal) || 0) + usa)
    conta.status = (conta.saldoDevedor as number) <= 0 ? 'pago' : 'parcial'
    conta.baixas = [
      ...((conta.baixas as unknown[] | undefined) ?? []),
      { id: novoId(), data: hoje, valor: usa, forma: FORMA_CREDITO_CLIENTE, observacao: `Crédito usado: ${referencia}` },
    ]
    conta.observacao = `${conta.observacao ?? ''} Usado ${usa.toFixed(2).replace('.', ',')} — ${referencia}.`.trim()
    conta.updatedAt = new Date().toISOString()
    restante = arred(restante - usa)
  }
  return ''
}
