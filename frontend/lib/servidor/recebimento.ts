/**
 * Recebimento no caixa: turno do caixa, cartões de pagamento e parâmetros de boleto.
 *
 * Turno do caixa
 *   GET  /turnos-caixa/atual         → turno aberto de quem está logado (ou null)
 *   GET  /turnos-caixa               → últimos turnos
 *   POST /turnos-caixa/abrir         → { valorAbertura }
 *   POST /turnos-caixa/:id/fechar    → { valorContado, observacao } — o dinheiro das vendas
 *                                      do turno entra na conta "Carteira".
 * Cartões de pagamento (Configurações › Financeiro › Cartões de pagamento)
 *   GET/POST /cartoes-pagamento, GET/PUT/DELETE /cartoes-pagamento/:id, PATCH /:id/ativo
 * Parâmetros de boleto (Configurações › Integrações › Boleto)
 *   GET/POST /parametros-boleto, GET/PUT /parametros-boleto/:id,
 *   PATCH /:id/ativo, PATCH /:id/padrao, POST /:id/testar-conexao
 *   O segredo e o certificado nunca voltam para a tela.
 *   Só o ambiente de Homologação gera boleto (números de teste, sem registro no banco).
 */
import { colecao, lerBanco, alterarBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { registrarMovimento } from '@/lib/servidor/baixas'
import {
  ErroRecebimento,
  cancelarContasAbertasDoCliente,
  contasParaBoleto,
  criarContasDoCliente,
  gerarRecebiveisCartao,
  hojeLocalFinanceiro,
} from '@/lib/servidor/financeiro-vendas'
import {
  calcularRecebiveisCartao,
  rotuloCartao,
  tipoCartaoDaForma,
  type ConfigCartao,
  type RecebiveisCartao,
  type TaxaCartao,
} from '@/lib/financeiro/recebimento-cartao'
import { recusaFormaNaoAceita } from '@/lib/financeiro/condicoes-pagamento'
import { FORMA_CREDITO_CLIENTE, saldoDeCredito, usarCredito } from '@/lib/servidor/credito-cliente'
import { CODIGO_BANCO, montarCodigoBoleto } from '@/lib/financeiro/boleto-codigo'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })
const arred = (v: number) => Math.round(v * 100) / 100
const num = (v: unknown) => {
  if (typeof v === 'number') return v
  const texto = String(v ?? '').trim()
  if (!texto) return NaN
  return Number(texto.includes(',') ? texto.replace(/\./g, '').replace(',', '.') : texto)
}
const moeda = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`

// ─── Turno do caixa ──────────────────────────────────────────────────────────

type EntradaTurno = {
  id: string
  em: string
  pedidoId: string
  pedidoNumero: number
  clienteNome: string
  valor: number
  contasReceberIds: string[]
}

export function turnoAbertoDe(banco: Banco, usuarioId: string): Registro | undefined {
  return colecao(banco, 'turnosCaixa').find((t) => t.status === 'aberto' && t.operadorId === usuarioId)
}

function resumoTurno(t: Registro) {
  const entradas = (t.entradas as EntradaTurno[] | undefined) ?? []
  const totalDinheiro = arred(entradas.reduce((s, e) => s + e.valor, 0))
  return {
    ...t,
    totalDinheiro,
    quantidadeVendas: entradas.length,
    valorEsperado: arred((Number(t.valorAbertura) || 0) + totalDinheiro),
  }
}

/** Conta "Carteira" (tipo caixa) onde entra o dinheiro dos turnos fechados. */
export function contaCarteira(banco: Banco, criar = false): Registro | undefined {
  const contas = colecao(banco, 'contas')
  const existente = contas.find((c) => /carteira/i.test(String(c.nome ?? '')) && c.ativo !== false)
  if (existente || !criar) return existente
  const agora = new Date().toISOString()
  const nova: Registro = {
    id: novoId(),
    nome: 'Carteira',
    tipo: 'caixa',
    banco: null,
    agencia: null,
    digitoAgencia: null,
    conta: null,
    digitoConta: null,
    limiteChequeEspecial: null,
    ativo: true,
    createdAt: agora,
    updatedAt: agora,
  }
  contas.push(nova)
  return nova
}

/** Venda em dinheiro: entra no turno aberto de quem recebeu. */
export function lancarDinheiroNoTurno(banco: Banco, turno: Registro, pedido: Registro, valor: number, somenteContas?: string[]) {
  const contas = colecao(banco, 'contasAReceber').filter(
    (c) =>
      c.origem === 'pedido_venda' &&
      c.origemId === pedido.id &&
      c.status === 'pago' &&
      !c.cartao &&
      (!somenteContas || somenteContas.includes(String(c.id)))
  )
  for (const c of contas) {
    c.turnoCaixaId = turno.id
    for (const b of (c.baixas as Record<string, unknown>[] | undefined) ?? []) {
      if (!b.conta && !b.turnoCaixaId) b.turnoCaixaId = turno.id
    }
  }
  const entrada: EntradaTurno = {
    id: novoId(),
    em: new Date().toISOString(),
    pedidoId: String(pedido.id),
    pedidoNumero: Number(pedido.numero),
    clienteNome: String(pedido.clienteNome ?? ''),
    valor: arred(valor),
    contasReceberIds: contas.map((c) => String(c.id)),
  }
  turno.entradas = [...((turno.entradas as EntradaTurno[] | undefined) ?? []), entrada]
  turno.updatedAt = entrada.em
}

export async function tratarTurnosCaixa(
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro,
  ehAdmin: boolean
): Promise<Resposta | null> {
  if (segmentos[0] !== 'turnos-caixa') return null
  const [, id, acao] = segmentos
  const usuarioId = String(usuario.id)

  if (metodo === 'GET' && id === 'atual') {
    const banco = await lerBanco()
    const turno = turnoAbertoDe(banco, usuarioId)
    const carteira = contaCarteira(banco)
    return { corpo: { turno: turno ? resumoTurno(turno) : null, contaCarteira: carteira ? { id: carteira.id, nome: carteira.nome } : null } }
  }
  if (metodo === 'GET' && !id) {
    const banco = await lerBanco()
    const turnos = colecao(banco, 'turnosCaixa')
      .filter((t) => ehAdmin || t.operadorId === usuarioId)
      .sort((a, b) => String(b.abertoEm).localeCompare(String(a.abertoEm)))
      .slice(0, 30)
      .map(resumoTurno)
    return { corpo: { turnos } }
  }

  if (metodo === 'POST' && id === 'abrir') {
    const valorAbertura = corpo.valorAbertura === undefined || corpo.valorAbertura === '' ? 0 : num(corpo.valorAbertura)
    if (!Number.isFinite(valorAbertura) || valorAbertura < 0) return falha('Informe o valor de abertura (troco inicial) em reais, zero ou mais.')
    return alterarBanco((banco): Resposta => {
      const aberto = turnoAbertoDe(banco, usuarioId)
      if (aberto) return falha(`Você já tem o turno nº ${aberto.numero} aberto. Feche-o antes de abrir outro.`, 409)
      const turnos = colecao(banco, 'turnosCaixa')
      const numero = turnos.reduce((m, t) => Math.max(m, Number(t.numero) || 0), 0) + 1
      const agora = new Date().toISOString()
      const turno: Registro = {
        id: novoId(),
        numero,
        status: 'aberto',
        operadorId: usuarioId,
        operadorNome: String(usuario.nome ?? ''),
        abertoEm: agora,
        valorAbertura: arred(valorAbertura),
        entradas: [],
        createdAt: agora,
        updatedAt: agora,
      }
      turnos.push(turno)
      return { corpo: { turno: resumoTurno(turno) }, status: 201 }
    })
  }

  if (metodo === 'POST' && id && acao === 'fechar') {
    const valorContado = num(corpo.valorContado)
    if (!Number.isFinite(valorContado) || valorContado < 0) return falha('Informe o valor contado na gaveta, em reais.')
    return alterarBanco((banco): Resposta => {
      const turno = colecao(banco, 'turnosCaixa').find((t) => t.id === id)
      if (!turno) return falha('Turno não encontrado.', 404)
      if (turno.status !== 'aberto') return falha(`O turno nº ${turno.numero} já foi fechado.`, 409)
      if (turno.operadorId !== usuarioId && !ehAdmin) return falha('Só quem abriu o turno (ou o Administrador) pode fechá-lo.', 403)
      const resumo = resumoTurno(turno)
      const carteira = contaCarteira(banco, true)!
      const hoje = hojeLocalFinanceiro()
      if (resumo.totalDinheiro > 0) {
        registrarMovimento(banco, {
          tipo: 'entrada',
          contaId: String(carteira.id),
          valor: resumo.totalDinheiro,
          data: hoje,
          descricao: `Fechamento do turno do caixa nº ${turno.numero} (${turno.operadorNome}): ${resumo.quantidadeVendas} venda(s) em dinheiro`,
          origem: 'turno-caixa',
          origemId: String(turno.id),
        })
      }
      // As baixas das vendas em dinheiro passam a apontar para a Carteira.
      const ids = new Set(((turno.entradas as EntradaTurno[] | undefined) ?? []).flatMap((e) => e.contasReceberIds))
      for (const c of colecao(banco, 'contasAReceber')) {
        if (!ids.has(String(c.id))) continue
        for (const b of (c.baixas as Record<string, unknown>[] | undefined) ?? []) {
          if (b.turnoCaixaId === turno.id && !b.conta) b.conta = { id: String(carteira.id), nome: String(carteira.nome) }
        }
      }
      const agora = new Date().toISOString()
      turno.status = 'fechado'
      turno.fechadoEm = agora
      turno.fechadoPor = String(usuario.nome ?? '')
      turno.valorContado = arred(valorContado)
      turno.valorEsperado = resumo.valorEsperado
      turno.totalDinheiro = resumo.totalDinheiro
      turno.diferenca = arred(valorContado - resumo.valorEsperado)
      turno.contaId = carteira.id
      turno.contaNome = carteira.nome
      turno.observacao = String(corpo.observacao ?? '').trim() || null
      turno.updatedAt = agora
      const dif = Number(turno.diferenca)
      const textoDiferenca =
        Math.abs(dif) < 0.005 ? 'A gaveta bateu com o esperado.' : dif > 0 ? `Sobraram ${moeda(dif)} na gaveta.` : `Faltaram ${moeda(-dif)} na gaveta.`
      return {
        corpo: {
          turno: resumoTurno(turno),
          mensagem: `Turno nº ${turno.numero} fechado. ${moeda(resumo.totalDinheiro)} das vendas em dinheiro entraram na conta ${carteira.nome}. ${textoDiferenca}`,
        },
      }
    })
  }
  return falha('Rota do turno do caixa não encontrada.', 404)
}

// ─── Cartões de pagamento ────────────────────────────────────────────────────

function cartaoParaTela(banco: Banco, c: Registro): Registro & { nomeExibicao: string; bandeira: string; adquirente: { id: string; nome: string; ativo: boolean } | null; taxas: TaxaCartao[] } {
  const adquirente = colecao(banco, 'adquirentes').find((a) => a.id === c.adquirenteId)
  return {
    ...c,
    nomeExibicao: String(c.nomeExibicao ?? ''),
    bandeira: String(c.bandeira ?? ''),
    adquirente: adquirente ? { id: adquirente.id, nome: String(adquirente.nome ?? ''), ativo: adquirente.ativo !== false } : null,
    taxas: ((c.taxas as TaxaCartao[] | undefined) ?? []).slice().sort((a, b) => a.numeroParcelas - b.numeroParcelas),
  }
}

function validarCartao(banco: Banco, corpo: Record<string, unknown>): { erro: string } | { dados: Record<string, unknown> } {
  const bandeira = String(corpo.bandeira ?? '').trim()
  const tipo = String(corpo.tipo ?? '')
  const nomeExibicao = String(corpo.nomeExibicao ?? '').trim()
  const adquirenteId = String(corpo.adquirenteId ?? '')
  if (!bandeira) return { erro: 'Selecione a bandeira.' }
  if (tipo !== 'credito' && tipo !== 'debito') return { erro: 'O tipo do cartão é crédito ou débito.' }
  if (nomeExibicao.length < 2) return { erro: 'Informe o nome para exibição.' }
  if (!colecao(banco, 'adquirentes').some((a) => a.id === adquirenteId)) return { erro: 'Selecione a adquirente.' }
  const taxasCorpo = Array.isArray(corpo.taxas) ? (corpo.taxas as Record<string, unknown>[]) : []
  if (!taxasCorpo.length) return { erro: 'Cadastre ao menos uma taxa.' }
  const taxas: TaxaCartao[] = []
  for (const t of taxasCorpo) {
    const numeroParcelas = tipo === 'debito' ? 1 : Math.floor(num(t.numeroParcelas))
    const taxaPercentual = num(t.taxaPercentual)
    const valorFixo = t.valorFixo === undefined || t.valorFixo === '' ? 0 : num(t.valorFixo)
    const prazoDias = num(t.prazoDias)
    if (!(numeroParcelas >= 1 && numeroParcelas <= 24)) return { erro: 'Parcelas de 1 a 24.' }
    if (!Number.isFinite(taxaPercentual) || taxaPercentual < 0 || taxaPercentual > 100) return { erro: `Taxa (%) inválida em ${numeroParcelas}x.` }
    if (!Number.isFinite(valorFixo) || valorFixo < 0) return { erro: `Valor fixo inválido em ${numeroParcelas}x.` }
    if (!Number.isInteger(prazoDias) || prazoDias < 0 || prazoDias > 365) return { erro: `Prazo em ${numeroParcelas}x: dias inteiros de 0 a 365.` }
    if (taxas.some((x) => x.numeroParcelas === numeroParcelas)) return { erro: `A taxa de ${numeroParcelas}x aparece duas vezes.` }
    taxas.push({ numeroParcelas, taxaPercentual, valorFixo: arred(valorFixo), prazoDias })
  }
  return {
    dados: {
      bandeira,
      tipo,
      nomeExibicao,
      adquirenteId,
      ativo: corpo.ativo !== false,
      permitirParcelamento: tipo === 'debito' ? false : corpo.permitirParcelamento !== false,
      taxas: taxas.sort((a, b) => a.numeroParcelas - b.numeroParcelas),
    },
  }
}

export async function tratarCartoesPagamento(
  metodo: string,
  segmentos: string[],
  params: URLSearchParams,
  corpo: Record<string, unknown>
): Promise<Resposta | null> {
  if (segmentos[0] !== 'cartoes-pagamento') return null
  const [, id, acao] = segmentos
  if (metodo === 'GET') {
    const banco = await lerBanco()
    const todos = colecao(banco, 'cartoesPagamento')
    if (id) {
      const c = todos.find((x) => x.id === id)
      return c ? { corpo: { cartao: cartaoParaTela(banco, c) } } : falha('Cartão não encontrado.', 404)
    }
    const termo = (params.get('q') ?? '').trim().toLowerCase()
    const tipo = params.get('tipo')
    const incluirInativos = params.get('incluirInativos') === 'true'
    const cartoes = todos
      .filter((c) => incluirInativos || c.ativo !== false)
      .filter((c) => !tipo || c.tipo === tipo)
      .map((c) => cartaoParaTela(banco, c))
      .filter((c) => !termo || `${c.nomeExibicao} ${c.bandeira} ${c.adquirente?.nome ?? ''}`.toLowerCase().includes(termo))
      .sort((a, b) => String(a.nomeExibicao).localeCompare(String(b.nomeExibicao)))
    return { corpo: { cartoes, total: cartoes.length } }
  }
  if (metodo === 'POST' && !id) {
    return alterarBanco((banco): Resposta => {
      const v = validarCartao(banco, corpo)
      if ('erro' in v) return falha(v.erro)
      const agora = new Date().toISOString()
      const novo: Registro = { id: novoId(), ...v.dados, createdAt: agora, updatedAt: agora }
      colecao(banco, 'cartoesPagamento').push(novo)
      const tela = cartaoParaTela(banco, novo)
      return { corpo: { ...tela, cartao: tela }, status: 201 }
    })
  }
  if (!id) return falha('Informe o cartão.', 400)
  if (metodo === 'DELETE') {
    return alterarBanco((banco): Resposta => {
      const lista = colecao(banco, 'cartoesPagamento')
      const i = lista.findIndex((c) => c.id === id)
      if (i < 0) return falha('Cartão não encontrado.', 404)
      const usado = colecao(banco, 'contasAReceber').some((c) => (c.cartao as { cartaoId?: string } | undefined)?.cartaoId === id)
      if (usado) return falha('Este cartão já tem vendas recebidas. Desative-o em vez de excluir.', 409)
      lista.splice(i, 1)
      return { corpo: { ok: true } }
    })
  }
  if (metodo === 'PUT' || metodo === 'PATCH') {
    return alterarBanco((banco): Resposta => {
      const c = colecao(banco, 'cartoesPagamento').find((x) => x.id === id)
      if (!c) return falha('Cartão não encontrado.', 404)
      if (acao === 'ativo') {
        c.ativo = typeof corpo.ativo === 'boolean' ? corpo.ativo : c.ativo === false
      } else {
        const v = validarCartao(banco, { ...c, ...corpo })
        if ('erro' in v) return falha(v.erro)
        Object.assign(c, v.dados)
      }
      c.updatedAt = new Date().toISOString()
      const tela = cartaoParaTela(banco, c)
      return { corpo: { ...tela, cartao: tela, ok: true } }
    })
  }
  return falha('Método não suportado.', 405)
}

/**
 * Cartão usado no recebimento: o escolhido no caixa, ou (totem / sem escolha) o primeiro
 * ativo do tipo, pelo nome.
 */
export function cartaoDoRecebimento(banco: Banco, forma: string, cartaoId: unknown): ConfigCartao {
  const tipo = tipoCartaoDaForma(forma)
  if (!tipo) throw new ErroRecebimento('Forma de pagamento não é cartão.', 400)
  const lista = colecao(banco, 'cartoesPagamento').map((c) => cartaoParaTela(banco, c) as unknown as ConfigCartao)
  if (cartaoId) {
    const c = lista.find((x) => x.id === cartaoId)
    if (!c) throw new ErroRecebimento('Cartão escolhido não encontrado. Recarregue a tela.', 404)
    if (c.tipo !== tipo) throw new ErroRecebimento(`O cartão ${c.nomeExibicao} é de ${c.tipo === 'debito' ? 'débito' : 'crédito'}.`, 400)
    return c
  }
  const ativo = lista.filter((c) => c.tipo === tipo && c.ativo !== false).sort((a, b) => a.nomeExibicao.localeCompare(b.nomeExibicao))[0]
  if (!ativo) {
    throw new ErroRecebimento(
      `Nenhum cartão de ${tipo === 'debito' ? 'débito' : 'crédito'} ativo. Cadastre em Configurações › Financeiro › Cartões de pagamento.`,
      409
    )
  }
  return ativo
}

// ─── Parâmetros de boleto ────────────────────────────────────────────────────

function mascarar(segredo: string): string {
  return segredo.length <= 4 ? '••••' : `••••${segredo.slice(-4)}`
}

function parametroParaTela(p: Registro): Registro & { nome: string; padrao: boolean } {
  const { clientSecret, certificadoBase64, certificadoMime, ...resto } = p
  void certificadoBase64
  void certificadoMime
  const segredo = typeof clientSecret === 'string' ? clientSecret : ''
  return {
    ...resto,
    nome: String(p.nome ?? ''),
    padrao: p.padrao === true,
    ativo: p.ativo !== false,
    clientSecretDefinido: !!segredo,
    clientSecretMascarado: segredo ? mascarar(segredo) : null,
    certificadoNome: p.certificadoNome ?? null,
    ultimoTesteEm: p.ultimoTesteEm ?? null,
    ultimoTesteSucesso: p.ultimoTesteSucesso ?? null,
    ultimoTesteMensagem: p.ultimoTesteMensagem ?? null,
  }
}

const CAMPOS_NUMERICOS_BOLETO = [
  'valorMinimo',
  'valorMaximo',
  'prazoMedioMaximoDias',
  'quantidadeMaximaParcelas',
  'multaAtrasoPercentual',
  'jurosAtrasoPercentualDia',
  'diasMaximosAposVencimento',
  'diasParaNegativar',
]

function aplicarParametro(p: Registro, corpo: Record<string, unknown>): string {
  const nome = String(corpo.nome ?? p.nome ?? '').trim()
  if (nome.length < 2) return 'Informe o nome do parâmetro.'
  p.nome = nome
  for (const campo of CAMPOS_NUMERICOS_BOLETO) {
    if (!(campo in corpo)) continue
    const v = corpo[campo]
    if (v === null || v === '') {
      p[campo] = null
      continue
    }
    const n = num(v)
    if (!Number.isFinite(n) || n < 0) return `Valor inválido em ${campo}.`
    p[campo] = n
  }
  if (p.valorMinimo != null && p.valorMaximo != null && Number(p.valorMinimo) > Number(p.valorMaximo)) {
    return 'O valor mínimo do boleto passa do máximo.'
  }
  for (const campo of ['permitirParcelamento', 'permitirPagamentoAposVencimento', 'negativarAutomaticamente', 'ativo']) {
    if (campo in corpo) p[campo] = corpo[campo] === true
  }
  if ('banco' in corpo) {
    const banco = corpo.banco ? String(corpo.banco) : null
    if (banco && !CODIGO_BANCO[banco]) return 'Banco não suportado.'
    p.banco = banco
  }
  if ('ambiente' in corpo) {
    const ambiente = String(corpo.ambiente ?? 'homologacao')
    if (ambiente !== 'producao' && ambiente !== 'homologacao') return 'Ambiente inválido.'
    p.ambiente = ambiente
  }
  p.tipoIntegracao = 'api'
  if ('urlApi' in corpo) p.urlApi = corpo.urlApi ? String(corpo.urlApi).trim() : null
  if ('clientId' in corpo) p.clientId = corpo.clientId ? String(corpo.clientId).trim() : null
  // Segredo vazio mantém o salvo (a tela nunca recebe o segredo de volta).
  if (typeof corpo.clientSecret === 'string' && corpo.clientSecret.trim()) p.clientSecret = corpo.clientSecret.trim()
  if (corpo.removerCertificado === true) {
    p.certificadoBase64 = null
    p.certificadoMime = null
    p.certificadoNome = null
  }
  if (typeof corpo.certificadoBase64 === 'string' && corpo.certificadoBase64) {
    p.certificadoBase64 = corpo.certificadoBase64
    p.certificadoMime = corpo.certificadoMime ? String(corpo.certificadoMime) : null
    p.certificadoNome = corpo.certificadoNomeArquivo ? String(corpo.certificadoNomeArquivo) : 'certificado'
  }
  return ''
}

function marcarPadrao(banco: Banco, p: Registro) {
  for (const outro of colecao(banco, 'parametrosBoleto')) outro.padrao = outro.id === p.id
}

export async function tratarParametrosBoleto(
  metodo: string,
  segmentos: string[],
  params: URLSearchParams,
  corpo: Record<string, unknown>
): Promise<Resposta | null> {
  if (segmentos[0] !== 'parametros-boleto') return null
  const [, id, acao] = segmentos
  if (metodo === 'GET') {
    const banco = await lerBanco()
    const todos = colecao(banco, 'parametrosBoleto')
    if (id) {
      const p = todos.find((x) => x.id === id)
      return p ? { corpo: { parametro: parametroParaTela(p) } } : falha('Parâmetro não encontrado.', 404)
    }
    const termo = (params.get('q') ?? '').trim().toLowerCase()
    const incluirInativos = params.get('incluirInativos') === 'true'
    const parametros = todos
      .filter((p) => incluirInativos || p.ativo !== false)
      .filter((p) => !termo || String(p.nome ?? '').toLowerCase().includes(termo))
      .map(parametroParaTela)
      .sort((a, b) => Number(b.padrao) - Number(a.padrao) || String(a.nome).localeCompare(String(b.nome)))
    return { corpo: { parametros, total: parametros.length } }
  }
  if (metodo === 'POST' && !id) {
    return alterarBanco((banco): Resposta => {
      const agora = new Date().toISOString()
      const novo: Registro = { id: novoId(), ativo: true, padrao: false, ambiente: 'homologacao', createdAt: agora, updatedAt: agora }
      const problema = aplicarParametro(novo, corpo)
      if (problema) return falha(problema)
      const lista = colecao(banco, 'parametrosBoleto')
      lista.push(novo)
      if (corpo.padrao === true || !lista.some((p) => p.padrao === true && p.id !== novo.id)) marcarPadrao(banco, novo)
      const tela = parametroParaTela(novo)
      return { corpo: { ...tela, parametro: tela }, status: 201 }
    })
  }
  if (!id) return falha('Informe o parâmetro.', 400)
  if (metodo === 'POST' && acao === 'testar-conexao') {
    return alterarBanco((banco): Resposta => {
      const p = colecao(banco, 'parametrosBoleto').find((x) => x.id === id)
      if (!p) return falha('Parâmetro não encontrado.', 404)
      let sucesso = false
      let mensagem = ''
      if (!p.banco) mensagem = 'Escolha o banco do parâmetro.'
      else if (p.ambiente !== 'homologacao') {
        mensagem = 'Produção ainda está bloqueada: o sistema não chama a API real do banco. Use o ambiente Homologação para testar.'
      } else {
        sucesso = true
        mensagem = 'Homologação: geração de boleto de teste pronta. Nenhum banco foi chamado e nenhum boleto é registrado.'
      }
      p.ultimoTesteEm = new Date().toISOString()
      p.ultimoTesteSucesso = sucesso
      p.ultimoTesteMensagem = mensagem
      return { corpo: { sucesso, mensagem, ultimoTesteEm: p.ultimoTesteEm } }
    })
  }
  if (metodo === 'DELETE') {
    return alterarBanco((banco): Resposta => {
      const lista = colecao(banco, 'parametrosBoleto')
      const i = lista.findIndex((p) => p.id === id)
      if (i < 0) return falha('Parâmetro não encontrado.', 404)
      const usado = colecao(banco, 'contasAReceber').some((c) => (c.boleto as { parametroId?: string } | undefined)?.parametroId === id)
      if (usado) return falha('Este parâmetro já gerou boletos. Desative-o em vez de excluir.', 409)
      lista.splice(i, 1)
      return { corpo: { ok: true } }
    })
  }
  if (metodo === 'PUT' || metodo === 'PATCH') {
    return alterarBanco((banco): Resposta => {
      const p = colecao(banco, 'parametrosBoleto').find((x) => x.id === id)
      if (!p) return falha('Parâmetro não encontrado.', 404)
      if (acao === 'padrao') {
        if (p.ativo === false) return falha('Ative o parâmetro antes de torná-lo padrão.', 409)
        marcarPadrao(banco, p)
      } else if (acao === 'ativo') {
        p.ativo = typeof corpo.ativo === 'boolean' ? corpo.ativo : p.ativo === false
      } else {
        const problema = aplicarParametro(p, corpo)
        if (problema) return falha(problema)
        if (corpo.padrao === true && p.ativo !== false) marcarPadrao(banco, p)
        else if (corpo.padrao === false) p.padrao = false
      }
      p.updatedAt = new Date().toISOString()
      const tela = parametroParaTela(p)
      return { corpo: { ...tela, parametro: tela, ok: true } }
    })
  }
  return falha('Método não suportado.', 405)
}

export type BoletoGerado = {
  contaReceberId: string
  codigo: string
  vencimento: string
  valor: number
  nossoNumero: string
  linhaDigitavel: string
}

/**
 * Venda no boleto: gera um boleto por conta do cliente em aberto no pedido, com o
 * parâmetro padrão. Só em Homologação (números de teste). Falha → nada é gravado.
 */
export function emitirBoletosDaVenda(banco: Banco, pedido: Registro): BoletoGerado[] {
  const p = colecao(banco, 'parametrosBoleto').find((x) => x.padrao === true && x.ativo !== false)
  if (!p) {
    throw new ErroRecebimento('Nenhum parâmetro de boleto padrão ativo. Cadastre e marque um padrão em Configurações › Integrações › Boleto.')
  }
  const nome = String(p.nome)
  if (p.ambiente !== 'homologacao') {
    throw new ErroRecebimento(
      `O parâmetro de boleto padrão (${nome}) está em Produção. A geração real no banco ainda não está ligada: use um parâmetro em Homologação.`
    )
  }
  const codigoBanco = CODIGO_BANCO[String(p.banco ?? '')]
  if (!codigoBanco) throw new ErroRecebimento(`Escolha o banco do parâmetro de boleto ${nome}.`)
  const contas = contasParaBoleto(banco, pedido)
  if (!contas.length) throw new ErroRecebimento(`O pedido nº ${pedido.numero} não tem parcelas em aberto para gerar boleto.`)
  if (contas.length > 1) {
    if (p.permitirParcelamento !== true) throw new ErroRecebimento(`O parâmetro de boleto ${nome} não permite parcelar (${contas.length} parcelas).`)
    const max = Number(p.quantidadeMaximaParcelas) || 0
    if (max && contas.length > max) throw new ErroRecebimento(`O parâmetro de boleto ${nome} aceita até ${max} parcelas; a venda tem ${contas.length}.`)
  }
  const hoje = hojeLocalFinanceiro()
  for (const c of contas) {
    const valor = Number(c.saldoDevedor) || 0
    if (p.valorMinimo != null && valor + 0.005 < Number(p.valorMinimo)) {
      throw new ErroRecebimento(`A parcela ${c.numeroDocumento} (${moeda(valor)}) fica abaixo do valor mínimo do boleto (${moeda(Number(p.valorMinimo))}).`)
    }
    if (p.valorMaximo != null && valor - 0.005 > Number(p.valorMaximo)) {
      throw new ErroRecebimento(`A parcela ${c.numeroDocumento} (${moeda(valor)}) passa do valor máximo do boleto (${moeda(Number(p.valorMaximo))}).`)
    }
  }
  const prazoMax = Number(p.prazoMedioMaximoDias) || 0
  if (prazoMax) {
    const dias = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00`) - Date.parse(`${hoje}T00:00:00`)) / 86400000)
    const medio = contas.reduce((s, c) => s + dias(String(c.vencimento)), 0) / contas.length
    if (medio > prazoMax + 0.001) {
      throw new ErroRecebimento(`O prazo médio dos boletos (${Math.round(medio)} dias) passa do máximo do parâmetro ${nome} (${prazoMax} dias).`)
    }
  }
  const contadores = (banco.contadores as Record<string, number> | undefined) ?? {}
  const chave = `boleto:${p.id}`
  const gerados: BoletoGerado[] = []
  for (const c of contas) {
    const sequencia = (Number(contadores[chave]) || 0) + 1
    contadores[chave] = sequencia
    const nossoNumero = String(sequencia).padStart(10, '0')
    const valor = Number(c.saldoDevedor) || 0
    const vencimento = String(c.vencimento)
    const codigo = montarCodigoBoleto({ codigoBanco, vencimento, valor, nossoNumero })
    c.boleto = {
      id: novoId(),
      parametroId: p.id,
      parametroNome: nome,
      banco: p.banco,
      codigoBanco,
      ambiente: 'homologacao',
      nossoNumero,
      linhaDigitavel: codigo.linhaDigitavel,
      codigoBarras: codigo.codigoBarras,
      vencimento,
      valor,
      multaPercentual: p.multaAtrasoPercentual ?? null,
      jurosPercentual: p.jurosAtrasoPercentualDia ?? null,
      status: 'emitido',
      emitidoEm: new Date().toISOString(),
    }
    c.observacao = `${c.observacao ?? ''} Boleto de teste (homologação, ${nome}) nosso número ${nossoNumero}, linha digitável ${codigo.linhaDigitavel}.`.trim()
    c.updatedAt = new Date().toISOString()
    gerados.push({ contaReceberId: String(c.id), codigo: String(c.codigo), vencimento, valor, nossoNumero, linhaDigitavel: codigo.linhaDigitavel })
  }
  banco.contadores = contadores
  return gerados
}

// ─── Pagamento em várias formas (até 3) ──────────────────────────────────────

export const MAXIMO_FORMAS_PAGAMENTO = 3
const FORMAS_VALIDAS = ['dinheiro', 'pix', 'cartao_credito', 'cartao_debito', 'boleto', FORMA_CREDITO_CLIENTE]
const ROTULO_FORMA: Record<string, string> = {
  dinheiro: 'dinheiro',
  pix: 'Pix',
  cartao_credito: 'cartão de crédito',
  cartao_debito: 'cartão de débito',
  boleto: 'boleto',
  [FORMA_CREDITO_CLIENTE]: 'crédito do cliente',
}

export type ParteConferida = {
  forma: string
  valor: number
  valorRecebido: number
  troco: number
  numeroParcelas: number | null
  cartao: ConfigCartao | null
  recebiveis: RecebiveisCartao | null
  /** Crédito do cliente: CPF/CNPJ (só dígitos) de quem tem o crédito. */
  documentoCredito?: string
}

/**
 * Confere as partes antes de gravar: 2 a 3 formas, soma igual ao total, formas aceitas
 * pela condição, dinheiro com turno aberto e cartões com taxa para as parcelas.
 */
export function conferirPartes(
  banco: Banco,
  corpoPartes: Record<string, unknown>[],
  contexto: {
    total: number
    formasAceitas: string[]
    parcelasMaximas: number
    usuarioId: string
    hoje: string
    /** CPF/CNPJ (só dígitos) do cliente: para usar o crédito dele. */
    documentoCliente?: string
  }
): { erro: string } | { partes: ParteConferida[]; turno: Registro | undefined } {
  if (corpoPartes.length > MAXIMO_FORMAS_PAGAMENTO) return { erro: `Receba em no máximo ${MAXIMO_FORMAS_PAGAMENTO} formas de pagamento.` }
  const partes: ParteConferida[] = []
  for (const [i, p] of corpoPartes.entries()) {
    const n = i + 1
    const forma = String(p.forma ?? '')
    if (!FORMAS_VALIDAS.includes(forma)) return { erro: `Escolha a forma de pagamento da parte ${n}.` }
    const valor = arred(num(p.valor))
    if (!Number.isFinite(valor) || valor <= 0) return { erro: `Informe o valor da parte ${n} (${ROTULO_FORMA[forma]}).` }
    // Crédito do cliente vale em qualquer condição: é dinheiro que já é dele.
    const recusa = forma === FORMA_CREDITO_CLIENTE ? '' : recusaFormaNaoAceita(contexto.formasAceitas, forma)
    if (recusa) return { erro: recusa }
    const numeroParcelas = forma === 'cartao_credito' ? Math.max(1, Math.floor(num(p.numeroParcelas) || 1)) : null
    if (numeroParcelas && contexto.formasAceitas.length && contexto.parcelasMaximas && numeroParcelas > contexto.parcelasMaximas) {
      return { erro: `A condição deste orçamento aceita o crédito em até ${contexto.parcelasMaximas}x.` }
    }
    let cartao: ConfigCartao | null = null
    let recebiveis: RecebiveisCartao | null = null
    if (forma === 'cartao_credito' || forma === 'cartao_debito') {
      cartao = cartaoDoRecebimento(banco, forma, p.cartaoId)
      const calculo = calcularRecebiveisCartao(cartao, valor, numeroParcelas ?? 1, contexto.hoje)
      if ('erro' in calculo) return { erro: `Parte ${n}: ${calculo.erro}` }
      recebiveis = calculo
    }
    let valorRecebido = valor
    if (forma === 'dinheiro') {
      valorRecebido = p.valorRecebido === undefined || p.valorRecebido === '' ? valor : arred(num(p.valorRecebido))
      if (!Number.isFinite(valorRecebido) || valorRecebido + 0.0001 < valor) {
        return { erro: `Parte ${n}: o dinheiro recebido é menor que o valor da parte.` }
      }
    }
    const documentoCredito = forma === FORMA_CREDITO_CLIENTE ? contexto.documentoCliente ?? '' : undefined
    partes.push({ forma, valor, valorRecebido, troco: arred(valorRecebido - valor), numeroParcelas, cartao, recebiveis, documentoCredito })
  }
  if (partes.filter((p) => p.forma === 'dinheiro').length > 1) return { erro: 'Use o dinheiro em uma parte só.' }
  if (partes.filter((p) => p.forma === FORMA_CREDITO_CLIENTE).length > 1) return { erro: 'Use o crédito do cliente em uma parte só.' }
  const parteCredito = partes.find((p) => p.forma === FORMA_CREDITO_CLIENTE)
  if (parteCredito) {
    if (!contexto.documentoCliente) return { erro: 'Crédito do cliente só para cliente do cadastro (com CPF/CNPJ).' }
    const saldo = saldoDeCredito(banco, contexto.documentoCliente)
    if (parteCredito.valor > saldo + 0.005) {
      return { erro: `O cliente tem ${moeda(saldo)} de crédito; a parte em crédito (${moeda(parteCredito.valor)}) passa disso.` }
    }
  }
  if (partes.filter((p) => p.forma === 'boleto').length > 1) return { erro: 'Use o boleto em uma parte só.' }
  if (partes.filter((p) => p.forma === 'pix').length > 1) return { erro: 'Use o Pix em uma parte só.' }
  const soma = arred(partes.reduce((s, p) => s + p.valor, 0))
  const total = arred(contexto.total)
  if (Math.abs(soma - total) > 0.005) {
    return {
      erro:
        soma < total
          ? `As formas somam ${moeda(soma)}; faltam ${moeda(arred(total - soma))} para o total de ${moeda(total)}.`
          : `As formas somam ${moeda(soma)}; passam ${moeda(arred(soma - total))} do total de ${moeda(total)}.`,
    }
  }
  const turno = partes.some((p) => p.forma === 'dinheiro') ? turnoAbertoDe(banco, contexto.usuarioId) : undefined
  if (partes.some((p) => p.forma === 'dinheiro') && !turno) {
    return { erro: 'Abra o turno do caixa (botão Abrir turno, no alto da tela) antes de receber em dinheiro.' }
  }
  return { partes, turno }
}

/**
 * Lança cada parte no financeiro: cartão → contas da adquirente; dinheiro/Pix → conta
 * paga (dinheiro no turno); boleto → parcelas em aberto com boleto. As contas do cliente
 * que o pedido já tinha (pedido fechado antes) são canceladas primeiro.
 */
export function lancarPartes(banco: Banco, pedido: Registro, partes: ParteConferida[], turno: Registro | undefined): BoletoGerado[] {
  const descricao = partes.map((p) => `${ROTULO_FORMA[p.forma]} ${moeda(p.valor)}`).join(' + ')
  cancelarContasAbertasDoCliente(banco, pedido, `Pago no caixa em ${partes.length} formas (${descricao}): substituída pelas contas de cada forma.`)
  partes.forEach((p, i) => {
    const rotuloParte = `Parte ${i + 1}/${partes.length} do pagamento (${descricao}).`
    if (p.cartao && p.recebiveis) {
      gerarRecebiveisCartao(banco, pedido, p.cartao, p.recebiveis, p.forma, { cancelarContasDoCliente: false })
      return
    }
    const criadas = criarContasDoCliente(banco, pedido, { pago: p.forma !== 'boleto', forma: p.forma, valor: p.valor, rotuloParte })
    // Crédito do cliente: baixa o valor das contas a pagar de crédito (total ou parcial).
    if (p.forma === FORMA_CREDITO_CLIENTE) {
      const falha = usarCredito(banco, p.documentoCredito ?? '', p.valor, `pedido de venda nº ${pedido.numero}`)
      if (falha) throw new ErroRecebimento(falha)
    }
    if (p.forma === 'dinheiro' && turno) lancarDinheiroNoTurno(banco, turno, pedido, p.valor, criadas.map((c) => String(c.id)))
  })
  return partes.some((p) => p.forma === 'boleto') ? emitirBoletosDaVenda(banco, pedido) : []
}

/** Como a parte fica registrada no pagamento do pedido. */
export function partesParaRegistro(partes: ParteConferida[]) {
  return partes.map((p) => ({
    forma: p.forma,
    valor: p.valor,
    valorRecebido: p.valorRecebido,
    troco: p.troco,
    numeroParcelas: p.numeroParcelas,
    cartaoId: p.cartao?.id ?? null,
    cartaoNome: p.cartao ? rotuloCartao(p.cartao) : null,
  }))
}
