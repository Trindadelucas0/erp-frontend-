/**
 * Trava de desconto no servidor: confere o desconto do orçamento contra o limite do cargo
 * e aceita a liberação (login + senha) de quem tem limite maior.
 */
import { acessoEfetivo, type AcessoCargo, type AcessoPessoa } from '@/lib/acessos'
import {
  CODIGO_DESCONTO_ACIMA,
  descontoDoOrcamento,
  formatarPercentual,
  passaDoLimite,
  textoDoLimite,
  type DescontoLiberado,
  type OrcamentoComDesconto,
} from '@/lib/descontos'
import { encontrarParaLogin, motivoBloqueio, senhaConfere } from '@/lib/servidor/acessos'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'

function hojeLocal() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Limite de desconto da pessoa em % (null = sem limite; Administrador nunca tem limite). */
export function limiteDaPessoa(banco: Banco, pessoa: Registro | undefined): number | null {
  if (!pessoa) return null
  const cargo = colecao(banco, 'cargos').find((c) => c.id === pessoa.cargoId)
  const acesso = acessoEfetivo(cargo as { acesso?: Partial<AcessoCargo> } | undefined, pessoa as { acesso?: Partial<AcessoPessoa> })
  if (acesso.administrador) return null
  const limite = cargo?.descontoMaximo
  // Valor fora de 0–100 (gravado direto pela API) não vale: trata como 0, o mais seguro.
  if (typeof limite !== 'number' || !Number.isFinite(limite)) return null
  return limite >= 0 && limite <= 100 ? limite : 0
}

export type FalhaDesconto = {
  erro: string
  status: number
  codigo?: string
  percentual?: number
  limite?: number | null
}

/**
 * Confere o desconto. `limite` é o de quem responde pela venda.
 * Devolve a falha, ou a liberação a gravar no orçamento (null = não precisou).
 */
export function conferirDesconto(
  banco: Banco,
  orcamento: Registro,
  limite: number | null,
  liberacao: unknown
): FalhaDesconto | { liberado: DescontoLiberado | null } {
  const percentual = descontoDoOrcamento(orcamento as OrcamentoComDesconto)
  if (!passaDoLimite(percentual, limite)) return { liberado: null }
  const jaLiberado = orcamento.descontoLiberado as DescontoLiberado | undefined
  if (jaLiberado && !passaDoLimite(percentual, jaLiberado.percentual)) return { liberado: null }

  const pedido = liberacao as { usuario?: unknown; senha?: unknown } | null | undefined
  const login = String(pedido?.usuario ?? '').trim()
  if (!login) {
    return {
      erro: `Desconto de ${formatarPercentual(percentual)} passa do limite (${textoDoLimite(limite)}). Peça a liberação a quem tem limite maior.`,
      status: 403,
      codigo: CODIGO_DESCONTO_ACIMA,
      percentual,
      limite,
    }
  }
  const pessoa = encontrarParaLogin(banco, login)
  if (!pessoa || !senhaConfere(pessoa, String(pedido?.senha ?? '')) || motivoBloqueio(pessoa, hojeLocal())) {
    return { erro: 'Liberação recusada: CPF/login ou senha de quem libera estão incorretos.', status: 403, codigo: CODIGO_DESCONTO_ACIMA, percentual, limite }
  }
  const limiteDeQuemLibera = limiteDaPessoa(banco, pessoa)
  if (passaDoLimite(percentual, limiteDeQuemLibera)) {
    return {
      erro: `${pessoa.nome} só pode liberar ${textoDoLimite(limiteDeQuemLibera)} de desconto; este orçamento tem ${formatarPercentual(percentual)}.`,
      status: 403,
      codigo: CODIGO_DESCONTO_ACIMA,
      percentual,
      limite,
    }
  }
  return {
    liberado: { pessoaId: String(pessoa.id), nome: String(pessoa.nome ?? ''), percentual, em: new Date().toISOString() },
  }
}
