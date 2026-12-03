/**
 * Saldo por endereço (WMS) na API local.
 *
 * O estoque do produto (produto.estoque) continua sendo o total físico. Este módulo guarda
 * quanto dele está em cada endereço (coleção saldosEndereco) e o histórico (movimentosEndereco).
 * O que não está em nenhum endereço aparece como "sem endereço" (ex.: recebido e ainda não
 * guardado). Produto sem nenhum saldo por endereço funciona como antes: o endereço da
 * separação é o primeiro do cadastro, sem controle de quantidade.
 *
 *  - Separação: aloca o pedido nos endereços com saldo livre (picking antes de pulmão, na
 *    ordem do caminho) e baixa do endereço a cada leitura; o que foi separado fica "em
 *    expedição" até a saída do pedido.
 *  - Reposição: quando o picking fica abaixo do mínimo, cria a ordem de reposição do pulmão.
 *  - Guardar, mover e repor (requisições concluídas) somam no destino e tiram da origem.
 *  - Inventário: a contagem do endereço vira o saldo dele.
 *
 * Rotas:
 *   GET  /estoque-enderecos?q=&produtoId=        → { linhas }
 *   GET  /estoque-enderecos/movimentos?produtoId= → { movimentos }
 *   POST /estoque-enderecos/ajuste               → { produtoId, endereco, quantidade, motivo }
 */
import { arredQtd, compararEnderecos } from '@/lib/missoes-separacao'
import { normalizarCodigo } from '@/lib/logistica'
import { colecao, novoId, proximoNumero, type Banco, type Registro } from '@/lib/servidor/banco-json'

export class ErroEndereco extends Error {
  constructor(mensagem: string, public status = 400) {
    super(mensagem)
  }
}

type Resposta = { corpo: unknown; status?: number }

const REQ_ATIVAS = ['pendente', 'disponivel', 'atribuida', 'em_execucao', 'pausada']

export type TipoEnderecoProduto = 'picking' | 'pulmao'
export type ConfigEndereco = { endereco: string; tipo: TipoEnderecoProduto; minimo: number; capacidade: number }

const agora = () => new Date().toISOString()
const mesmoEndereco = (a: unknown, b: unknown) => !!a && !!b && normalizarCodigo(a) === normalizarCodigo(b)

/** Endereços do cadastro do produto, com tipo (picking/pulmão), mínimo e capacidade do picking. */
export function configEnderecos(produto: Registro | undefined): ConfigEndereco[] {
  const lista = (produto?.enderecosEstoque as Record<string, unknown>[] | undefined) ?? []
  return lista
    .map((e, i) => ({
      endereco: String(e.endereco ?? '').trim(),
      // O primeiro endereço do cadastro é o picking, se o tipo não foi escolhido.
      tipo: (e.tipo === 'pulmao' || e.tipo === 'picking' ? e.tipo : i === 0 ? 'picking' : 'pulmao') as TipoEnderecoProduto,
      minimo: Math.max(0, Number(e.minimo) || 0),
      capacidade: Math.max(0, Number(e.capacidade) || 0),
    }))
    .filter((e) => e.endereco)
}

function saldos(banco: Banco) {
  return colecao(banco, 'saldosEndereco')
}

export function saldosDoProdutoPorEndereco(banco: Banco, produtoId: string): Registro[] {
  return saldos(banco).filter((s) => s.produtoId === produtoId)
}

/** O produto tem controle por endereço (algum saldo lançado)? */
export function controlaEndereco(banco: Banco, produtoId: string | null | undefined): boolean {
  return !!produtoId && saldos(banco).some((s) => s.produtoId === produtoId)
}

/** O endereço tem saldo lançado para o produto (mesmo que zerado)? */
export function enderecoControlado(banco: Banco, produtoId: string, endereco: string): boolean {
  return saldos(banco).some((x) => x.produtoId === produtoId && mesmoEndereco(x.endereco, endereco))
}

export function saldoNoEndereco(banco: Banco, produtoId: string, endereco: string): number {
  const s = saldos(banco).find((x) => x.produtoId === produtoId && mesmoEndereco(x.endereco, endereco))
  return Number(s?.quantidade) || 0
}

/** Quanto do endereço já está prometido a separações abertas (ainda não bipado). */
export function reservadoNoEndereco(banco: Banco, produtoId: string, endereco: string, ignorarRequisicaoId?: string): number {
  let total = 0
  for (const r of colecao(banco, 'requisicoes')) {
    if (r.tipoOperacao !== 'separacao' || r.produtoId !== produtoId || r.id === ignorarRequisicaoId) continue
    if (!REQ_ATIVAS.includes(String(r.status)) || !mesmoEndereco(r.origemCodigo, endereco)) continue
    total += Math.max(0, (Number(r.quantidade) || 0) - (Number(r.baixaEndereco) || 0))
  }
  return arredQtd(total)
}

/** Separado e ainda não saiu (fora dos endereços, na área de expedição). */
export function emExpedicao(banco: Banco, produtoId: string): number {
  const pedidos = colecao(banco, 'pedidosVenda')
  let total = 0
  for (const r of colecao(banco, 'requisicoes')) {
    if (r.tipoOperacao !== 'separacao' || r.produtoId !== produtoId || !(Number(r.baixaEndereco) > 0)) continue
    if (r.status === 'cancelada') continue
    const pedido = pedidos.find((p) => p.id === r.pedidoVendaId)
    if (pedido?.saidaEstoque) continue
    total += Number(r.baixaEndereco) || 0
  }
  return arredQtd(total)
}

function registrarMovimento(
  banco: Banco,
  produtoId: string,
  endereco: string,
  delta: number,
  saldo: number,
  motivo: string,
  usuario: Registro | null,
  referencia: string | null
) {
  colecao(banco, 'movimentosEndereco').push({
    id: novoId(),
    produtoId,
    endereco,
    delta: arredQtd(delta),
    saldo: arredQtd(saldo),
    motivo,
    referencia,
    usuarioId: String(usuario?.id ?? 'sistema'),
    usuarioNome: String(usuario?.nome ?? 'Sistema'),
    em: agora(),
  })
}

/** Soma (ou tira) do saldo do endereço. Não deixa negativo: o que faltar fica registrado no motivo. */
export function moverSaldo(
  banco: Banco,
  produtoId: string,
  endereco: string,
  delta: number,
  motivo: string,
  usuario: Registro | null,
  referencia: string | null = null
): number {
  const lista = saldos(banco)
  let s = lista.find((x) => x.produtoId === produtoId && mesmoEndereco(x.endereco, endereco))
  if (!s) {
    s = { id: novoId(), produtoId, endereco: endereco.trim().toUpperCase(), quantidade: 0, updatedAt: agora() }
    lista.push(s)
  }
  const antes = Number(s.quantidade) || 0
  const depois = arredQtd(antes + delta)
  const final = Math.max(0, depois)
  s.quantidade = final
  s.updatedAt = agora()
  const nota = depois < 0 ? ` (o endereço tinha ${antes}; ficou zerado — conte o endereço)` : ''
  registrarMovimento(banco, produtoId, String(s.endereco), final - antes, final, motivo + nota, usuario, referencia)
  return final
}

/** Inventário/ajuste: a quantidade contada vira o saldo do endereço. */
export function definirSaldo(banco: Banco, produtoId: string, endereco: string, quantidade: number, motivo: string, usuario: Registro | null, referencia: string | null = null) {
  const atual = saldoNoEndereco(banco, produtoId, endereco)
  return moverSaldo(banco, produtoId, endereco, quantidade - atual, motivo, usuario, referencia)
}

/**
 * De onde separar `quantidade` do produto: endereços com saldo livre, picking antes de pulmão,
 * na ordem do caminho. O que não couber vai sem endereço (endereco null) ou, para produto sem
 * controle por endereço, no primeiro endereço do cadastro.
 */
export function alocarSeparacao(banco: Banco, produto: Registro | undefined, quantidade: number): { endereco: string | null; quantidade: number; semSaldo: boolean }[] {
  const config = configEnderecos(produto)
  if (!produto || !controlaEndereco(banco, String(produto.id))) {
    return [{ endereco: config[0]?.endereco ?? null, quantidade, semSaldo: false }]
  }
  const produtoId = String(produto.id)
  const tipoDe = (endereco: string) => config.find((c) => mesmoEndereco(c.endereco, endereco))?.tipo ?? 'pulmao'
  const candidatos = saldosDoProdutoPorEndereco(banco, produtoId)
    // Endereço com falta na separação fica bloqueado até ser contado.
    .filter((s) => !s.bloqueadoAteContagem)
    .map((s) => ({
      endereco: String(s.endereco),
      livre: arredQtd((Number(s.quantidade) || 0) - reservadoNoEndereco(banco, produtoId, String(s.endereco))),
      tipo: tipoDe(String(s.endereco)),
    }))
    .filter((c) => c.livre > 0)
    .sort((a, b) => (a.tipo === b.tipo ? 0 : a.tipo === 'picking' ? -1 : 1) || compararEnderecos(a.endereco, b.endereco))
  const partes: { endereco: string | null; quantidade: number; semSaldo: boolean }[] = []
  let falta = quantidade
  for (const c of candidatos) {
    if (falta <= 1e-9) break
    const q = arredQtd(Math.min(c.livre, falta))
    partes.push({ endereco: c.endereco, quantidade: q, semSaldo: false })
    falta = arredQtd(falta - q)
  }
  if (falta > 1e-9) partes.push({ endereco: null, quantidade: falta, semSaldo: true })
  return partes
}

function idDoEndereco(banco: Banco, codigo: unknown): string | null {
  if (!codigo) return null
  const ap = colecao(banco, 'enderecosWms').find((a) => mesmoEndereco(a.codigoCompleto, codigo))
  return ap ? String(ap.id) : null
}

function novaRequisicao(banco: Banco, dados: Record<string, unknown>, motivo: string): Registro {
  const requisicoes = colecao(banco, 'requisicoes')
  const req: Registro = {
    ...dados,
    origemEnderecoId: idDoEndereco(banco, dados.origemCodigo),
    destinoEnderecoId: idDoEndereco(banco, dados.destinoCodigo),
    id: novoId(),
    numero: proximoNumero(banco, 'requisicoes', requisicoes),
    status: 'disponivel',
    qtdExecutada: 0,
    responsavelId: null,
    responsavelNome: null,
    eventos: [
      {
        id: novoId(),
        acao: 'criar',
        deStatus: null,
        paraStatus: 'disponivel',
        motivo,
        usuarioId: 'sistema',
        usuarioNome: 'Sistema',
        createdAt: agora(),
      },
    ],
    createdAt: agora(),
    updatedAt: agora(),
  }
  requisicoes.push(req)
  return req
}

/** Picking abaixo do mínimo: cria a reposição a partir do pulmão (uma por vez por endereço). */
export function talvezRepor(banco: Banco, produtoId: string, enderecoPicking: string): Registro | null {
  const produto = colecao(banco, 'produtos').find((p) => p.id === produtoId)
  const config = configEnderecos(produto)
  const picking = config.find((c) => mesmoEndereco(c.endereco, enderecoPicking) && c.tipo === 'picking')
  if (!picking || !picking.minimo) return null
  const saldo = saldoNoEndereco(banco, produtoId, picking.endereco)
  if (saldo >= picking.minimo) return null
  const aberta = colecao(banco, 'requisicoes').some(
    (r) => r.tipoOperacao === 'reposicao' && r.produtoId === produtoId && mesmoEndereco(r.destinoCodigo, picking.endereco) && REQ_ATIVAS.includes(String(r.status))
  )
  if (aberta) return null
  const alvo = picking.capacidade || picking.minimo * 2
  const pulmoes = saldosDoProdutoPorEndereco(banco, produtoId)
    .filter((s) => !mesmoEndereco(s.endereco, picking.endereco) && (Number(s.quantidade) || 0) > 0)
    .sort((a, b) => compararEnderecos(String(a.endereco), String(b.endereco)))
  const origem = pulmoes[0]
  if (!origem) return null
  const quantidade = arredQtd(Math.min(Number(origem.quantidade) || 0, Math.max(0, alvo - saldo)))
  if (quantidade <= 0) return null
  return novaRequisicao(
    banco,
    {
      tipoOperacao: 'reposicao',
      prioridade: 2,
      produtoId,
      produtoNome: produto?.nomeVenda ?? null,
      produtoSku: produto?.sku ?? null,
      origemCodigo: String(origem.endereco),
      destinoCodigo: picking.endereco,
      quantidade,
      observacao: `Reposição automática: ${picking.endereco} ficou com ${saldo} (mínimo ${picking.minimo}).`,
    },
    'Picking abaixo do mínimo.'
  )
}

/** Falta na separação: o endereço não recebe novas separações até ser contado. */
export function bloquearAteContagem(banco: Banco, produtoId: string, endereco: string) {
  const s = saldos(banco).find((x) => x.produtoId === produtoId && mesmoEndereco(x.endereco, endereco))
  if (s) s.bloqueadoAteContagem = true
}

/** Contagem de um endereço (falta na separação ou pedido do supervisor). */
export function criarInventarioEndereco(banco: Banco, produtoId: string, endereco: string, motivo: string): Registro {
  const produto = colecao(banco, 'produtos').find((p) => p.id === produtoId)
  const aberta = colecao(banco, 'requisicoes').find(
    (r) => r.tipoOperacao === 'inventario' && r.produtoId === produtoId && mesmoEndereco(r.origemCodigo, endereco) && REQ_ATIVAS.includes(String(r.status))
  )
  if (aberta) return aberta
  return novaRequisicao(
    banco,
    {
      tipoOperacao: 'inventario',
      prioridade: 1,
      produtoId,
      produtoNome: produto?.nomeVenda ?? null,
      produtoSku: produto?.sku ?? null,
      origemCodigo: endereco,
      destinoCodigo: null,
      // Contagem às cegas: a quantidade esperada não vai na ordem.
      quantidade: null,
      contagemCega: true,
      observacao: motivo,
    },
    motivo
  )
}

/** Devolve ao endereço o que já tinha saído dele (separação cancelada). */
export function criarDevolucaoAoEndereco(banco: Banco, r: Registro, motivo: string): Registro | null {
  const qtd = Number(r.baixaEndereco) || 0
  if (qtd <= 0 || !r.origemCodigo) return null
  return novaRequisicao(
    banco,
    {
      tipoOperacao: 'armazenagem',
      prioridade: 2,
      produtoId: r.produtoId,
      produtoNome: r.produtoNome ?? null,
      produtoSku: r.produtoSku ?? null,
      origemCodigo: null,
      destinoCodigo: r.origemCodigo,
      quantidade: qtd,
      observacao: `Devolver ao endereço ${r.origemCodigo}: ${motivo}`,
      voltaDeSeparacaoId: r.id,
    },
    motivo
  )
}

/** Requisição concluída: guardar/mover/repor mexem nos saldos; inventário define o saldo. */
export function aoConcluirRequisicaoEndereco(banco: Banco, r: Registro, usuario: Registro) {
  const produtoId = r.produtoId ? String(r.produtoId) : ''
  if (!produtoId) return
  const qtd = Number(r.qtdExecutada) || 0
  const ref = `Requisição nº ${r.numero}`
  if (r.tipoOperacao === 'inventario' && r.origemCodigo) {
    definirSaldo(banco, produtoId, String(r.origemCodigo), qtd, `Inventário do endereço (${ref})`, usuario, String(r.id))
    const s = saldos(banco).find((x) => x.produtoId === produtoId && mesmoEndereco(x.endereco, r.origemCodigo))
    if (s) s.bloqueadoAteContagem = false
    talvezRepor(banco, produtoId, String(r.origemCodigo))
    return
  }
  if (!['reposicao', 'movimentacao', 'armazenagem'].includes(String(r.tipoOperacao)) || qtd <= 0) return
  if (r.origemCodigo && r.tipoOperacao !== 'armazenagem') {
    moverSaldo(banco, produtoId, String(r.origemCodigo), -qtd, `Saída para ${r.destinoCodigo ?? 'outro local'} (${ref})`, usuario, String(r.id))
  }
  if (r.destinoCodigo) {
    moverSaldo(banco, produtoId, String(r.destinoCodigo), qtd, `Entrada de ${r.origemCodigo ?? 'sem endereço'} (${ref})`, usuario, String(r.id))
  }
}

// ─── Rotas ───────────────────────────────────────────────────────────────────

function linhaDoProduto(banco: Banco, p: Registro) {
  const produtoId = String(p.id)
  const config = configEnderecos(p)
  const lancados = saldosDoProdutoPorEndereco(banco, produtoId)
  const codigos = [...new Set([...config.map((c) => c.endereco.toUpperCase()), ...lancados.map((s) => String(s.endereco).toUpperCase())])].sort(compararEnderecos)
  const enderecos = codigos.map((codigo) => {
    const c = config.find((x) => mesmoEndereco(x.endereco, codigo))
    const s = lancados.find((x) => mesmoEndereco(x.endereco, codigo))
    return {
      endereco: codigo,
      bloqueadoAteContagem: !!s?.bloqueadoAteContagem,
      tipo: c?.tipo ?? null,
      minimo: c?.minimo ?? 0,
      capacidade: c?.capacidade ?? 0,
      noCadastro: !!c,
      quantidade: saldoNoEndereco(banco, produtoId, codigo),
      reservado: reservadoNoEndereco(banco, produtoId, codigo),
    }
  })
  const fisico = Number(p.estoque) || 0
  const enderecado = arredQtd(enderecos.reduce((s, e) => s + e.quantidade, 0))
  const expedicao = emExpedicao(banco, produtoId)
  return {
    produtoId,
    produtoNome: String(p.nomeVenda ?? p.descricao ?? ''),
    sku: (p.sku as string) ?? null,
    unidade: String(p.unidade ?? 'UN'),
    estoque: fisico,
    controlaEndereco: lancados.length > 0,
    enderecado,
    emExpedicao: expedicao,
    semEndereco: arredQtd(fisico - enderecado - expedicao),
    enderecos,
  }
}

export type LinhaSaldoProduto = ReturnType<typeof linhaDoProduto>

function enderecoValido(banco: Banco, produto: Registro, endereco: string): boolean {
  if (configEnderecos(produto).some((c) => mesmoEndereco(c.endereco, endereco))) return true
  return colecao(banco, 'enderecosWms').some((a) => mesmoEndereco(a.codigoCompleto, endereco))
}

export function tratarEstoqueEnderecos(
  banco: Banco,
  metodo: string,
  segmentos: string[],
  params: URLSearchParams,
  corpo: Record<string, unknown>,
  usuario: Registro
): Resposta {
  const [, id] = segmentos
  if (metodo === 'GET' && !id) {
    const termo = normalizarCodigo(params.get('q') ?? '')
    const produtoId = params.get('produtoId')
    let produtos = colecao(banco, 'produtos').filter((p) => p.controlaEstoque !== false && p.ativo !== false)
    if (produtoId) produtos = produtos.filter((p) => p.id === produtoId)
    const linhas = produtos
      .map((p) => linhaDoProduto(banco, p))
      .filter(
        (l) =>
          !termo ||
          normalizarCodigo(l.produtoNome).includes(termo) ||
          normalizarCodigo(l.sku ?? '').includes(termo) ||
          l.enderecos.some((e) => normalizarCodigo(e.endereco).includes(termo))
      )
      .sort((a, b) => a.produtoNome.localeCompare(b.produtoNome, 'pt-BR'))
    return { corpo: { linhas } }
  }
  if (metodo === 'GET' && id === 'movimentos') {
    const produtoId = params.get('produtoId')
    const movimentos = colecao(banco, 'movimentosEndereco')
      .filter((m) => !produtoId || m.produtoId === produtoId)
      .sort((a, b) => String(b.em).localeCompare(String(a.em)))
      .slice(0, 200)
    return { corpo: { movimentos } }
  }
  if (metodo === 'POST' && id === 'ajuste') {
    const produto = colecao(banco, 'produtos').find((p) => p.id === corpo.produtoId)
    if (!produto) throw new ErroEndereco('Escolha o produto.', 404)
    const endereco = String(corpo.endereco ?? '').trim().toUpperCase()
    if (!endereco) throw new ErroEndereco('Informe o endereço.')
    if (!enderecoValido(banco, produto, endereco)) {
      throw new ErroEndereco(`O endereço ${endereco} não existe em Endereços WMS nem no cadastro do produto.`)
    }
    const quantidade = Number(String(corpo.quantidade ?? '').replace(',', '.'))
    if (!Number.isFinite(quantidade) || quantidade < 0) throw new ErroEndereco('Informe a quantidade contada (zero ou mais).')
    const motivo = String(corpo.motivo ?? '').trim()
    if (!motivo) throw new ErroEndereco('Informe o motivo do ajuste (ex.: inventário, guarda inicial).')
    const linha = linhaDoProduto(banco, produto)
    const atual = saldoNoEndereco(banco, String(produto.id), endereco)
    const depois = arredQtd(linha.enderecado - atual + quantidade)
    const limite = arredQtd(linha.estoque - linha.emExpedicao)
    if (depois > limite + 1e-9) {
      throw new ErroEndereco(
        `Os endereços somariam ${depois} ${linha.unidade}, mais que o estoque físico disponível (${limite}). Confira a contagem ou dê entrada na nota antes.`,
        409
      )
    }
    definirSaldo(banco, String(produto.id), endereco, arredQtd(quantidade), motivo, usuario)
    talvezRepor(banco, String(produto.id), endereco)
    return { corpo: { linha: linhaDoProduto(banco, produto) } }
  }
  throw new ErroEndereco('Rota de saldo por endereço não encontrada.', 404)
}
