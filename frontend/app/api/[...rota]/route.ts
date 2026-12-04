/**
 * API local do ERP — substitui o backend externo.
 * Todas as chamadas de `clienteHttp` (services/api.ts) chegam aqui e são
 * respondidas a partir de frontend/dados/db.json (ver lib/servidor/banco-json.ts).
 *
 * - Recursos conhecidos (RECURSOS) têm CRUD genérico:
 *     GET /x        → { [plural]: lista, total }
 *     GET /x/:id    → { [singular]: item }
 *     POST /x       → cria e devolve { [singular]: item, ...item }
 *     PUT|PATCH /x/:id[/acao] → mescla o corpo no registro
 *     DELETE /x/:id → remove
 * - Rotas especiais: autenticação, pendências, próximos números etc.
 * - Rotas não implementadas respondem vazio (200), para as telas abrirem sem erro.
 */
import { NextRequest, NextResponse } from 'next/server'
import {
  alterarBanco,
  colecao,
  comLeituraUnica,
  ErroBancoIndisponivel,
  hashAntigo,
  hashSenha,
  lerBanco,
  novoId,
  proximoNumero,
  type Banco,
  type Registro,
  type Sessao,
} from '@/lib/servidor/banco-json'
import { paginasPermitidas } from '@/lib/perfil-design-cliente'
import { faltaObservacaoInterna } from '@/lib/orcamento-layout'
import { montarDocumentoOrcamento, telefonesParaEnvio } from '@/lib/servidor/orcamento-documento'
import {
  erroAgendamentoEntrega,
  erroClienteSemCadastro,
  exigeAgendamento,
  normalizarParametrosVendas,
  prazoRetirada,
  retiradaVencida,
  validarParametrosVendas,
} from '@/lib/entrega-agendada'
import { ErroWms, tratarWms } from '@/lib/servidor/wms'
import { tratarPessoas } from '@/lib/servidor/pessoas'
import { tratarPontoRep, tratarTerminalPonto } from '@/lib/servidor/ponto-rep'
import { tratarContratacao, tratarPortalContratado } from '@/lib/servidor/contratacao'
import { COLECOES_COM_CONTAS, comContas, documentoDaPessoa, gravarContasDaPessoa, migrarContasParaPessoa } from '@/lib/servidor/contas-pessoa'
import { tratarVendasGestao } from '@/lib/servidor/vendas-gestao'
import { aplicarCondicaoNoOrcamento, tratarCondicoesPagamento } from '@/lib/servidor/condicoes-pagamento'
import { percentualDoPagamento, precoNaCondicao, recusaFormaNaoAceita } from '@/lib/financeiro/condicoes-pagamento'
import { gerarNotaDoPedido, tratarNotasFiscais } from '@/lib/servidor/notas-fiscais'
import { momentoDaNota } from '@/lib/notas-fiscais'
import { baixarPedido, faltaDeEstoque, itensQueSaem, kardex, saldosDoProduto } from '@/lib/servidor/estoque'
import { ErroRecebimento, gerarContasDaVenda, gerarRecebiveisCartao, hojeLocalFinanceiro, quitarContasDaVenda } from '@/lib/servidor/financeiro-vendas'
import {
  FORMA_CREDITO_CLIENTE,
  clientePorDocumento,
  documentoDoOrcamento,
  saldoDeCredito,
} from '@/lib/servidor/credito-cliente'
import {
  cartaoDoRecebimento,
  conferirPartes,
  emitirBoletosDaVenda,
  lancarDinheiroNoTurno,
  lancarPartes,
  partesParaRegistro,
  type ParteConferida,
  tratarCartoesPagamento,
  tratarParametrosBoleto,
  tratarTurnosCaixa,
  turnoAbertoDe,
  type BoletoGerado,
} from '@/lib/servidor/recebimento'
import { calcularRecebiveisCartao, rotuloCartao, type RecebiveisCartao } from '@/lib/financeiro/recebimento-cartao'
import { ErroLogistica, iniciarLogistica, separacaoPendente, tratarLogistica, tratarRequisicoes } from '@/lib/servidor/logistica'
import { tratarMissoesSeparacao } from '@/lib/servidor/missoes-separacao'
import { ErroEndereco, tratarEstoqueEnderecos } from '@/lib/servidor/estoque-enderecos'
import { etapaDoPedido, modalidadeDoPedido } from '@/lib/logistica'
import { tratarBaixas, tratarConsultasFinanceiras } from '@/lib/servidor/baixas'
import { tratarIntegracoes } from '@/lib/servidor/integracoes'
import { tratarZapsign } from '@/lib/servidor/zapsign'
import { tratarFocusNfe } from '@/lib/servidor/focus-nfe'
import { transmitirPendentes } from '@/lib/servidor/emissao-focus'
import { validarCnpj, validarCpf } from '@/lib/documentos'
import { consultarAuditoria, estadoAnterior, migrarAuditoriaDoBanco, registrarAuditoria } from '@/lib/servidor/auditoria'
import {
  encontrarParaLogin,
  garantirMigracaoAcessos,
  listarComoUsuarios,
  montarPerfilPessoa,
  motivoBloqueio,
  prepararAcessoDoCorpo,
  protegerCargoFixo,
  senhaConfere,
} from '@/lib/servidor/acessos'
import { alteraAcesso, autorizarRota, exigeConfirmacaoSenha } from '@/lib/autorizacao'
import { confirmacaoValida, emitirConfirmacao, gastarConfirmacao } from '@/lib/servidor/confirmacao-senha'
import { conferirDesconto, limiteDaPessoa, type FalhaDesconto } from '@/lib/servidor/descontos'
import { ErroDevolucao, devolverPorPrazoDeRetirada, tratarDevolucoes } from '@/lib/servidor/devolucoes'
import { CAMPOS_POR_RECURSO, preservarCamposBloqueados } from '@/lib/liberacoes'
import { ErroNcm, conferirNcmDoProduto, garantirNcmsDosProdutos, tratarNcms } from '@/lib/servidor/ncms'
import { ErroSugestao, tratarSugestaoCompras } from '@/lib/servidor/sugestao-compras'
import { ErroCompras, conferirAprovacaoPedido, tratarConfigCompras } from '@/lib/servidor/compras-gestao'
import { montarDashboard } from '@/lib/servidor/dashboard'
import { ErroIa, interpretarPedido, type AnexoPedido } from '@/lib/servidor/ia-orcamento'
import { CONFIG_FRETE_PADRAO, validarConfigFrete, type ConfigFrete, type PontoMapa } from '@/lib/frete'
import { normalizarParametrizacao, validarParametrizacao } from '@/lib/parametrizacao-custos'
import { ErroMapa, buscarEndereco, calcularRota, localizarEndereco, type PartesEndereco } from '@/lib/servidor/mapas'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Recurso = { colecao: string; plural: string; singular: string }

/** Caminho da API → coleção no db.json e chaves usadas nas respostas. */
const RECURSOS: Record<string, Recurso> = {
  clientes: { colecao: 'clientes', plural: 'clientes', singular: 'cliente' },
  fornecedores: { colecao: 'fornecedores', plural: 'fornecedores', singular: 'fornecedor' },
  transportadoras: { colecao: 'transportadoras', plural: 'transportadoras', singular: 'transportadora' },
  'tipos-veiculo': { colecao: 'tiposVeiculo', plural: 'tiposVeiculo', singular: 'tipoVeiculo' },
  produtos: { colecao: 'produtos', plural: 'produtos', singular: 'produto' },
  'produtos/marcas': { colecao: 'marcas', plural: 'marcas', singular: 'marca' },
  'produtos/unidades-medida': { colecao: 'unidadesMedida', plural: 'unidades', singular: 'unidade' },
  orcamentos: { colecao: 'orcamentos', plural: 'orcamentos', singular: 'orcamento' },
  'pedidos-venda': { colecao: 'pedidosVenda', plural: 'pedidos', singular: 'pedido' },
  'pedidos-compra': { colecao: 'pedidosCompra', plural: 'pedidos', singular: 'pedido' },
  'devolucoes-venda': { colecao: 'devolucoesVenda', plural: 'devolucoes', singular: 'devolucao' },
  'contas-a-pagar': { colecao: 'contasAPagar', plural: 'contas', singular: 'conta' },
  'contas-a-receber': { colecao: 'contasAReceber', plural: 'contas', singular: 'conta' },
  contas: { colecao: 'contas', plural: 'contas', singular: 'conta' },
  'planos-financeiros': { colecao: 'planosFinanceiros', plural: 'planos', singular: 'plano' },
  cfops: { colecao: 'cfops', plural: 'cfops', singular: 'cfop' },
  companies: { colecao: 'empresas', plural: 'empresas', singular: 'empresa' },
  roles: { colecao: 'papeis', plural: 'papeis', singular: 'papel' },
  permissions: { colecao: 'permissoes', plural: 'permissoes', singular: 'permissao' },
  requisicoes: { colecao: 'requisicoes', plural: 'requisicoes', singular: 'requisicao' },
  funcionarios: { colecao: 'funcionarios', plural: 'funcionarios', singular: 'funcionario' },
  // Pessoas (RH)
  jornadas: { colecao: 'jornadas', plural: 'jornadas', singular: 'jornada' },
  cargos: { colecao: 'cargos', plural: 'cargos', singular: 'cargo' },
  'regras-salario': { colecao: 'regrasSalario', plural: 'regras', singular: 'regra' },
  'regras-comissao': { colecao: 'regrasComissao', plural: 'regras', singular: 'regra' },
  'registros-ponto': { colecao: 'registrosPonto', plural: 'registros', singular: 'registro' },
  ferias: { colecao: 'ferias', plural: 'ferias', singular: 'programacao' },
  admissoes: { colecao: 'admissoes', plural: 'admissoes', singular: 'admissao' },
  contracheques: { colecao: 'contracheques', plural: 'contracheques', singular: 'contracheque' },
  'desempenho-lancamentos': { colecao: 'lancamentosDesempenho', plural: 'lancamentos', singular: 'lancamento' },
  'recorrencias-financeiras': {
    colecao: 'recorrenciasFinanceiras',
    plural: 'recorrencias',
    singular: 'recorrencia',
  },
  // Recebimento: adquirentes (CRUD genérico); cartões, boletos e turnos têm rotas próprias (lib/servidor/recebimento.ts).
  adquirentes: { colecao: 'adquirentes', plural: 'adquirentes', singular: 'adquirente' },
  'cartoes-pagamento': { colecao: 'cartoesPagamento', plural: 'cartoes', singular: 'cartao' },
  'parametros-boleto': { colecao: 'parametrosBoleto', plural: 'parametros', singular: 'parametro' },
  'turnos-caixa': { colecao: 'turnosCaixa', plural: 'turnos', singular: 'turno' },
}

/** Coleções que recebem número sequencial ao criar. */
const COM_NUMERO = new Set(['orcamentos', 'pedidosVenda', 'pedidosCompra'])

/** Campos controlados pelo fluxo (pagamento, nota, saída): o CRUD genérico não grava. */
const CAMPOS_DE_FLUXO: Record<string, string[]> = {
  orcamentos: ['status', 'pedidoVenda', 'descontoLiberado'],
  pedidosVenda: ['status', 'pagamento', 'notaFiscal', 'saidaEstoque', 'orcamentoId'],
  notasFiscais: ['status', 'numero', 'totais', 'itens'],
  devolucoesVenda: ['itens', 'total', 'notaFiscal'],
}

const NAO_IMPLEMENTADO = 'Esta função ainda não está ligada no sistema (API local). Nada foi gravado.'

/** Campos que nunca saem da API. */
const CAMPOS_PRIVADOS = new Set(['senhaHash', 'login'])

// ─── Utilitários ─────────────────────────────────────────────────────────────

function json(corpo: unknown, status = 200) {
  return NextResponse.json(corpo, { status })
}

function erro(mensagem: string, status: number) {
  return json({ mensagem }, status)
}

/** Entrega "Entregar" sem data/período, ou fora do prazo de Parâmetros de vendas. */
function erroAgendamentoDoOrcamento(banco: Banco, orcamento: Registro): string | null {
  const { diasMaximoEntrega } = normalizarParametrosVendas(banco.parametrosVendas)
  return erroAgendamentoEntrega(
    orcamento.prazoEntrega,
    orcamento.dataEntrega,
    orcamento.periodoEntrega,
    hojeLocalFinanceiro(),
    diasMaximoEntrega
  )
}

/** Desconto acima do limite: devolve o código e os percentuais para a tela pedir a liberação. */
function erroDesconto(falha: FalhaDesconto) {
  return json({ mensagem: falha.erro, codigo: falha.codigo, percentual: falha.percentual, limite: falha.limite }, falha.status)
}

function limpar<T>(valor: T): T {
  if (Array.isArray(valor)) return valor.map(limpar) as T
  if (valor && typeof valor === 'object') {
    const objeto = valor as Record<string, unknown>
    const limpo = Object.fromEntries(
      Object.entries(objeto)
        .filter(([chave]) => !CAMPOS_PRIVADOS.has(chave))
        .map(([chave, v]) => [chave, limpar(v)])
    )
    // O hash da senha nunca sai; a tela só precisa saber se já existe senha.
    if ('senhaHash' in objeto) limpo.temSenha = !!objeto.senhaHash
    return limpo as T
  }
  return valor
}

function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

function camelCase(texto: string): string {
  return texto.replace(/[-_.](\w)/g, (_, letra: string) => letra.toUpperCase())
}

/** Data de hoje no fuso do computador (UTC viraria o dia às 21h no Brasil). */
function hojeIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function lerCorpo(req: NextRequest): Promise<Record<string, unknown>> {
  if (req.method === 'GET' || req.method === 'DELETE') return {}
  const tipo = req.headers.get('content-type') ?? ''
  try {
    if (tipo.includes('application/json')) return (await req.json()) as Record<string, unknown>
    if (tipo.includes('multipart/form-data') || tipo.includes('urlencoded')) {
      const form = await req.formData()
      const corpo: Record<string, unknown> = {}
      form.forEach((valor, chave) => {
        if (typeof valor === 'string') corpo[chave] = valor
      })
      return corpo
    }
  } catch {
    /* corpo vazio ou inválido */
  }
  return {}
}

/**
 * Rotas sem implementação cujas telas esperam um campo com nome diferente
 * do último trecho do caminho. Sem isso a tela lê `undefined` e quebra.
 */
const CAMPOS_VAZIOS_POR_ROTA: Record<string, Record<string, unknown>> = {
  'movimentacoes-financeiras': { movimentacoes: [] },
  auditoria: { logs: [] },
  'fluxo-de-caixa': { dias: [] },
}

/** Resposta vazia genérica para rotas sem implementação. */
function vazio(segmentos: string[]) {
  const ultimo = segmentos.filter((s) => !/^[0-9a-f-]{8,}$/i.test(s)).pop() ?? 'itens'
  return {
    ...CAMPOS_VAZIOS_POR_ROTA[segmentos.join('/')],
    [camelCase(ultimo)]: [],
    itens: [],
    dados: [],
    lista: [],
    total: 0,
    pagina: 1,
    limite: 50,
  }
}

/**
 * Texto pesquisável do registro: valores de texto e número (até 3 níveis), sem os nomes dos
 * campos e sem textos longos (anexos em base64, imagens, XML), que pesavam em cada busca.
 */
function textoDeBusca(valor: unknown, partes: string[] = [], nivel = 0): string[] {
  if (typeof valor === 'string') {
    if (valor.length <= 300) partes.push(valor)
  } else if (typeof valor === 'number') {
    partes.push(String(valor))
  } else if (valor && typeof valor === 'object' && nivel < 3) {
    for (const v of Array.isArray(valor) ? valor : Object.values(valor)) textoDeBusca(v, partes, nivel + 1)
  }
  return partes
}

function listar(itens: Registro[], params: URLSearchParams) {
  let lista = [...itens]
  const termo = (params.get('q') ?? params.get('busca') ?? params.get('termo') ?? '').trim()
  if (termo) {
    const partes = normalizar(termo).split(/\s+/)
    lista = lista.filter((item) => {
      const texto = normalizar(textoDeBusca(item).join(' '))
      return partes.every((parte) => texto.includes(parte))
    })
  }
  // Filtro por igualdade para parâmetros que existem como campo (status, tipo...).
  params.forEach((valor, chave) => {
    if (!valor || ['q', 'busca', 'termo', 'pagina', 'limite'].includes(chave)) return
    if (!lista.some((item) => chave in item)) return
    lista = lista.filter((item) => String(item[chave]) === valor)
  })
  const total = lista.length
  const pagina = Number(params.get('pagina') ?? 0)
  const limite = Number(params.get('limite') ?? 0)
  if (pagina > 0 && limite > 0) lista = lista.slice((pagina - 1) * limite, pagina * limite)
  return { lista, total }
}

/** Cada item do orçamento com id próprio (a tela usa o id para saber qual linha alterar). */
function garantirIdsDosItens(o: Registro) {
  if (!Array.isArray(o.itens)) return
  o.itens = (o.itens as Registro[]).map((item) => (item && typeof item === 'object' && !item.id ? { ...item, id: novoId() } : item))
}

function totalOrcamento(corpo: Record<string, unknown>): number {
  const itens = Array.isArray(corpo.itens) ? (corpo.itens as Record<string, unknown>[]) : []
  const produtos = itens.reduce((soma, item) => {
    const qtd = Number(item.quantidade) || 0
    // Acréscimo/desconto da condição de pagamento embutido no preço unitário (Configurações › Financeiro).
    const preco = precoNaCondicao(item.precoUnitario, corpo.ajusteCondicaoPercentual)
    const desconto = Number(item.percentualDesconto) || 0
    // Cada linha arredondada ao centavo, igual ao total do item no pedido e na nota.
    return soma + Math.round(qtd * preco * (1 - desconto / 100) * 100) / 100
  }, 0)
  const st = itens.reduce((soma, item) => soma + (Number(item.valorSt) || 0), 0)
  return (
    Math.round(
      (produtos +
        st -
        (Number(corpo.descontoTotal) || 0) +
        (Number(corpo.valorFrete) || 0) +
        (Number(corpo.outrasDespesas) || 0)) *
        100
    ) / 100
  )
}

/**
 * Recebimento com condição cadastrada: total nas formas sem parcelas (ajuste geral) e total no
 * crédito para cada quantidade de parcelas (acréscimo da tabela). null = orçamento antigo.
 */
function totaisDoPagamento(o: Registro): { geral: number; credito: number[] } | null {
  if (!Array.isArray(o.formasPagamento) || !o.formasPagamento.length) return null
  const base = o as Parameters<typeof percentualDoPagamento>[0]
  const tabela = Array.isArray(o.acrescimoParcelas) ? (o.acrescimoParcelas as number[]) : []
  return {
    geral: totalOrcamento({ ...o, ajusteCondicaoPercentual: percentualDoPagamento(base, null, null) }),
    credito: tabela.map((_, i) => totalOrcamento({ ...o, ajusteCondicaoPercentual: percentualDoPagamento(base, 'cartao_credito', i + 1) })),
  }
}

/**
 * Trava de preço: item vendido abaixo do custo do produto (preço líquido com desconto)
 * só passa se quem fecha é Administrador. Devolve o motivo da recusa ou ''.
 */
function vendaAbaixoDoCusto(banco: Banco, orcamento: Registro, usuario: Registro): string {
  if (montarPerfilPessoa(banco, usuario).ehAdmin) return ''
  const abaixo: string[] = []
  for (const item of (orcamento.itens as Record<string, unknown>[] | undefined) ?? []) {
    const produto = colecao(banco, 'produtos').find((p) => p.id === item.produtoId || (item.codigo && p.sku === item.codigo))
    const custo = Number(produto?.precoCusto) || 0
    // Preço que o cliente paga: com o acréscimo/desconto da condição de pagamento.
    const preco = precoNaCondicao(item.precoUnitario, orcamento.ajusteCondicaoPercentual)
    const liquido = preco * (1 - (Number(item.percentualDesconto) || 0) / 100)
    if (custo > 0 && liquido + 0.005 < custo) {
      abaixo.push(`${item.descricao ?? produto?.nomeVenda}: R$ ${liquido.toFixed(2).replace('.', ',')} (custo R$ ${custo.toFixed(2).replace('.', ',')})`)
    }
  }
  return abaixo.length ? `Venda abaixo do custo — só o Administrador pode fechar: ${abaixo.join('; ')}.` : ''
}

/** Pedido do orçamento que o vendedor já fechou e o cliente ainda não pagou (ou undefined). */
function pedidoAguardandoPagamento(pedidos: Registro[], orcamento: Registro): Registro | undefined {
  if (orcamento.status !== 'convertido') return undefined
  const id = (orcamento.pedidoVenda as { id?: string } | undefined)?.id
  const pedido = pedidos.find((p) => p.id === id)
  return pedido && etapaDoPedido(pedido) === 'aguardando_pagamento' && !pedido.pagamento ? pedido : undefined
}

/** Cria o pedido de venda a partir de um orçamento finalizado. */
function gerarPedidoVenda(banco: Banco, orcamento: Registro) {
  const pedidos = colecao(banco, 'pedidosVenda')
  const itens = (Array.isArray(orcamento.itens) ? (orcamento.itens as Record<string, unknown>[]) : []).map(
    (item) => {
      const qtd = Number(item.quantidade) || 0
      // Preço já com o acréscimo/desconto da condição de pagamento: é o que o cliente paga,
      // e a nota fiscal, a comissão e os relatórios somam os itens.
      const precoTabela = Number(item.precoUnitario) || 0
      const preco = precoNaCondicao(precoTabela, orcamento.ajusteCondicaoPercentual)
      const desconto = Number(item.percentualDesconto) || 0
      const produto = colecao(banco, 'produtos').find((p) => p.id === item.produtoId || (item.codigo && p.sku === item.codigo))
      return {
        id: String(item.id ?? novoId()),
        // Produto e custo do dia da venda: base da comissão e do custo no DRE.
        produtoId: item.produtoId ?? produto?.id ?? null,
        precoCusto: Number(produto?.precoCusto) || 0,
        codigo: item.codigo,
        descricao: item.descricao,
        marca: item.marca,
        quantidade: qtd,
        unidade: item.unidade,
        precoUnitario: preco,
        precoTabela,
        percentualDesconto: desconto,
        valorSt: Number(item.valorSt) || 0,
        total: Math.round(qtd * preco * (1 - desconto / 100) * 100) / 100,
      }
    }
  )
  const pedido: Registro = {
    id: novoId(),
    numero: String(proximoNumero(banco, 'pedidosVenda', pedidos)),
    data: hojeIso(),
    clienteId: orcamento.clienteId ?? clientePorDocumento(banco, documentoDoOrcamento(orcamento))?.id ?? null,
    clienteNome: orcamento.clienteNome,
    // CPF/CNPJ (só dígitos): liga o pedido ao crédito do cliente e à devolução.
    clienteDocumento: documentoDoOrcamento(orcamento) || null,
    orcamentoId: orcamento.id,
    orcamentoNumero: orcamento.numero,
    vendedorId: orcamento.vendedorId || orcamento.criadoPor || null,
    orcamento: { numero: orcamento.numero },
    condicaoPagamento: orcamento.condicaoPagamento,
    condicaoPagamentoId: orcamento.condicaoPagamentoId ?? null,
    condicaoPagamentoNome: orcamento.condicaoPagamentoNome ?? null,
    formasPagamento: Array.isArray(orcamento.formasPagamento) ? orcamento.formasPagamento : [],
    parcelasEscolhidas: orcamento.parcelasEscolhidas ?? null,
    ajusteCondicaoPercentual: Number(orcamento.ajusteCondicaoPercentual) || 0,
    prazosBoleto: orcamento.prazosBoleto ?? [],
    parcelasCredito: orcamento.parcelasCredito ?? null,
    parcelasPagamento: null,
    total: Number(orcamento.total) || 0,
    totalSt: itens.reduce((soma, item) => soma + item.valorSt, 0),
    // Entrega: endereço com o ponto marcado no mapa, para o motorista usar de referência.
    prazoEntrega: orcamento.prazoEntrega ?? null,
    // Entrega agendada (só no tipo "Entregar"): data e período (manhã/tarde).
    dataEntrega: exigeAgendamento(orcamento.prazoEntrega) ? orcamento.dataEntrega ?? null : null,
    periodoEntrega: exigeAgendamento(orcamento.prazoEntrega) ? orcamento.periodoEntrega ?? null : null,
    // "A retirar": até quando o cliente pode retirar (dias de Parâmetros de vendas, no dia da venda).
    retirarAte: prazoRetirada(orcamento.prazoEntrega, hojeIso(), normalizarParametrosVendas(banco.parametrosVendas).diasRetirada),
    endereco: orcamento.endereco ?? null,
    calculoFrete: orcamento.calculoFrete ?? null,
    valorFrete: Number(orcamento.valorFrete) || 0,
    observacoes: orcamento.observacoes ?? '',
    // Vai para as informações complementares da nota do pedido.
    informacaoComplementarNf: String(orcamento.complementares ?? '').trim(),
    quantidadeItens: itens.length,
    itens,
    createdAt: new Date().toISOString(),
  }
  pedidos.push(pedido)
  return { id: pedido.id, numero: pedido.numero }
}

// ─── Autenticação ────────────────────────────────────────────────────────────

function tokenDaRequisicao(req: NextRequest): string | null {
  const cabecalho = req.headers.get('authorization') ?? ''
  return cabecalho.startsWith('Bearer ') ? cabecalho.slice(7).trim() : null
}

/** A pessoa logada (o funcionário é o usuário). Desligamento ou bloqueio encerram a sessão. */
/** Sessão vale 12 horas a partir do login (um turno de trabalho); depois, entrar de novo. */
const DURACAO_SESSAO_MS = 12 * 60 * 60 * 1000

function sessaoValida(s: string | Sessao | undefined): s is Sessao {
  return typeof s === 'object' && !!s && Date.now() - new Date(s.criadaEm).getTime() < DURACAO_SESSAO_MS
}

function usuarioDaSessao(banco: Banco, req: NextRequest): Registro | null {
  const token = tokenDaRequisicao(req)
  if (!token) return null
  const sessao = banco.sessoes?.[token]
  if (!sessaoValida(sessao)) return null
  const pessoa = colecao(banco, 'funcionarios').find((f) => f.id === sessao.pessoaId)
  return pessoa && !motivoBloqueio(pessoa, hojeIso()) ? pessoa : null
}

/** Login pelo CPF (ou pelo login antigo, enquanto a pessoa não tem CPF cadastrado). */
async function login(corpo: Record<string, unknown>) {
  const identificador = String(corpo.cpf ?? corpo.email ?? corpo.login ?? corpo.usuario ?? '').trim()
  const senha = String(corpo.senha ?? corpo.password ?? '')
  return alterarBanco((banco) => {
    const pessoa = encontrarParaLogin(banco, identificador)
    if (!pessoa || !senhaConfere(pessoa, senha)) return erro('CPF ou senha incorretos', 401)
    const bloqueio = motivoBloqueio(pessoa, hojeIso())
    if (bloqueio) return erro(bloqueio, 401)
    // Senha no formato antigo (SHA-256 sem sal) é trocada pelo novo agora que sabemos a senha.
    const acesso = pessoa.acesso as { senhaHash?: string } | undefined
    if (acesso && hashAntigo(acesso.senhaHash)) acesso.senhaHash = hashSenha(senha)
    // Limpa sessões vencidas e abre a nova.
    const ativas = Object.fromEntries(Object.entries(banco.sessoes ?? {}).filter(([, s]) => sessaoValida(s)))
    const token = novoId()
    banco.sessoes = { ...ativas, [token]: { pessoaId: pessoa.id, criadaEm: new Date().toISOString() } }
    return json({ token })
  })
}

// ─── Pendências (calculadas a partir das contas) ─────────────────────────────

function calcularPendencias(banco: Banco) {
  const hoje = hojeIso()
  const itens: Array<{
    id: string
    tipo: string
    urgencia: 'vencido' | 'hoje' | 'semana' | 'fila'
    titulo: string
    descricao: string
    href: string
  }> = []
  const daqui7 = new Date(Date.now() + 7 * 86400000)
  const em7Dias = `${daqui7.getFullYear()}-${String(daqui7.getMonth() + 1).padStart(2, '0')}-${String(daqui7.getDate()).padStart(2, '0')}`
  const blocos: Array<[string, string, string]> = [
    ['contasAPagar', 'conta_pagar', '/contas-a-pagar'],
    ['contasAReceber', 'conta_receber', '/contas-a-receber'],
  ]
  for (const [nome, prefixo, href] of blocos) {
    for (const conta of colecao(banco, nome)) {
      if (conta.status !== 'aberto' || typeof conta.vencimento !== 'string') continue
      const venc = conta.vencimento.slice(0, 10)
      if (venc > em7Dias) continue
      const pessoa = (conta.pessoa as { nome?: string } | null)?.nome ?? ''
      const valor = Number(conta.valorLiquido ?? conta.valorTotal ?? 0).toLocaleString('pt-BR', {
        style: 'currency',
        currency: 'BRL',
      })
      itens.push({
        id: `${prefixo}-${conta.id}`,
        tipo: venc < hoje ? `${prefixo}_vencida` : `${prefixo}_a_vencer`,
        urgencia: venc < hoje ? 'vencido' : venc === hoje ? 'hoje' : 'semana',
        titulo: `${conta.codigo ?? ''} · ${pessoa}`.trim(),
        descricao: `${valor} — vencimento ${venc.split('-').reverse().join('/')}`,
        href,
      })
    }
  }
  for (const cliente of colecao(banco, 'clientes')) {
    if (cliente.statusAprovacao !== 'pendente_aprovacao') continue
    itens.push({
      id: `cliente-${cliente.id}`,
      tipo: 'cliente_aprovacao',
      urgencia: 'fila',
      titulo: String(cliente.nome),
      descricao: 'Cliente aguardando aprovação',
      href: '/clientes/aprovacao',
    })
  }
  // Com "Bloquear entrega e informar supervisor", o pedido vencido fica aqui até ser liberado.
  // (Com "Devolver e gerar crédito" ele já foi devolvido antes de chegar aqui.)
  for (const pedido of pedidosComRetiradaVencida(banco)) {
    const ate = String(pedido.retirarAte).split('-').reverse().join('/')
    itens.push({
      id: `retirada-${pedido.id}`,
      tipo: 'retirada_vencida',
      urgencia: 'vencido',
      titulo: `Pedido nº ${pedido.numero ?? ''} · ${String(pedido.clienteNome ?? '').trim() || 'Cliente'}`,
      descricao: `Cliente não retirou a mercadoria até ${ate}. Entrega bloqueada: supervisor precisa liberar no pedido.`,
      href: `/pedidos-venda/${pedido.id}`,
    })
  }
  const ordem = { vencido: 0, hoje: 1, semana: 2, fila: 3 }
  return itens.sort((a, b) => ordem[a.urgencia] - ordem[b.urgencia])
}

// ─── Cadastro compartilhado de pessoas (CPF/CNPJ) ───────────────────────────

/**
 * Entidades que compartilham a mesma pessoa. Ao digitar um CPF/CNPJ que já
 * existe em outra entidade, a tela importa os dados em vez de duplicar.
 */
const ENTIDADES_PESSOA = [
  { rota: 'clientes', colecao: 'clientes', papel: 'cliente', flag: 'temPapelCliente' },
  { rota: 'fornecedores', colecao: 'fornecedores', papel: 'fornecedor', flag: 'temPapelFornecedor' },
  { rota: 'transportadoras', colecao: 'transportadoras', papel: 'transportadora', flag: 'temPapelTransportadora' },
  { rota: 'funcionarios', colecao: 'funcionarios', papel: 'funcionário', flag: 'temPapelFuncionario' },
] as const

function somenteDocumento(valor: unknown): string {
  return String(valor ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '')
}

function documentoDoRegistro(r: Registro): string {
  return somenteDocumento(r.cpf) || somenteDocumento(r.cnpj)
}

/** GET /<entidade>/por-documento/:doc — mesma resposta que o backend original. */
function consultarPorDocumento(banco: Banco, rotaAtual: string, documento: string) {
  const doc = somenteDocumento(documento)
  const resposta: Record<string, unknown> = { encontrado: false, pessoa: null, papeis: [] }
  if (!doc) return resposta
  const papeis: string[] = []
  let pessoa: Registro | undefined
  let pessoaDaPropriaEntidade: Registro | undefined
  for (const entidade of ENTIDADES_PESSOA) {
    const achado = colecao(banco, entidade.colecao).find((r) => documentoDoRegistro(r) === doc)
    resposta[entidade.flag] = Boolean(achado)
    if (!achado) continue
    papeis.push(entidade.papel)
    pessoa ??= achado
    if (entidade.rota === rotaAtual) pessoaDaPropriaEntidade = achado
  }
  if (!pessoa) return resposta
  return {
    ...resposta,
    encontrado: true,
    papeis,
    // Já cadastrado nesta entidade → devolve o próprio registro (aviso de duplicidade).
    // As contas bancárias vêm do cadastro único da pessoa.
    pessoa: limpar(comContas(banco, pessoaDaPropriaEntidade ?? pessoa)),
  }
}

/** Impede dois funcionários com o mesmo CPF. */
function cpfDeFuncionarioDuplicado(banco: Banco, cpf: unknown, ignorarId?: string): boolean {
  const doc = somenteDocumento(cpf)
  return Boolean(
    doc && colecao(banco, 'funcionarios').some((f) => f.id !== ignorarId && documentoDoRegistro(f) === doc)
  )
}

// ─── Prazo de retirada (pedido "A retirar") ──────────────────────────────────

const RECURSOS_QUE_DEVOLVEM_POR_PRAZO = new Set([
  'pedidos-venda',
  'pendencias',
  'logistica',
  'receber-pagamento',
  'devolucoes-venda',
  'contas-a-pagar',
  'contas-a-receber',
  'orcamentos',
  'credito-cliente',
])

/** Pedidos "A retirar" vencidos ainda na loja (não saíram, não devolvidos, não liberados). */
function pedidosComRetiradaVencida(banco: Banco): Registro[] {
  const hoje = hojeIso()
  return colecao(banco, 'pedidosVenda').filter((p) => retiradaVencida(p, hoje))
}

/** Com a ação "Devolver automaticamente e gerar crédito", devolve os vencidos (grava só se houver). */
async function devolverRetiradasVencidas() {
  const banco = await lerBanco()
  if (normalizarParametrosVendas(banco.parametrosVendas).acaoRetiradaVencida !== 'devolver_credito') return
  if (!pedidosComRetiradaVencida(banco).length) return
  await alterarBanco((b) => {
    if (normalizarParametrosVendas(b.parametrosVendas).acaoRetiradaVencida !== 'devolver_credito') return
    for (const pedido of pedidosComRetiradaVencida(b)) devolverPorPrazoDeRetirada(b, pedido, hojeIso())
  })
}

/** Saída/retirada bloqueada pelo prazo vencido (texto), ou ''. */
function bloqueioDeRetirada(banco: Banco, pedido: Registro): string {
  if (!retiradaVencida(pedido, hojeIso())) return ''
  const ate = String(pedido.retirarAte).split('-').reverse().join('/')
  return normalizarParametrosVendas(banco.parametrosVendas).acaoRetiradaVencida === 'devolver_credito'
    ? `O prazo de retirada do pedido nº ${pedido.numero} venceu em ${ate}: o pedido será devolvido e o valor vira crédito do cliente.`
    : `O prazo de retirada do pedido nº ${pedido.numero} venceu em ${ate}. A mercadoria está bloqueada: um supervisor precisa liberar no pedido (botão “Liberar retirada”).`
}

// ─── Rotas especiais ─────────────────────────────────────────────────────────

async function rotaEspecial(
  req: NextRequest,
  caminho: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro
): Promise<NextResponse | null> {
  const metodo = req.method
  const params = req.nextUrl.searchParams

  if (caminho === 'auth/me' && metodo === 'GET') {
    const banco = await lerBanco()
    return json(montarPerfilPessoa(banco, usuario))
  }
  if (caminho === 'auth/me/tema') {
    await alterarBanco((banco) => {
      const f = colecao(banco, 'funcionarios').find((x) => x.id === usuario.id)
      if (f) f.tema = corpo.tema
    })
    return json({ ok: true, tema: corpo.tema })
  }
  if (caminho === 'auth/verificar-senha') {
    if (!senhaConfere(usuario, String(corpo.senha ?? ''))) {
      return erro('Senha incorreta', 401)
    }
    // Token de uso único para a próxima ação irreversível (cabeçalho X-Confirmacao-Senha).
    const confirmacao = emitirConfirmacao(String(usuario.id))
    return json({ ok: true, token: confirmacao.token, tokenConfirmacao: confirmacao.token, expiraEm: confirmacao.expiraEm, tokenReauth: novoId() })
  }

  // Usuários agora são os funcionários com acesso. Leitura mantida para telas que listam vendedores.
  if (segmentos[0] === 'users') {
    if (metodo === 'GET') {
      const banco = await lerBanco()
      const lista = listarComoUsuarios(banco)
      if (segmentos[1]) {
        const u = lista.find((x) => x.id === segmentos[1])
        return u ? json({ usuario: u }) : erro('Usuário não encontrado', 404)
      }
      return json({ usuarios: lista, total: lista.length })
    }
    return erro('Usuários agora são cadastrados em Cadastros › Funcionários (seção Acesso ao sistema).', 410)
  }
  if (caminho === 'auth/logout') {
    const token = tokenDaRequisicao(req)
    await alterarBanco((banco) => {
      if (token && banco.sessoes) delete banco.sessoes[token]
    })
    return json({ ok: true })
  }

  if (caminho === 'pendencias' || caminho === 'pendencias/resumo') {
    const banco = await lerBanco()
    const todas = calcularPendencias(banco)
    if (caminho === 'pendencias/resumo') {
      const porTipo: Record<string, number> = {}
      for (const p of todas) porTipo[p.tipo] = (porTipo[p.tipo] ?? 0) + 1
      return json({ total: todas.length, porTipo })
    }
    const pagina = Math.max(1, Number(params.get('pagina') ?? 1))
    const limite = Math.max(1, Number(params.get('limite') ?? 50))
    return json({
      itens: todas.slice((pagina - 1) * limite, pagina * limite),
      total: todas.length,
      pagina,
      limite,
    })
  }

  if (caminho === 'paginas/vinculaveis') {
    return json({ paginas: paginasPermitidas.map((p) => ({ ...p, pageKey: p.chave })) })
  }
  if (caminho === 'roles/catalogo-telas') {
    return json({ telas: paginasPermitidas, paginas: paginasPermitidas })
  }

  if (caminho === 'clientes/pendentes' || caminho === 'clientes/aguardando-assinatura') {
    const banco = await lerBanco()
    const status = caminho === 'clientes/pendentes' ? 'pendente_aprovacao' : 'aguardando_assinatura'
    return json({
      clientes: limpar(colecao(banco, 'clientes').filter((c) => c.statusAprovacao === status)),
    })
  }

  if (caminho === 'produtos/proximo-sku') {
    const banco = await lerBanco()
    const maior = colecao(banco, 'produtos').reduce(
      (max, p) => Math.max(max, Number(String(p.sku ?? '').replace(/\D/g, '')) || 0),
      0
    )
    return json({ sku: String(maior + 1).padStart(6, '0') })
  }

  // Foto do produto: guardada no próprio produto como data URL (já vem comprimida pela tela).
  if (segmentos[0] === 'produtos' && segmentos[1] && segmentos[2] === 'foto') {
    const id = segmentos[1]
    const ehImagem = (v: unknown, max: number) => typeof v === 'string' && v.startsWith('data:image/') && v.length <= max
    let falha: string | null = null
    await alterarBanco((banco) => {
      const produtos = colecao(banco, 'produtos')
      const produto = produtos.find((p) => p.id === id)
      if (!produto) return void (falha = 'Produto não encontrado.')
      if (metodo === 'DELETE') {
        produto.urlFotoPrincipal = null
        produto.urlFotoMiniatura = null
      } else if (metodo === 'POST' && segmentos[3] === 'copiar-de' && segmentos[4]) {
        const origem = produtos.find((p) => p.id === segmentos[4])
        if (!origem?.urlFotoPrincipal) return void (falha = 'O produto de origem não tem foto.')
        produto.urlFotoPrincipal = origem.urlFotoPrincipal
        produto.urlFotoMiniatura = origem.urlFotoMiniatura ?? null
      } else if (metodo === 'POST' && !segmentos[3]) {
        if (!ehImagem(corpo.principal, 3_000_000) || !ehImagem(corpo.miniatura, 500_000)) {
          return void (falha = 'Foto inválida ou grande demais.')
        }
        produto.urlFotoPrincipal = corpo.principal
        produto.urlFotoMiniatura = corpo.miniatura
      } else {
        return void (falha = 'Rota de foto desconhecida.')
      }
      produto.updatedAt = new Date().toISOString()
    })
    return falha ? erro(falha, falha === 'Produto não encontrado.' ? 404 : 400) : json({ ok: true })
  }

  if (caminho === 'orcamentos/proximo-numero') {
    const banco = await lerBanco()
    return json({
      numero: String(proximoNumero(banco, 'orcamentos', colecao(banco, 'orcamentos'), false)),
      validadeOrcamentoDias: normalizarParametrizacao(banco.parametrizacaoCustos).validadeOrcamentoDias,
    })
  }
  if (caminho === 'orcamentos/opcoes-pagamento') {
    return json({
      boletos: [{ id: 'boleto-padrao', nome: 'Boleto bancário (teste)' }],
      parcelasCredito: [1, 2, 3, 4, 5, 6, 10, 12],
    })
  }

  if (
    metodo === 'GET' &&
    segmentos.length === 3 &&
    segmentos[1] === 'por-documento' &&
    ENTIDADES_PESSOA.some((e) => e.rota === segmentos[0])
  ) {
    const banco = await lerBanco()
    return json(consultarPorDocumento(banco, segmentos[0], segmentos[2]))
  }

  // Cadastro de pessoas: CPF/CNPJ com dígito verificador válido (a tela confere, o servidor garante).
  if (
    (metodo === 'POST' || metodo === 'PUT' || metodo === 'PATCH') &&
    segmentos.length <= 2 &&
    ENTIDADES_PESSOA.some((e) => e.rota === segmentos[0])
  ) {
    const cpf = typeof corpo.cpf === 'string' ? corpo.cpf.trim() : ''
    const cnpj = typeof corpo.cnpj === 'string' ? corpo.cnpj.trim() : ''
    // Só confere documento novo ou alterado: cadastros antigos continuam editáveis.
    const existente = segmentos[1]
      ? colecao(await lerBanco(), ENTIDADES_PESSOA.find((e) => e.rota === segmentos[0])!.colecao).find((r) => r.id === segmentos[1])
      : undefined
    const mudou = (novo: string, antigo: unknown) => somenteDocumento(novo) !== somenteDocumento(antigo)
    if (cpf && mudou(cpf, existente?.cpf) && !validarCpf(cpf)) return erro('CPF inválido: confira os dígitos.', 400)
    if (cnpj && mudou(cnpj, existente?.cnpj) && !validarCnpj(cnpj)) return erro('CNPJ inválido: confira os dígitos.', 400)
  }

  // Devolução de vendas: solicitação (vendedor), conferência e baixa (logística). Ver lib/servidor/devolucoes.ts.
  if (segmentos[0] === 'devolucoes-venda') {
    try {
      const resposta =
        metodo === 'GET'
          ? tratarDevolucoes(await lerBanco(), metodo, segmentos, corpo, usuario)
          : await alterarBanco((banco) => tratarDevolucoes(banco, metodo, segmentos, corpo, usuario))
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroDevolucao) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Pedido de compra: a aprovação confere o limite de compras do mês e a alçada.
  if (segmentos[0] === 'pedidos-compra' && segmentos[1] && !['pendencias-fornecedor', 'creditos-fornecedor'].includes(segmentos[1])) {
    const aprovar = metodo === 'POST' && segmentos[2] === 'aprovar'
    const mudaStatus = (metodo === 'PUT' || metodo === 'PATCH') && !segmentos[2] && typeof corpo.status === 'string'
    if (aprovar || mudaStatus) {
      const resultado = await alterarBanco((banco) => {
        const pedido = colecao(banco, 'pedidosCompra').find((p) => p.id === segmentos[1])
        if (!pedido) return { erro: 'Pedido de compra não encontrado.', status: 404 }
        const comprometia = ['aprovado', 'enviado', 'parcial', 'recebido'].includes(String(pedido.status))
        const passaAComprometer = aprovar || ['aprovado', 'enviado', 'parcial', 'recebido'].includes(String(corpo.status))
        if (comprometia || !passaAComprometer) return { seguir: true }
        if (aprovar && ['cancelado', 'recebido'].includes(String(pedido.status))) return { erro: `Pedido nº ${pedido.numero} está ${pedido.status}.`, status: 409 }
        // Confere com o valor que vai ficar (no PUT, o corpo pode trazer itens/totais novos).
        const conferencia = conferirAprovacaoPedido(banco, aprovar ? pedido : { ...pedido, ...corpo }, montarPerfilPessoa(banco, usuario).ehAdmin)
        if (conferencia.erro) return { erro: conferencia.erro, status: conferencia.status ?? 409 }
        if (!aprovar) {
          corpo.aprovadoEm = new Date().toISOString()
          return { seguir: true }
        }
        pedido.status = 'aprovado'
        pedido.aprovadoEm = new Date().toISOString()
        pedido.aprovadoPor = String(usuario.nome ?? '')
        pedido.updatedAt = pedido.aprovadoEm
        return { pedido: limpar(pedido), avisoLimite: conferencia.aviso ?? null }
      })
      if ('erro' in resultado) return erro(String(resultado.erro), Number(resultado.status))
      if ('pedido' in resultado) return json({ ...resultado.pedido, pedido: resultado.pedido, avisoLimite: resultado.avisoLimite, ok: true })
    }
  }

  // Produto só aceita NCM cadastrado e ativo (quando o NCM é novo ou mudou).
  if (segmentos[0] === 'produtos' && (metodo === 'POST' || metodo === 'PUT' || metodo === 'PATCH') && 'ncm' in corpo) {
    const banco = await lerBanco()
    const existente = segmentos[1] ? colecao(banco, 'produtos').find((p) => p.id === segmentos[1]) : undefined
    const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
    if (!existente || digitos(corpo.ncm) !== digitos(existente.ncm)) {
      const problema = conferirNcmDoProduto(banco, corpo.ncm)
      if (problema) return erro(problema, 400)
    }
  }

  // Cargos fixos (Administrador e Vendedor): não se excluem nem se renomeiam.
  if (segmentos[0] === 'cargos' && metodo !== 'GET') {
    const banco = await lerBanco()
    const existente = segmentos[1] ? colecao(banco, 'cargos').find((c) => c.id === segmentos[1]) : undefined
    const problema = protegerCargoFixo(metodo, corpo, existente)
    if (problema) return erro(problema, 400)
    return null
  }

  // Funcionário: um CPF só pode ter um cadastro de funcionário.
  if (segmentos[0] === 'funcionarios' && (metodo === 'POST' || metodo === 'PUT' || metodo === 'PATCH')) {
    const ignorarId = segmentos.length >= 2 ? segmentos[1] : undefined
    const banco = await lerBanco()
    if (corpo.cpf !== undefined && cpfDeFuncionarioDuplicado(banco, corpo.cpf, ignorarId)) {
      return erro('CPF já cadastrado como funcionário.', 409)
    }
    // Acesso ao sistema: mescla com o salvo (a senha nunca volta da tela) e valida CPF/senha.
    const existente = ignorarId ? colecao(banco, 'funcionarios').find((f) => f.id === ignorarId) : undefined
    const problema = prepararAcessoDoCorpo(corpo, existente)
    if (problema) return erro(problema, 400)
    if (existente && segmentos[2] === undefined && usuario.id === existente.id && corpo.acesso) {
      const novo = corpo.acesso as { habilitado?: boolean }
      if (!novo.habilitado) return erro('Você não pode tirar o seu próprio acesso.', 400)
    }
    return null
  }

  // Peso do pedido: soma peso do produto × quantidade (para escolher o veículo).
  if (caminho === 'frete/peso' && metodo === 'POST') {
    const banco = await lerBanco()
    const produtos = colecao(banco, 'produtos')
    const itens = Array.isArray(corpo.itens) ? (corpo.itens as { produtoId?: string | null; quantidade?: number; descricao?: string }[]) : []
    let pesoTotalKg = 0
    const itensSemPeso: string[] = []
    for (const item of itens) {
      const quantidade = Number(item.quantidade) || 0
      if (!item.produtoId || quantidade <= 0) continue
      const produto = produtos.find((p) => p.id === item.produtoId)
      const peso = Number(produto?.pesoKg)
      if (Number.isFinite(peso) && peso > 0) pesoTotalKg += peso * quantidade
      else itensSemPeso.push(String(item.descricao || produto?.descricao || produto?.nome || item.produtoId))
    }
    return json({ pesoTotalKg: Math.round(pesoTotalKg * 1000) / 1000, itensSemPeso })
  }

  // Mapa do frete: busca de endereço e rota (distância/tempo) a partir do ponto de saída.
  if ((caminho === 'frete/buscar-endereco' || caminho === 'frete/rota' || caminho === 'frete/localizar-endereco') && metodo === 'POST') {
    try {
      if (caminho === 'frete/buscar-endereco') {
        return json({ resultados: await buscarEndereco(String(corpo.texto ?? '')) })
      }
      if (caminho === 'frete/localizar-endereco') {
        return json({ resultado: await localizarEndereco((corpo.endereco ?? {}) as PartesEndereco) })
      }
      const banco = await lerBanco()
      const config = { ...CONFIG_FRETE_PADRAO, ...((banco.configFrete as Partial<ConfigFrete>) ?? {}) }
      if (!config.origem) return erro('Defina o ponto de saída dos veículos em Configurações › Logística › Frete.', 400)
      return json(await calcularRota(config.origem, corpo.destino as PontoMapa, config.velocidadeMediaKmH))
    } catch (falha) {
      if (falha instanceof ErroMapa) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Configurações › Logística › Frete: parâmetros de custo do frete (um único registro).
  if (caminho === 'configuracoes/frete') {
    if (metodo === 'GET') {
      const banco = await lerBanco()
      return json({ config: { ...CONFIG_FRETE_PADRAO, ...((banco.configFrete as Partial<ConfigFrete>) ?? {}) } })
    }
    if (metodo === 'PUT' || metodo === 'PATCH') {
      const nova = { ...CONFIG_FRETE_PADRAO, ...(corpo as Partial<ConfigFrete>) }
      const erros = validarConfigFrete(nova)
      if (Object.keys(erros).length) return erro(Object.values(erros)[0], 400)
      await alterarBanco((banco) => {
        banco.configFrete = nova
      })
      return json({ config: nova, ok: true })
    }
  }

  // Crédito do cliente (contas a pagar do tipo crédito): o orçamento mostra o botão "Usar crédito".
  if (caminho === 'credito-cliente' && metodo === 'GET') {
    const documento = String(params.get('documento') ?? '').replace(/\D/g, '')
    return json({ documento, saldo: saldoDeCredito(await lerBanco(), documento) })
  }

  // Configurações › Vendas › Parâmetros de vendas (um único registro). Ler: qualquer pessoa logada
  // (o orçamento usa o limite de dias da entrega); gravar: Configurações: editar.
  if (caminho === 'configuracoes/parametros-vendas') {
    // A validade do orçamento fica gravada em parametrizacaoCustos (é de lá que o orçamento lê).
    const parametrosDoBanco = (banco: Banco) =>
      normalizarParametrosVendas({
        ...(banco.parametrosVendas as Record<string, unknown> | undefined),
        validadeOrcamentoDias: normalizarParametrizacao(banco.parametrizacaoCustos).validadeOrcamentoDias,
      })
    if (metodo === 'GET') {
      return json({ parametros: parametrosDoBanco(await lerBanco()) })
    }
    if (metodo === 'PUT' || metodo === 'PATCH') {
      const salvo = parametrosDoBanco(await lerBanco())
      const proposta = { ...salvo, ...corpo }
      const problema = validarParametrosVendas(proposta)
      if (problema) return erro(problema, 400)
      const novo = normalizarParametrosVendas(proposta)
      await alterarBanco((banco) => {
        const { validadeOrcamentoDias, ...doBancoVendas } = novo
        banco.parametrosVendas = doBancoVendas
        banco.parametrizacaoCustos = { ...normalizarParametrizacao(banco.parametrizacaoCustos), validadeOrcamentoDias }
      })
      return json({ parametros: novo, ok: true })
    }
  }

  // Configurações › Vendas: parametrização de custos e tributos da venda (um único registro).
  if (caminho === 'configuracoes/parametrizacao-custos') {
    if (metodo === 'GET') {
      return json({ parametrizacao: normalizarParametrizacao((await lerBanco()).parametrizacaoCustos) })
    }
    if (metodo === 'PUT' || metodo === 'PATCH') {
      const atual = normalizarParametrizacao((await lerBanco()).parametrizacaoCustos)
      const salvo = metodo === 'PATCH' ? atual : {}
      // A validade do orçamento se altera em Parâmetros de vendas; aqui ela é mantida.
      const nova = normalizarParametrizacao({ ...salvo, ...corpo, validadeOrcamentoDias: atual.validadeOrcamentoDias })
      const erros = validarParametrizacao(nova)
      if (Object.keys(erros).length) return json({ mensagem: Object.values(erros)[0], erros }, 400)
      await alterarBanco((banco) => {
        banco.parametrizacaoCustos = nova
      })
      return json({ parametrizacao: nova, ok: true })
    }
  }

  // Agenda do mês: a tela espera um objeto (não lista). Sem lançamentos previstos no banco local.
  if (caminho === 'recorrencias-financeiras/agenda' && metodo === 'GET') {
    const banco = await lerBanco()
    const ativas = colecao(banco, 'recorrenciasFinanceiras').filter((r) => r.ativo !== false)
    return json({
      agenda: {
        competencia: params.get('competencia') ?? hojeIso().slice(0, 7),
        itens: [],
        totalEsperado: 0,
        quantidadeRegras: ativas.length,
        quantidadeChegou: 0,
      },
    })
  }

  if (segmentos[0] === 'estoque' && segmentos[2] === 'saldos') {
    const banco = await lerBanco()
    const p = colecao(banco, 'produtos').find((x) => x.id === segmentos[1])
    if (!p) return erro('Produto não encontrado.', 404)
    return json({
      ...saldosDoProduto(banco, p.id),
      saldos: [],
      produto: { id: p.id, sku: p.sku ?? null, nomeVenda: p.nomeVenda ?? '', unidade: p.unidade ?? 'UN' },
      bloqueioAtivo: null,
    })
  }

  // Extrato do produto (entradas, saídas e saldo).
  if (caminho === 'estoque/kardex' && metodo === 'GET') {
    const banco = await lerBanco()
    const resposta = kardex(banco, params)
    return resposta ? json(resposta) : erro('Produto não encontrado.', 404)
  }

  // ─── Receber pagamento (caixa) ─────────────────────────────────────────────
  // Pagar gera o pedido de venda; entrega "no ato" emite a nota na hora (impressa no caixa).
  if (segmentos[0] === 'receber-pagamento') {
    if (metodo === 'GET' && caminho === 'receber-pagamento/opcoes-totem') {
      return json({
        chavePix: normalizarParametrizacao((await lerBanco()).parametrizacaoCustos).chavePix,
        parcelasCredito: [1, 2, 3, 4, 5, 6, 10, 12].map((numeroParcelas) => ({ numeroParcelas })),
      })
    }
    if (metodo === 'GET' && caminho === 'receber-pagamento/a-receber') {
      const banco = await lerBanco()
      const pedidos = colecao(banco, 'pedidosVenda')
      // Em aberto: orçamentos ainda não fechados e pedidos que o vendedor fechou e o cliente não pagou.
      const orcamentos = colecao(banco, 'orcamentos')
        .filter((o) => (o.status ?? 'em_aberto') === 'em_aberto' || pedidoAguardandoPagamento(pedidos, o))
        .sort((a, b) => Number(b.numero) - Number(a.numero))
        .map((o) => ({
          id: o.id,
          numero: String(o.numero),
          data: o.data,
          clienteNome: o.clienteNome,
          vendedorId: o.vendedorId ?? '',
          condicaoPagamento: o.condicaoPagamento ?? '',
          condicaoPagamentoNome: o.condicaoPagamentoNome ?? null,
          total: Number(o.total) || 0,
          prazoEntrega: o.prazoEntrega ?? 'no_ato',
          chamadoAtendente: false,
          vendaChamadoId: null,
        }))
      return json({ orcamentos })
    }
    if (metodo === 'GET' && caminho === 'receber-pagamento') {
      const banco = await lerBanco()
      const vendas = colecao(banco, 'pedidosVenda')
        .filter((p) => p.pagamento)
        .sort((a, b) => Number(b.numero) - Number(a.numero))
        .map((p) => ({
          id: p.id,
          numero: Number(p.numero),
          clienteNome: p.clienteNome,
          status: p.status ?? 'pago',
          formaPagamento: (p.pagamento as { forma?: string }).forma ?? null,
          separacoes: [],
          notaFiscal: p.notaFiscal ?? null,
        }))
      return json({ vendas })
    }
    if (segmentos[1] === 'orcamentos' && segmentos[2] && segmentos.length === 3) {
      const id = segmentos[2]
      if (metodo === 'GET') {
        const banco = await lerBanco()
        const o = colecao(banco, 'orcamentos').find((x) => x.id === id)
        if (!o) return erro('Orçamento não encontrado.', 404)
        return json({
          orcamento: {
            ...limpar(o),
            numero: String(o.numero),
            total: Number(o.total) || 0,
            descontoTotal: Number(o.descontoTotal) || 0,
            valorFrete: Number(o.valorFrete) || 0,
            outrasDespesas: Number(o.outrasDespesas) || 0,
            jaRecebido: o.status !== 'em_aberto' && !pedidoAguardandoPagamento(colecao(banco, 'pedidosVenda'), o),
            totaisPagamento: totaisDoPagamento(o),
            // Crédito do cliente (devoluções) que pode entrar como forma de pagamento.
            creditoDisponivel: saldoDeCredito(banco, documentoDoOrcamento(o)),
            creditoUsado: Number(o.creditoUsado) || 0,
          },
        })
      }
      if (metodo === 'POST') {
        const resultado = await alterarBanco((banco) => {
          const o = colecao(banco, 'orcamentos').find((x) => x.id === id)
          if (!o) return { erro: 'Orçamento não encontrado.', status: 404 }
          // Pagamento dividido (2 a 3 formas): cada parte é conferida em conferirPartes, sobre o
          // total geral do orçamento (sem o acréscimo de parcelas do crédito).
          const corpoPartes = Array.isArray(corpo.pagamentos) ? (corpo.pagamentos as Record<string, unknown>[]) : []
          // Crédito do cliente sempre vai pelas partes (pode cobrir o total sozinho).
          const dividido = corpoPartes.length > 1 || corpoPartes.some((p) => p.forma === FORMA_CREDITO_CLIENTE)
          const forma = dividido ? 'dividido' : String(corpoPartes[0]?.forma ?? corpo.formaPagamento ?? o.condicaoPagamento ?? '')
          // Condição cadastrada: só as formas aceitas e, no crédito, até o máximo de parcelas.
          const formasAceitas = Array.isArray(o.formasPagamento) ? (o.formasPagamento as string[]) : []
          const recusa = dividido ? '' : recusaFormaNaoAceita(formasAceitas, forma)
          if (recusa) return { erro: recusa, status: 400 }
          const parcelasMax = Number(o.parcelasCredito) || 0
          const parcelasPedidas =
            forma === 'cartao_credito' ? Number(corpo.numeroParcelas ?? corpo.parcelas) || Number(o.parcelasEscolhidas) || 1 : null
          if (parcelasPedidas && formasAceitas.length && parcelasMax && parcelasPedidas > parcelasMax) {
            return { erro: `A condição deste orçamento aceita o crédito em até ${parcelasMax}x.`, status: 400 }
          }
          // Total desta forma de pagamento: no crédito, com o acréscimo da quantidade de parcelas.
          // Dividido: o total geral da condição (o mesmo do dinheiro/Pix), sem acréscimo de parcelas.
          const pct = formasAceitas.length
            ? percentualDoPagamento(o as Parameters<typeof percentualDoPagamento>[0], dividido ? null : forma, dividido ? null : parcelasPedidas)
            : null
          const totalPagamento = pct === null ? Number(o.total) || 0 : totalOrcamento({ ...o, ajusteCondicaoPercentual: pct })
          const fechadoAntes = pedidoAguardandoPagamento(colecao(banco, 'pedidosVenda'), o)
          if (fechadoAntes && Math.abs(totalPagamento - (Number(fechadoAntes.total) || 0)) > 0.005) {
            return {
              erro: `O pedido nº ${fechadoAntes.numero} foi fechado com o total de R$ ${(Number(fechadoAntes.total) || 0).toFixed(2).replace('.', ',')}. Nesta forma/parcelas o total seria R$ ${totalPagamento.toFixed(2).replace('.', ',')}: receba na forma combinada ou fale com o vendedor.`,
              status: 409,
            }
          }
          let partesConferidas: ParteConferida[] | null = null
          let turnoDasPartes: Registro | undefined
          if (dividido) {
            const conferido = conferirPartes(banco, corpoPartes, {
              total: totalPagamento,
              formasAceitas,
              parcelasMaximas: parcelasMax,
              usuarioId: String(usuario.id),
              hoje: hojeLocalFinanceiro(),
              documentoCliente: documentoDoOrcamento(o),
            })
            if ('erro' in conferido) return { erro: conferido.erro, status: 409 }
            partesConferidas = conferido.partes
            turnoDasPartes = conferido.turno
          }
          const valorRecebido = partesConferidas
            ? Math.round(partesConferidas.reduce((s, p) => s + p.valorRecebido, 0) * 100) / 100
            : Number(corpo.valorRecebido) || totalPagamento
          if (forma === 'dinheiro' && valorRecebido + 0.0001 < totalPagamento) return { erro: 'Valor recebido menor que o total.', status: 400 }
          // Dinheiro entra no turno do caixa de quem recebe: precisa ter turno aberto.
          const turno = forma === 'dinheiro' ? turnoAbertoDe(banco, String(usuario.id)) : turnoDasPartes
          if (forma === 'dinheiro' && !turno) {
            return { erro: 'Abra o turno do caixa (botão Abrir turno, no alto da tela) antes de receber em dinheiro.', status: 409 }
          }
          // Cartão: recebíveis da adquirente com a retenção da configuração do cartão.
          let recebiveis: RecebiveisCartao | null = null
          const cartao = forma === 'cartao_credito' || forma === 'cartao_debito' ? cartaoDoRecebimento(banco, forma, corpo.cartaoId) : null
          if (cartao) {
            const calculo = calcularRecebiveisCartao(cartao, totalPagamento, parcelasPedidas ?? 1, hojeLocalFinanceiro())
            if ('erro' in calculo) return { erro: calculo.erro, status: 409 }
            recebiveis = calculo
          }
          let boletos: BoletoGerado[] = []
          const financeiroDaVenda = (pedidoAlvo: Registro) => {
            if (partesConferidas) {
              boletos = lancarPartes(banco, pedidoAlvo, partesConferidas, turno)
              return
            }
            if (cartao && recebiveis) gerarRecebiveisCartao(banco, pedidoAlvo, cartao, recebiveis, forma)
            if (forma === 'boleto') boletos = emitirBoletosDaVenda(banco, pedidoAlvo)
            if (turno) lancarDinheiroNoTurno(banco, turno, pedidoAlvo, totalPagamento)
          }
          const resumoFinanceiro = () => ({
            turnoCaixa: turno ? { id: turno.id, numero: turno.numero } : null,
            cartoes: partesConferidas
              ? partesConferidas.filter((p) => p.cartao && p.recebiveis).map((p) => ({ id: p.cartao!.id, nome: rotuloCartao(p.cartao!), ...p.recebiveis! }))
              : cartao && recebiveis
                ? [{ id: cartao.id, nome: rotuloCartao(cartao), ...recebiveis }]
                : [],
            boletos,
          })
          const pagamento = {
            // Dividido: as formas juntas com "+" (ex.: dinheiro+cartao_credito) e o detalhe em `partes`.
            forma: partesConferidas ? partesConferidas.map((p) => p.forma).join('+') : forma,
            partes: partesConferidas ? partesParaRegistro(partesConferidas) : null,
            numeroParcelas: parcelasPedidas,
            valorRecebido,
            troco: partesConferidas
              ? Math.round(partesConferidas.reduce((s, p) => s + p.troco, 0) * 100) / 100
              : forma === 'dinheiro'
                ? Math.max(0, Math.round((valorRecebido - totalPagamento) * 100) / 100)
                : 0,
            observacao: String(corpo.observacao ?? ''),
            cartaoId: cartao?.id ?? null,
            cartaoNome: cartao ? rotuloCartao(cartao) : null,
            turnoCaixaId: turno?.id ?? null,
            origem: String(corpo.origem ?? 'caixa'),
            recebidoEm: new Date().toISOString(),
            recebidoPor: String(usuario.nome ?? ''),
          }

          // Pedido que o vendedor já fechou: o caixa recebe e a venda segue para a logística.
          const fechado = fechadoAntes
          if (fechado) {
            fechado.pagamento = pagamento
            fechado.status = 'aguardando_separacao'
            if (!cartao && !partesConferidas) quitarContasDaVenda(banco, fechado, forma)
            financeiroDaVenda(fechado)
            let nota: unknown = null
            let avisoNota: string | null = null
            if (momentoDaNota(fechado.prazoEntrega as string | null) === 'pagamento' && !fechado.notaFiscal) {
              const r = gerarNotaDoPedido(banco, fechado, String(usuario.nome ?? ''))
              if ('nota' in r) nota = r.nota
              else avisoNota = r.aviso
            }
            const log = iniciarLogistica(banco, fechado, usuario)
            return { venda: { id: fechado.id, numero: Number(fechado.numero), separacoes: log.separacoes, nota, avisoNota: [avisoNota, log.aviso].filter(Boolean).join(' ') || null, financeiro: resumoFinanceiro() } }
          }

          if ((o.status ?? 'em_aberto') !== 'em_aberto') return { erro: `O orçamento nº ${o.numero} já foi recebido ou fechado.`, status: 409 }
          const semObservacao = faltaObservacaoInterna(o.prazoEntrega, o.observacoes)
          if (semObservacao) return { erro: `Orçamento nº ${o.numero}: ${semObservacao}`, status: 400 }
          const semAgendamento = erroAgendamentoDoOrcamento(banco, o)
          if (semAgendamento) return { erro: `Orçamento nº ${o.numero}: ${semAgendamento}`, status: 400 }
          const semCadastro = erroClienteSemCadastro(normalizarParametrosVendas(banco.parametrosVendas), o, true)
          if (semCadastro) return { erro: `Orçamento nº ${o.numero}: ${semCadastro}`, status: 400 }
          const noAto = momentoDaNota(o.prazoEntrega as string | null) === 'pagamento'
          // Vender reserva o disponível (físico − reservado por outros pedidos); encomenda não precisa de saldo.
          if (o.prazoEntrega !== 'encomenda') {
            const faltas = faltaDeEstoque(banco, (o.itens as Record<string, unknown>[] | undefined) ?? [], { disponivel: true })
            if (faltas.length) return { erro: `Sem estoque disponível: ${faltas.join('; ')}.`, status: 409 }
          }
          // Desconto: o caixa não decide desconto — vale o limite do vendedor do orçamento
          // (ou de quem recebe, se não houver vendedor), salvo liberação já registrada.
          if (!montarPerfilPessoa(banco, usuario).ehAdmin) {
            const vendedor = colecao(banco, 'funcionarios').find((f) => f.id === o.vendedorId) ?? usuario
            const conferido = conferirDesconto(banco, o, limiteDaPessoa(banco, vendedor), null)
            if ('erro' in conferido) {
              return {
                erro: `${conferido.erro.replace(/ Peça a liberação.*$/, '')} Libere o desconto no orçamento nº ${o.numero} antes de receber.`,
                status: 409,
              }
            }
          }
          const problemaPreco = vendaAbaixoDoCusto(banco, pct === null ? o : { ...o, ajusteCondicaoPercentual: pct }, usuario)
          if (problemaPreco) return { erro: problemaPreco, status: 409 }
          if (pct !== null) {
            // O orçamento fica com o total da forma/parcelas em que foi pago.
            o.ajusteCondicaoPercentual = pct
            o.parcelasEscolhidas = parcelasPedidas
            o.total = totalPagamento
          }
          o.status = 'convertido'
          o.pedidoVenda = gerarPedidoVenda(banco, o)
          const pedido = colecao(banco, 'pedidosVenda').find((p) => p.id === (o.pedidoVenda as { id: string }).id)!
          pedido.pagamento = pagamento
          // Financeiro: venda recebida no caixa = conta a receber já paga (boleto: parcelas em aberto).
          if (!cartao && !partesConferidas) gerarContasDaVenda(banco, pedido, { pago: forma !== 'boleto', forma })
          financeiroDaVenda(pedido)
          let nota: unknown = null
          let avisoNota: string | null = null
          // No ato: a nota sai no pagamento; o estoque físico só sai quando o cliente leva (após a separação).
          if (noAto) {
            const r = gerarNotaDoPedido(banco, pedido, String(usuario.nome ?? ''))
            if ('nota' in r) nota = r.nota
            else avisoNota = r.aviso
          } else {
            avisoNota = `A nota fiscal deste pedido sai na saída do estoque (${pedido.prazoEntrega === 'entregar' ? 'entrega' : pedido.prazoEntrega === 'a_retirar' ? 'retirada' : 'encomenda'}).`
          }
          const log = iniciarLogistica(banco, pedido, usuario)
          return { venda: { id: pedido.id, numero: Number(pedido.numero), separacoes: log.separacoes, nota, avisoNota: [avisoNota, log.aviso].filter(Boolean).join(' ') || null, financeiro: resumoFinanceiro() } }
        }).catch((falha: unknown) => {
          // Falha no boleto/cartão depois de começar: nada foi gravado.
          if (falha instanceof ErroRecebimento) return { erro: falha.message, status: falha.status }
          throw falha
        })
        if ('erro' in resultado) return erro(String(resultado.erro), Number(resultado.status))
        return json(resultado, 201)
      }
    }
  }

  // Saída do estoque: a mercadoria sai de verdade — entregue ao cliente no balcão (no ato,
  // retirada, encomenda) ou saiu para entrega. Baixa o físico e emite a nota (se ainda não saiu).
  if (segmentos[0] === 'pedidos-venda' && segmentos[2] === 'saida-estoque' && metodo === 'POST') {
    const resultado = await alterarBanco((banco) => {
      const pedido = colecao(banco, 'pedidosVenda').find((p) => p.id === segmentos[1])
      if (!pedido) return { erro: 'Pedido de venda não encontrado.', status: 404 }
      if (pedido.saidaEstoque || pedido.estoqueBaixado) return { erro: `A saída do pedido nº ${pedido.numero} já foi registrada.`, status: 409 }
      if (etapaDoPedido(pedido) === 'aguardando_pagamento') {
        return { erro: `O pedido nº ${pedido.numero} ainda não foi pago no caixa.`, status: 409 }
      }
      if (etapaDoPedido(pedido) === 'cancelado') return { erro: `O pedido nº ${pedido.numero} está cancelado.`, status: 409 }
      if (pedido.devolvidoPorPrazo) {
        return { erro: `O pedido nº ${pedido.numero} foi devolvido porque o prazo de retirada venceu.`, status: 409 }
      }
      const bloqueio = bloqueioDeRetirada(banco, pedido)
      if (bloqueio) return { erro: bloqueio, status: 409 }
      const pendente = separacaoPendente(banco, pedido)
      if (pendente) return { erro: pendente, status: 409 }
      const faltas = faltaDeEstoque(banco, itensQueSaem(banco, pedido))
      if (faltas.length) return { erro: `Sem estoque para esta saída: ${faltas.join('; ')}.`, status: 409 }
      const entrega = modalidadeDoPedido(pedido.prazoEntrega) === 'entregar'
      let entregador: Registro | undefined
      if (entrega && corpo.entregadorId) {
        entregador = colecao(banco, 'funcionarios').find((f) => f.id === corpo.entregadorId)
        if (!entregador) return { erro: 'Entregador não encontrado.', status: 404 }
      }
      baixarPedido(banco, pedido, usuario)
      pedido.saidaEstoque = { em: new Date().toISOString(), por: String(usuario.nome ?? '') }
      pedido.status = entrega ? 'saiu_para_entrega' : 'entregue'
      if (entrega) pedido.entrega = { entregadorId: entregador?.id ?? null, entregadorNome: entregador?.nome ?? null, saiuEm: new Date().toISOString() }
      else pedido.entrega = { entregueEm: new Date().toISOString(), confirmadoPor: String(usuario.nome ?? ''), recebidoPor: String(corpo.recebidoPor ?? '') || null }
      if (pedido.notaFiscal) return { pedido: limpar(pedido), nota: null, avisoNota: null }
      const r = gerarNotaDoPedido(banco, pedido, String(usuario.nome ?? ''))
      return { pedido: limpar(pedido), nota: 'nota' in r ? r.nota : null, avisoNota: 'nota' in r ? null : r.aviso }
    })
    if ('erro' in resultado) return erro(String(resultado.erro), Number(resultado.status))
    return json(resultado)
  }

  // Supervisor libera a retirada de um pedido "A retirar" com o prazo vencido (permissão vendas:approve).
  if (segmentos[0] === 'pedidos-venda' && segmentos.length === 3 && segmentos[2] === 'liberar-retirada' && metodo === 'POST') {
    const resultado = await alterarBanco((banco) => {
      const pedido = colecao(banco, 'pedidosVenda').find((p) => p.id === segmentos[1])
      if (!pedido) return { erro: 'Pedido de venda não encontrado.', status: 404 }
      if (pedido.devolvidoPorPrazo) {
        return { erro: `O pedido nº ${pedido.numero} já foi devolvido porque o prazo de retirada venceu.`, status: 409 }
      }
      if (!retiradaVencida(pedido, hojeIso())) {
        return { erro: `O pedido nº ${pedido.numero} não está com a retirada vencida e bloqueada.`, status: 409 }
      }
      pedido.retiradaLiberada = { em: new Date().toISOString(), por: String(usuario.nome ?? '') }
      return { pedido: limpar(pedido) }
    })
    if ('erro' in resultado) return erro(String(resultado.erro), Number(resultado.status))
    return json(resultado)
  }

  // Documento do orçamento para imprimir (o mesmo que o cliente vê pelo link).
  if (segmentos[0] === 'orcamentos' && segmentos.length === 3 && segmentos[2] === 'documento' && metodo === 'GET') {
    const banco = await lerBanco()
    const orcamento = colecao(banco, 'orcamentos').find((o) => o.id === segmentos[1])
    if (!orcamento) return erro('Orçamento não encontrado', 404)
    return json({ documento: montarDocumentoOrcamento(banco, orcamento) })
  }

  // Link do orçamento para o cliente + números para enviar pelo WhatsApp.
  if (segmentos[0] === 'orcamentos' && segmentos.length === 3 && segmentos[2] === 'link-cliente' && metodo === 'POST') {
    const resultado = await alterarBanco((banco) => {
      const orcamento = colecao(banco, 'orcamentos').find((o) => o.id === segmentos[1])
      if (!orcamento) return { erro: 'Orçamento não encontrado', status: 404 }
      if (typeof orcamento.tokenCliente !== 'string' || !orcamento.tokenCliente) orcamento.tokenCliente = novoId()
      return {
        token: orcamento.tokenCliente as string,
        numero: String(orcamento.numero ?? ''),
        telefones: telefonesParaEnvio(banco, orcamento),
      }
    })
    if ('erro' in resultado) return erro(String(resultado.erro), Number(resultado.status))
    return json(resultado)
  }

  // Ações de orçamento
  if (segmentos[0] === 'orcamentos' && segmentos.length === 3 && metodo === 'POST') {
    const [, id, acao] = segmentos
    const resultado = await alterarBanco((banco) => {
      const orcamento = colecao(banco, 'orcamentos').find((o) => o.id === id)
      if (!orcamento) return { erro: 'Orçamento não encontrado', status: 404 }
      if ((acao === 'finalizar' || acao === 'desconto') && orcamento.status === 'convertido') {
        return { erro: `O orçamento nº ${orcamento.numero} já virou pedido de venda.`, status: 409 }
      }
      let avisoNota: string | null = null
      if (acao === 'desconto') {
        // Aplica o percentual nos itens escolhidos (ou em todos) — confere o limite antes de gravar.
        const percentual = Number(corpo.percentual)
        if (!Number.isFinite(percentual) || percentual < 0 || percentual > 100) {
          return { erro: 'Informe um percentual de desconto entre 0 e 100.', status: 400 }
        }
        const alvos = Array.isArray(corpo.itemIds) ? (corpo.itemIds as unknown[]).map(String) : null
        const itens = ((orcamento.itens as Record<string, unknown>[] | undefined) ?? []).map((item) =>
          !alvos || alvos.includes(String(item.id)) ? { ...item, percentualDesconto: percentual } : item
        )
        const proposta = { ...orcamento, itens }
        const conferido = conferirDesconto(banco, proposta, limiteDaPessoa(banco, usuario), corpo.liberacao)
        if ('erro' in conferido) return { falhaDesconto: conferido }
        orcamento.itens = itens
        if (conferido.liberado) orcamento.descontoLiberado = conferido.liberado
        orcamento.total = totalOrcamento(orcamento)
        orcamento.updatedAt = new Date().toISOString()
      }
      if (acao === 'finalizar' && !orcamento.pedidoVenda) {
        const conferido = conferirDesconto(banco, orcamento, limiteDaPessoa(banco, usuario), corpo.liberacao)
        if ('erro' in conferido) return { falhaDesconto: conferido }
        const semObservacao = faltaObservacaoInterna(orcamento.prazoEntrega, orcamento.observacoes)
        if (semObservacao) return { erro: semObservacao, status: 400 }
        const semAgendamento = erroAgendamentoDoOrcamento(banco, orcamento)
        if (semAgendamento) return { erro: semAgendamento, status: 400 }
        const semCadastro = erroClienteSemCadastro(normalizarParametrosVendas(banco.parametrosVendas), orcamento, true)
        if (semCadastro) return { erro: semCadastro, status: 400 }
        const problemaPreco = vendaAbaixoDoCusto(banco, orcamento, usuario)
        if (problemaPreco) return { erro: problemaPreco, status: 409 }
        // Fechar o pedido reserva o estoque disponível (encomenda não precisa de saldo).
        if (orcamento.prazoEntrega !== 'encomenda') {
          const faltas = faltaDeEstoque(banco, (orcamento.itens as Record<string, unknown>[] | undefined) ?? [], { disponivel: true })
          if (faltas.length) return { erro: `Sem estoque disponível: ${faltas.join('; ')}.`, status: 409 }
        }
        if (conferido.liberado) orcamento.descontoLiberado = conferido.liberado
        orcamento.status = 'convertido'
        orcamento.pedidoVenda = gerarPedidoVenda(banco, orcamento)
        const pedido = colecao(banco, 'pedidosVenda').find((p) => p.id === (orcamento.pedidoVenda as { id: string }).id)
        if (pedido) {
          // Pedido fechado: reserva o estoque e espera o cliente pagar no caixa.
          pedido.status = 'aguardando_pagamento'
          gerarContasDaVenda(banco, pedido, { pago: false })
          avisoNota = 'Pedido fechado e estoque reservado. O cliente paga no caixa (Receber pagamento); depois a venda segue para a separação.'
        }
      }
      return { orcamento, avisoNota }
    })
    if ('falhaDesconto' in resultado && resultado.falhaDesconto) return erroDesconto(resultado.falhaDesconto)
    if ('erro' in resultado) return erro(String(resultado.erro), Number(resultado.status))
    return json({ orcamento: limpar(resultado.orcamento), avisoNota: resultado.avisoNota, ok: true })
  }

  return null
}

// ─── CRUD genérico ───────────────────────────────────────────────────────────

function encontrarRecurso(segmentos: string[]): { recurso: Recurso; resto: string[] } | null {
  for (let tamanho = Math.min(2, segmentos.length); tamanho >= 1; tamanho--) {
    const chave = segmentos.slice(0, tamanho).join('/')
    if (RECURSOS[chave]) return { recurso: RECURSOS[chave], resto: segmentos.slice(tamanho) }
  }
  return null
}

async function crud(
  req: NextRequest,
  recurso: Recurso,
  resto: string[],
  corpo: Record<string, unknown>
): Promise<NextResponse> {
  const metodo = req.method
  const [id, acao] = resto

  // Contas bancárias e PIX da pessoa: guardadas uma vez por CPF/CNPJ (lib/servidor/contas-pessoa.ts).
  const temContas = COLECOES_COM_CONTAS.has(recurso.colecao)
  const contasEnviadas = temContas && 'dadosBancarios' in corpo ? corpo.dadosBancarios : undefined
  if (temContas) delete corpo.dadosBancarios
  const paraTela = (banco: Banco, r: Registro) => (temContas ? comContas(banco, r) : r)

  if (metodo === 'GET') {
    const banco = await lerBanco()
    const itens = colecao(banco, recurso.colecao)
    if (!id) {
      const { lista, total } = listar(itens, req.nextUrl.searchParams)
      return json({ [recurso.plural]: limpar(lista.map((r) => paraTela(banco, r))), total })
    }
    const item = itens.find((i) => i.id === id)
    // Sub-rota de consulta ainda não implementada (ex.: /pedidos-compra/fornecedor/:id/contexto): vazio, não erro.
    if (!item && acao) return json(vazio(resto))
    if (!item) return erro('Registro não encontrado', 404)
    if (acao) return json({ ...vazio(resto), [recurso.singular]: limpar(paraTela(banco, item)) })
    return json({ [recurso.singular]: limpar(paraTela(banco, item)) })
  }

  // Conta sem CPF/CNPJ não tem onde ficar: avisa em vez de descartar.
  if (Array.isArray(contasEnviadas) && contasEnviadas.length && metodo !== 'DELETE') {
    const atual = id ? colecao(await lerBanco(), recurso.colecao).find((i) => i.id === id) : undefined
    if (!documentoDaPessoa({ ...(atual ?? {}), ...corpo })) return erro('Informe o CPF/CNPJ para guardar as contas bancárias.', 400)
  }

  if (metodo === 'POST' && !id) {
    const item = await alterarBanco((banco) => {
      const itens = colecao(banco, recurso.colecao)
      const agora = new Date().toISOString()
      const novo: Registro = { ...corpo, id: novoId(), createdAt: agora, updatedAt: agora }
      {
        if (!('ativo' in novo) && !('active' in novo)) {
          if (itens.some((i) => 'active' in i)) novo.active = true
          else novo.ativo = true
        }
        if (COM_NUMERO.has(recurso.colecao) && !novo.numero) {
          const numero = proximoNumero(banco, recurso.colecao, itens)
          novo.numero = recurso.colecao === 'pedidosCompra' ? numero : String(numero)
        }
        if (recurso.colecao === 'orcamentos') {
          novo.status = novo.status || 'em_aberto'
          novo.data = novo.data ?? hojeIso()
          garantirIdsDosItens(novo)
          aplicarCondicaoNoOrcamento(banco, novo)
          novo.total = totalOrcamento(novo)
        }
        if (recurso.colecao === 'clientes' && !novo.statusAprovacao) novo.statusAprovacao = 'ativo'
        if (recurso.colecao === 'pedidosCompra') novo.status = novo.status ?? 'rascunho'
      }
      itens.push(novo)
      if (contasEnviadas !== undefined) gravarContasDaPessoa(banco, documentoDaPessoa(novo), contasEnviadas)
      return paraTela(banco, novo)
    })
    const limpo = limpar(item)
    return json({ ...limpo, [recurso.singular]: limpo }, 201)
  }

  if (!id) return erro('Informe o identificador do registro', 400)

  // Ação via POST que a API local não implementa: avisa em vez de fingir que gravou.
  if (metodo === 'POST' && !['ativo', 'aprovacao', 'cancelar', 'aprovar'].includes(acao ?? '')) {
    return erro(NAO_IMPLEMENTADO, 501)
  }

  // Travas de fluxo: orçamento fechado e pedido de venda não se editam/excluem pelo CRUD genérico.
  // Conferidas dentro da gravação, para valer mesmo com duas pessoas mexendo ao mesmo tempo.
  const travaDeFluxo = (atual: Registro): string => {
    if (recurso.colecao === 'orcamentos' && atual.status === 'convertido') {
      return `O orçamento nº ${atual.numero} já virou pedido de venda e não pode ser alterado nem excluído.`
    }
    if (recurso.colecao === 'pedidosVenda' && metodo === 'DELETE') {
      return 'Pedido de venda não se exclui. Para desfazer a venda, registre a devolução.'
    }
    return ''
  }
  for (const campo of CAMPOS_DE_FLUXO[recurso.colecao] ?? []) delete corpo[campo]

  if (metodo === 'DELETE') {
    const resultado = await alterarBanco((banco): { travado: string } | boolean => {
      const itens = colecao(banco, recurso.colecao)
      const indice = itens.findIndex((i) => i.id === id)
      if (indice < 0) return false
      const travado = travaDeFluxo(itens[indice])
      if (travado) return { travado }
      itens.splice(indice, 1)
      return true
    })
    if (typeof resultado === 'object') return erro(resultado.travado, 409)
    return resultado ? json({ ok: true }) : erro('Registro não encontrado', 404)
  }

  // PUT / PATCH / POST com ação (ex.: /clientes/:id/ativo, /pedidos-compra/:id/aprovar)
  let travadoNaEdicao = ''
  const atualizado = await alterarBanco((banco) => {
    const item = colecao(banco, recurso.colecao).find((i) => i.id === id)
    if (!item) return null
    travadoNaEdicao = travaDeFluxo(item)
    if (travadoNaEdicao) return null
    if (acao === 'ativo') {
      const valor = corpo.ativo ?? corpo.active
      if ('active' in item) item.active = valor ?? !item.active
      else item.ativo = valor ?? !item.ativo
    } else if (acao === 'aprovacao') {
      const reprovar =
        corpo.aprovado === false ||
        corpo.status === 'reprovado' ||
        corpo.acao === 'reprovar' ||
        corpo.decisao === 'reprovar'
      if (!reprovar) {
        const { acao: _acao, decisao: _decisao, ...dados } = corpo
        Object.assign(item, dados)
      }
      item.statusAprovacao = reprovar ? 'reprovado' : 'ativo'
      const motivo = corpo.motivo ?? corpo.motivoReprovacao
      item.motivoReprovacao = reprovar && motivo ? motivo : null
    } else if (acao === 'cancelar') {
      item.status = 'cancelado'
      if (corpo.motivo) item.motivoCancelamento = corpo.motivo
    } else if (acao === 'aprovar') {
      item.status = 'aprovado'
    } else {
      Object.assign(item, corpo, { id: item.id })
    }
    if (recurso.colecao === 'orcamentos' && !acao) {
      garantirIdsDosItens(item)
      aplicarCondicaoNoOrcamento(banco, item)
      item.total = totalOrcamento(item)
    }
    item.updatedAt = new Date().toISOString()
    if (contasEnviadas !== undefined) gravarContasDaPessoa(banco, documentoDaPessoa(item), contasEnviadas)
    return paraTela(banco, item)
  })
  if (travadoNaEdicao) return erro(travadoNaEdicao, 409)
  if (!atualizado) return erro('Registro não encontrado', 404)
  const limpo = limpar(atualizado)
  return json({ ...limpo, [recurso.singular]: limpo, ok: true })
}

// ─── Entrada ─────────────────────────────────────────────────────────────────

/**
 * Migrações de dados: conferidas uma vez por processo (não a cada requisição).
 *  - papéis viram cargos com acesso e usuários viram funcionários;
 *  - as contas bancárias saem de cada cadastro para o cadastro único da pessoa;
 *  - os NCMs que os produtos já usam entram no cadastro de NCM.
 */
let migracoesFeitas = false
async function garantirMigracoes() {
  if (migracoesFeitas) return
  await garantirMigracaoAcessos()
  const banco = await lerBanco()
  if (!banco.contasBancariasPessoas || !Array.isArray(banco.ncms) || Array.isArray(banco.auditoria)) {
    await alterarBanco(async (b) => {
      if (!b.contasBancariasPessoas) {
        migrarContasParaPessoa(b)
        b.contasBancariasPessoas ??= {}
      }
      garantirNcmsDosProdutos(b)
      // A auditoria sai do db.json para dados/auditoria.jsonl (sem perder registros).
      await migrarAuditoriaDoBanco(b)
    })
  }
  migracoesFeitas = true
}

async function tratar(req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) {
  try {
    const resposta = await comLeituraUnica(() => tratarRequisicao(req, contexto))
    // Notas geradas sozinhas (caixa, saída do estoque, devolução) vão à SEFAZ em segundo plano.
    if (req.method !== 'GET') transmitirPendentes()
    return resposta
  } catch (falha) {
    if (falha instanceof ErroBancoIndisponivel) return erro(falha.message, 503)
    throw falha
  }
}

async function tratarRequisicao(req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) {
  const { rota } = await contexto.params
  const segmentos = rota.map(decodeURIComponent).filter(Boolean)
  const caminho = segmentos.join('/')
  // Terminal de ponto: sem login (o leitor de digital assina as chamadas; ver lib/servidor/ponto-rep.ts).
  if (segmentos[0] === 'terminal-ponto') {
    const texto = req.method === 'GET' ? '' : await req.text()
    const resposta = await tratarTerminalPonto(req.method, segmentos, req.headers, texto)
    return json(resposta.corpo, resposta.status)
  }

  // Página do contratado (link da contratação): sem login, com o token do link e o CPF.
  if (segmentos[0] === 'portal-contratado') {
    const texto = req.method === 'GET' || req.method === 'DELETE' ? '' : await req.text()
    const resposta = await tratarPortalContratado(req.method, segmentos, req.headers, texto)
    return json(resposta.corpo, resposta.status)
  }

  const corpo = await lerCorpo(req)
  await garantirMigracoes()

  if (caminho === 'auth/login' && req.method === 'POST') return login(corpo)

  // Página do orçamento para o cliente (link do WhatsApp): sem login, pelo token do link.
  if (segmentos[0] === 'orcamento-cliente' && segmentos.length === 2 && req.method === 'GET') {
    const token = segmentos[1]
    if (!/^[0-9a-f-]{36}$/i.test(token)) return erro('Link inválido.', 404)
    const bancoPublico = await lerBanco()
    const orcamento = colecao(bancoPublico, 'orcamentos').find((o) => o.tokenCliente === token)
    if (!orcamento) return erro('Este link de orçamento não existe ou foi desativado.', 404)
    return json({ documento: montarDocumentoOrcamento(bancoPublico, orcamento) })
  }

  const banco = await lerBanco()
  const usuario = usuarioDaSessao(banco, req)
  if (!usuario) return erro('Sessão expirada. Faça login novamente.', 401)

  // Autorização: a tela esconde, mas quem decide é o servidor.
  const perfil = montarPerfilPessoa(banco, usuario)
  const recusa = autorizarRota(
    {
      ehAdmin: perfil.ehAdmin,
      paginas: perfil.paginasPermitidas.map((p) => p.chave),
      permissoes: perfil.permissoesEfetivas,
      bloqueios: perfil.bloqueiosEfetivos,
    },
    req.method,
    segmentos
  )
  if (recusa) return erro(recusa, 403)
  // Campos que a pessoa não pode alterar (detalhe por tela): fica o valor já gravado.
  if (
    !perfil.ehAdmin &&
    perfil.bloqueiosEfetivos.length &&
    ['POST', 'PUT', 'PATCH'].includes(req.method) &&
    segmentos.length <= 2 &&
    CAMPOS_POR_RECURSO[segmentos[0]]
  ) {
    const colecaoDoRecurso = RECURSOS[segmentos[0]]?.colecao
    const gravado = segmentos[1] && colecaoDoRecurso ? colecao(banco, colecaoDoRecurso).find((r) => r.id === segmentos[1]) : undefined
    if (req.method === 'POST' || gravado) preservarCamposBloqueados(segmentos[0], corpo, gravado, perfil.bloqueiosEfetivos)
  }
  if (!perfil.ehAdmin && req.method !== 'GET') {
    const recurso = segmentos[0]
    const existente =
      (recurso === 'funcionarios' || recurso === 'cargos') && segmentos[1]
        ? colecao(banco, recurso).find((r) => r.id === segmentos[1])
        : undefined
    // Aprovar a contratação não libera acesso: o acesso fica pendente para o Administrador
    // (tela Aprovações pendentes), então o RH pode aprovar a admissão.
    // Excluir um cargo que dá acesso (ex.: Administrador) também é mudança de acesso.
    const excluiCargoComAcesso =
      req.method === 'DELETE' && recurso === 'cargos' && alteraAcesso('cargos', { acesso: existente?.acesso }, undefined)
    const mudaAcesso = req.method !== 'DELETE' && alteraAcesso(recurso, corpo, existente)
    if (excluiCargoComAcesso || mudaAcesso) {
      return erro('Só o Administrador altera acessos ao sistema.', 403)
    }
  }

  // Ação irreversível: só passa com a senha conferida há pouco (token de uso único).
  const acaoIrreversivel = exigeConfirmacaoSenha(req.method, segmentos)
  const tokenConfirmacao = req.headers.get('x-confirmacao-senha')
  if (acaoIrreversivel && !confirmacaoValida(tokenConfirmacao, String(usuario.id))) {
    return json({ mensagem: `Confirme com a sua senha para ${acaoIrreversivel}.`, codigo: 'CONFIRMACAO_SENHA' }, 428)
  }

  // Auditoria: consulta, e registro de toda alteração que deu certo (quem, quando, antes/depois).
  if (caminho === 'auditoria' && req.method === 'GET') return json(await consultarAuditoria(req.nextUrl.searchParams))
  const alvo = req.method === 'GET' ? null : encontrarRecurso(segmentos)
  const antes = alvo ? estadoAnterior(banco, alvo.recurso.colecao, alvo.resto[0]) : null
  const resposta = await rotear(req, caminho, segmentos, corpo, usuario)
  if (acaoIrreversivel && resposta.status < 400) gastarConfirmacao(tokenConfirmacao)
  if (req.method !== 'GET' && resposta.status < 400) {
    try {
      const corpoResposta = await resposta.clone().json().catch(() => null)
      await registrarAuditoria(usuario, req.method, segmentos, corpo, antes, corpoResposta)
    } catch {
      // A auditoria nunca derruba a operação.
    }
  }
  return resposta
}

async function rotear(
  req: NextRequest,
  caminho: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro
): Promise<NextResponse> {
  // "Devolver automaticamente e gerar crédito": ao abrir telas de venda, caixa, logística,
  // financeiro e pendências, devolve os pedidos "A retirar" com o prazo vencido.
  if (RECURSOS_QUE_DEVOLVEM_POR_PRAZO.has(segmentos[0])) await devolverRetiradasVencidas()

  if (segmentos[0] === 'estrutura-wms' || segmentos[0] === 'enderecos-wms') {
    try {
      const resposta = await tratarWms(req.method, segmentos, req.nextUrl.searchParams, corpo)
      if (resposta) return json(resposta.corpo, resposta.status)
      return erro('Rota WMS não encontrada.', 404)
    } catch (falha) {
      if (falha instanceof ErroWms) return erro(falha.message, falha.status)
      throw falha
    }
  }

  if (caminho === 'ia/orcamento' && req.method === 'POST') {
    try {
      const anexos = Array.isArray(corpo.anexos) ? (corpo.anexos as AnexoPedido[]) : []
      return json(await interpretarPedido(String(corpo.texto ?? ''), anexos))
    } catch (falha) {
      if (falha instanceof ErroIa) return erro(falha.message, falha.status)
      throw falha
    }
  }

  if (segmentos[0] === 'admissoes' || segmentos[0] === 'aprovacoes-pendentes') {
    const ehAdmin = montarPerfilPessoa(await lerBanco(), usuario).ehAdmin
    const contratacao = await tratarContratacao(req.method, segmentos, corpo, usuario, ehAdmin)
    if (contratacao) return json(contratacao.corpo, contratacao.status)
  }

  if (['orcamentos', 'pedidos-venda', 'promocoes', 'relatorios', 'configuracoes', 'metas-vendas', 'comissao-vendas'].includes(segmentos[0])) {
    const vendas = await tratarVendasGestao(req.method, segmentos, req.nextUrl.searchParams, corpo, usuario)
    if (vendas) return json(vendas.corpo, vendas.status)
  }

  if (segmentos[0] === 'condicoes-pagamento') {
    const condicoes = await tratarCondicoesPagamento(req.method, segmentos, corpo)
    if (condicoes) return json(condicoes.corpo, condicoes.status)
  }

  const pontoRep = await tratarPontoRep(req.method, segmentos, req.nextUrl.searchParams, corpo, usuario)
  if (pontoRep) return json(pontoRep.corpo, pontoRep.status)

  const ehAdminPessoas = segmentos[0] === 'registros-ponto' ? montarPerfilPessoa(await lerBanco(), usuario).ehAdmin : false
  const pessoas = await tratarPessoas(req.method, segmentos, corpo, usuario, ehAdminPessoas)
  if (pessoas) return json(pessoas.corpo, pessoas.status)

  if (segmentos[0] === 'zapsign') {
    const ehAdmin = montarPerfilPessoa(await lerBanco(), usuario).ehAdmin
    const zapsign = await tratarZapsign(req.method, segmentos, corpo, String(usuario.nome ?? usuario.id), ehAdmin)
    if (zapsign) return json(zapsign.corpo, zapsign.status)
  }

  const integracao = await tratarIntegracoes(req.method, segmentos)
  if (integracao) return json(integracao.corpo, integracao.status)
  const focus = await tratarFocusNfe(req.method, segmentos, corpo)
  if (focus) return json(focus.corpo, focus.status)

  if (segmentos[0] === 'turnos-caixa') {
    const ehAdmin = montarPerfilPessoa(await lerBanco(), usuario).ehAdmin
    const turnos = await tratarTurnosCaixa(req.method, segmentos, corpo, usuario, ehAdmin)
    if (turnos) return json(turnos.corpo, turnos.status)
  }
  const cartoes = await tratarCartoesPagamento(req.method, segmentos, req.nextUrl.searchParams, corpo)
  if (cartoes) return json(cartoes.corpo, cartoes.status)
  const parametrosBoleto = await tratarParametrosBoleto(req.method, segmentos, req.nextUrl.searchParams, corpo)
  if (parametrosBoleto) return json(parametrosBoleto.corpo, parametrosBoleto.status)

  const baixas = await tratarBaixas(req.method, segmentos, corpo, usuario)
  if (baixas) return json(baixas.corpo, baixas.status)
  const consultaFinanceira = await tratarConsultasFinanceiras(req.method, caminho, req.nextUrl.searchParams)
  if (consultaFinanceira) return json(consultaFinanceira.corpo, consultaFinanceira.status)

  const notasFiscais = await tratarNotasFiscais(req.method, segmentos, corpo, req.nextUrl.searchParams, usuario)
  if (notasFiscais) return json(notasFiscais.corpo, notasFiscais.status)

  // Relatórios › Dashboard (só leitura).
  if (caminho === 'relatorios/dashboard' && req.method === 'GET') {
    return json(montarDashboard(await lerBanco()))
  }

  // Configurações › Compras: limite e metas de compras.
  if (segmentos[0] === 'configuracoes-compras') {
    try {
      const params = req.nextUrl.searchParams
      // Sempre gravando: com o cálculo automático ligado, o primeiro acesso do mês recalcula.
      const resposta = await alterarBanco((b) => tratarConfigCompras(b, req.method, segmentos, params, corpo))
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroCompras) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Sugestão de compras: calcula (só leitura) e gera o pedido de compra em rascunho.
  if (segmentos[0] === 'sugestao-compras') {
    try {
      const resposta =
        segmentos[1] === 'calcular'
          ? tratarSugestaoCompras(await lerBanco(), req.method, segmentos, corpo, usuario)
          : await alterarBanco((b) => tratarSugestaoCompras(b, req.method, segmentos, corpo, usuario))
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroSugestao) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Cadastro de NCM (Configurações › Fiscal › NCM).
  if (segmentos[0] === 'ncms') {
    try {
      const params = req.nextUrl.searchParams
      const resposta =
        req.method === 'GET'
          ? tratarNcms(await lerBanco(), req.method, segmentos, params, corpo)
          : await alterarBanco((b) => tratarNcms(b, req.method, segmentos, params, corpo))
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroNcm) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Missões de separação: convocação ativa no coletor, tempo e indicadores.
  if (segmentos[0] === 'missoes-separacao') {
    const params = req.nextUrl.searchParams
    try {
      const resposta = await alterarBanco((banco) => {
        const perfil = montarPerfilPessoa(banco, usuario)
        const telas = perfil.paginasPermitidas.map((p) => p.chave)
        const supervisor = perfil.ehAdmin || telas.includes('indicadores-separacao')
        // O RH (tela Desempenho) lê os indicadores da equipe, mas não muda as metas.
        const verEquipe = supervisor || telas.includes('desempenho')
        return tratarMissoesSeparacao(banco, req.method, segmentos, params, corpo, usuario, { supervisor, verEquipe })
      })
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroLogistica) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Saldo por endereço (WMS): consulta, ajuste/inventário e histórico.
  if (segmentos[0] === 'estoque-enderecos') {
    const params = req.nextUrl.searchParams
    try {
      const resposta = await alterarBanco((banco) => tratarEstoqueEnderecos(banco, req.method, segmentos, params, corpo, usuario))
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroEndereco) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Logística: requisições (separação com bipagem), entregas, balcão e totem de retirada.
  if (segmentos[0] === 'requisicoes' || segmentos[0] === 'logistica') {
    const params = req.nextUrl.searchParams
    try {
      const resposta = await alterarBanco((banco) =>
        segmentos[0] === 'requisicoes'
          ? tratarRequisicoes(banco, req.method, segmentos, params, corpo, usuario)
          : tratarLogistica(banco, req.method, segmentos, params, corpo, usuario)
      )
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroLogistica) return erro(falha.message, falha.status)
      throw falha
    }
  }

  const especial = await rotaEspecial(req, caminho, segmentos, corpo, usuario)
  if (especial) return especial

  const encontrado = encontrarRecurso(segmentos)
  if (encontrado) return crud(req, encontrado.recurso, encontrado.resto, corpo)

  // Rota sem implementação: leitura responde vazio (a tela abre); gravação avisa que nada foi salvo.
  if (req.method === 'GET') return json(vazio(segmentos))
  return erro(NAO_IMPLEMENTADO, 501)
}

export { tratar as GET, tratar as POST, tratar as PUT, tratar as PATCH, tratar as DELETE }
