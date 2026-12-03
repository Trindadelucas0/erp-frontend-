/**
 * Missões de separação na API local (convocação ativa). Ver lib/missoes-separacao.ts.
 *
 * Rotas:
 *   GET  /missoes-separacao/minha?disponivel=1        → minha missão, fila, meu dia (marca presença)
 *   POST /missoes-separacao/disponibilidade           → { disponivel }
 *   POST /missoes-separacao/:id/{aceitar|recusar|pausar|retomar|bipar|concluir}
 *   GET  /missoes-separacao/indicadores?de=&ate=      → por operador, equipe e missões ativas
 *   GET  /missoes-separacao/metas | PUT (supervisor)  → metas de tempo e prazo de aceite
 */
import {
  BLOQUEIO_APOS_RECUSA_MS,
  METAS_PADRAO,
  MISSAO_ATIVA,
  MISSAO_COM_OPERADOR,
  PRESENCA_VALIDA_MS,
  calcularIndicadores,
  compararEnderecos,
  metaDaMissaoSeg,
  tempoLiquidoSeg,
  validarMetas,
  type MetasSeparacao,
  type MissaoRegistro,
  type StatusMissao,
} from '@/lib/missoes-separacao'
import { hojeLocal } from '@/lib/logistica'
import { colecao, novoId, proximoNumero, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { ErroLogistica, aoConcluirSeparacao, biparRequisicao, eventoRequisicao, situacaoDosColaboradores } from '@/lib/servidor/logistica'

type Resposta = { corpo: unknown; status?: number }

const REQ_ATIVAS = ['pendente', 'disponivel', 'atribuida', 'em_execucao', 'pausada']

// ─── Presença no coletor (memória do servidor) ───────────────────────────────

const presenca: Map<string, number> = ((globalThis as { __presencaSeparacao?: Map<string, number> }).__presencaSeparacao ??= new Map())

export function marcarPresenca(pessoaId: string, agora = Date.now()) {
  presenca.set(pessoaId, agora)
}

export function tirarPresenca(pessoaId: string) {
  presenca.delete(pessoaId)
}

export function estaPresente(pessoaId: string, agora = Date.now()): boolean {
  const visto = presenca.get(pessoaId)
  return visto != null && agora - visto <= PRESENCA_VALIDA_MS
}

// ─── Metas ───────────────────────────────────────────────────────────────────

export function metasDe(banco: Banco): MetasSeparacao {
  const gravadas = (banco.metasSeparacao ?? {}) as Partial<MetasSeparacao>
  const r = validarMetas(gravadas)
  return 'metas' in r ? r.metas : { ...METAS_PADRAO }
}

// ─── Missões ─────────────────────────────────────────────────────────────────

const missoes = (banco: Banco) => colecao(banco, 'missoesSeparacao') as unknown as MissaoRegistro[]
const agoraIso = (agora: Date) => agora.toISOString()

function requisicoesDa(banco: Banco, m: MissaoRegistro): Registro[] {
  const todas = colecao(banco, 'requisicoes')
  return m.requisicaoIds.map((id) => todas.find((r) => r.id === id)).filter((r): r is Registro => !!r)
}

/** Itens que ainda contam (não cancelados), na ordem do caminho. */
function itensDa(banco: Banco, m: MissaoRegistro): Registro[] {
  return requisicoesDa(banco, m)
    .filter((r) => r.status !== 'cancelada')
    .sort((a, b) => compararEnderecos(a.origemCodigo as string, b.origemCodigo as string) || (Number(a.numero) || 0) - (Number(b.numero) || 0))
}

const itemCompleto = (r: Registro) => (Number(r.qtdExecutada) || 0) >= (Number(r.quantidade) || 0) && (!r.origemCodigo || !!r.conferidoOrigemEm)

export function missaoDaRequisicao(banco: Banco, r: Registro): MissaoRegistro | undefined {
  return r.missaoId ? missoes(banco).find((m) => m.id === r.missaoId) : undefined
}

/** Cria a missão de cada pedido com separação ativa que ainda não tem (pedidos novos e antigos). */
export function garantirMissoes(banco: Banco, agora = new Date()): number {
  const soltas = colecao(banco, 'requisicoes').filter(
    (r) => r.tipoOperacao === 'separacao' && !r.missaoId && REQ_ATIVAS.includes(String(r.status))
  )
  if (!soltas.length) return 0
  const grupos = new Map<string, Registro[]>()
  for (const r of soltas) {
    const chave = String(r.pedidoVendaId ?? r.id)
    grupos.set(chave, [...(grupos.get(chave) ?? []), r])
  }
  const lista = missoes(banco)
  for (const reqs of grupos.values()) {
    const primeira = reqs[0]
    // Ordem antiga já em andamento com alguém: a missão nasce com essa pessoa.
    const andando = reqs.find((r) => ['em_execucao', 'pausada'].includes(String(r.status)) && r.responsavelId)
    const m: MissaoRegistro = {
      id: novoId(),
      numero: proximoNumero(banco, 'missoesSeparacao', lista as unknown as Registro[]),
      status: andando ? (reqs.every((r) => r.status === 'pausada') ? 'pausada' : 'em_execucao') : 'aguardando',
      pedidoVendaId: (primeira.pedidoVendaId as string) ?? null,
      pedidoVendaNumero: (primeira.pedidoVendaNumero as number) ?? null,
      clienteNome: (primeira.clienteNome as string) ?? null,
      modalidade: (primeira.modalidade as string) ?? null,
      prioridade: Math.min(...reqs.map((r) => Number(r.prioridade) || 3)),
      requisicaoIds: reqs.map((r) => String(r.id)),
      responsavelId: andando ? String(andando.responsavelId) : null,
      responsavelNome: andando ? String(andando.responsavelNome ?? '') : null,
      convocadaEm: andando ? String(andando.iniciadoEm ?? andando.createdAt) : null,
      prazoAceiteEm: null,
      aceitaEm: andando ? String(andando.iniciadoEm ?? agoraIso(agora)) : null,
      concluidaEm: null,
      pausas: [],
      recusas: [],
      erros: [],
      leiturasCertas: 0,
      createdAt: String(reqs.map((r) => String(r.createdAt ?? '')).sort()[0] || agoraIso(agora)),
      updatedAt: agoraIso(agora),
    }
    for (const r of reqs) {
      r.missaoId = m.id
      r.missaoNumero = m.numero
      // Atribuída no modelo antigo, sem começar: volta para a fila e vai pela convocação.
      if (!andando && r.responsavelId) {
        r.responsavelId = null
        r.responsavelNome = null
        eventoRequisicao(r, 'missao', 'disponivel', null, `Agrupada na missão nº ${m.numero}.`)
      }
    }
    lista.push(m)
  }
  return grupos.size
}

/** Missão sem itens válidos (todos cancelados) é encerrada. */
function sincronizar(banco: Banco, m: MissaoRegistro, agora: Date) {
  if (!MISSAO_ATIVA.includes(m.status)) return
  if (!itensDa(banco, m).length) {
    m.status = 'cancelada'
    m.canceladaEm = agoraIso(agora)
    m.updatedAt = m.canceladaEm
  }
}

function devolverAFila(banco: Banco, m: MissaoRegistro, motivo: string, automatica: boolean, agora: Date, usuario: Registro | null) {
  if (m.responsavelId) {
    m.recusas.push({ pessoaId: m.responsavelId, pessoaNome: m.responsavelNome ?? '', motivo, em: agoraIso(agora), automatica })
  }
  for (const r of itensDa(banco, m)) {
    if (!['pendente', 'disponivel', 'atribuida'].includes(String(r.status))) continue
    r.responsavelId = null
    r.responsavelNome = null
    eventoRequisicao(r, automatica ? 'convocacao_expirada' : 'recusar', 'disponivel', usuario, motivo)
  }
  m.status = 'aguardando'
  m.responsavelId = null
  m.responsavelNome = null
  m.convocadaEm = null
  m.prazoAceiteEm = null
  m.updatedAt = agoraIso(agora)
}

function convocar(banco: Banco, m: MissaoRegistro, pessoa: { id: string; nome: string }, agora: Date) {
  const metas = metasDe(banco)
  m.status = 'convocada'
  m.responsavelId = pessoa.id
  m.responsavelNome = pessoa.nome
  m.convocadaEm = agoraIso(agora)
  m.prazoAceiteEm = new Date(agora.getTime() + metas.prazoAceiteSeg * 1000).toISOString()
  m.updatedAt = m.convocadaEm
  for (const r of itensDa(banco, m)) {
    r.responsavelId = pessoa.id
    r.responsavelNome = pessoa.nome
    eventoRequisicao(r, 'convocar', 'atribuida', null, `Missão nº ${m.numero} convocada para ${pessoa.nome} (disponível no coletor).`)
  }
}

/**
 * Convocação ativa: expira as convocações sem aceite e entrega cada missão da fila (por
 * prioridade e chegada) a quem está disponível no coletor, com a função Separação e livre.
 * Quem está parado há mais tempo recebe primeiro. Devolve quantas foram convocadas.
 */
export function distribuirMissoes(banco: Banco, agora = new Date()): number {
  garantirMissoes(banco, agora)
  const lista = missoes(banco)
  for (const m of lista) {
    sincronizar(banco, m, agora)
    if (m.status === 'convocada' && m.prazoAceiteEm && new Date(m.prazoAceiteEm).getTime() <= agora.getTime()) {
      devolverAFila(banco, m, 'Não aceitou dentro do prazo.', true, agora, null)
    }
  }
  const fila = lista
    .filter((m) => m.status === 'aguardando')
    .sort((a, b) => a.prioridade - b.prioridade || String(a.createdAt).localeCompare(String(b.createdAt)))
  if (!fila.length) return 0
  const ocupados = new Set(lista.filter((m) => MISSAO_COM_OPERADOR.includes(m.status)).map((m) => m.responsavelId))
  const ultimaConclusao = (id: string) =>
    lista
      .filter((m) => m.responsavelId === id && m.concluidaEm)
      .map((m) => String(m.concluidaEm))
      .sort()
      .at(-1) ?? ''
  const livres = situacaoDosColaboradores(banco, 'separacao')
    .filter((c) => c.noTurno && estaPresente(c.id, agora.getTime()) && !ocupados.has(c.id))
    .sort((a, b) => ultimaConclusao(a.id).localeCompare(ultimaConclusao(b.id)))
  let convocadas = 0
  for (const m of fila) {
    const i = livres.findIndex(
      (p) => !m.recusas.some((r) => r.pessoaId === p.id && agora.getTime() - new Date(r.em).getTime() < BLOQUEIO_APOS_RECUSA_MS)
    )
    if (i < 0) continue
    const [pessoa] = livres.splice(i, 1)
    convocar(banco, m, pessoa, agora)
    convocadas++
  }
  return convocadas
}

// ─── Visão da missão para o coletor ──────────────────────────────────────────

export function missaoParaTela(banco: Banco, m: MissaoRegistro, agora = new Date()) {
  const itens = itensDa(banco, m)
  const produtos = colecao(banco, 'produtos')
  const linhas = itens.map((r) => {
    const produto = produtos.find((p) => p.id === r.produtoId)
    return {
      requisicaoId: String(r.id),
      numero: Number(r.numero) || 0,
      produtoNome: String(r.produtoNome ?? produto?.nomeVenda ?? 'Produto'),
      produtoSku: (r.produtoSku as string) ?? null,
      produtoCodigoBarras: (produto?.codigoBarras as string) ?? null,
      unidade: String(produto?.unidade ?? 'UN'),
      endereco: (r.origemCodigo as string) ?? null,
      enderecoConferido: !!r.conferidoOrigemEm,
      quantidade: Number(r.quantidade) || 0,
      separada: Number(r.qtdExecutada) || 0,
      completo: itemCompleto(r),
    }
  })
  const unidades = linhas.reduce((s, l) => s + l.quantidade, 0)
  const metaSeg = metaDaMissaoSeg(metasDe(banco), linhas.length, unidades)
  const pausaAberta = m.pausas.find((p) => !p.fim) ?? null
  return {
    id: m.id,
    numero: m.numero,
    status: m.status,
    pedidoVendaNumero: m.pedidoVendaNumero,
    clienteNome: m.clienteNome,
    modalidade: m.modalidade,
    prioridade: m.prioridade,
    responsavelId: m.responsavelId,
    responsavelNome: m.responsavelNome,
    convocadaEm: m.convocadaEm,
    prazoAceiteEm: m.prazoAceiteEm,
    aceitaEm: m.aceitaEm,
    concluidaEm: m.concluidaEm,
    pausas: m.pausas,
    pausaAberta,
    metaSeg,
    tempoLiquidoSeg: tempoLiquidoSeg(m, agora),
    itens: linhas,
    itemAtualId: linhas.find((l) => !l.completo)?.requisicaoId ?? null,
    totalItens: linhas.length,
    itensCompletos: linhas.filter((l) => l.completo).length,
    unidades,
    unidadesSeparadas: linhas.reduce((s, l) => s + Math.min(l.separada, l.quantidade), 0),
    erros: m.erros.length,
    leiturasCertas: m.leiturasCertas,
    agora: agoraIso(agora),
  }
}

export type MissaoTela = ReturnType<typeof missaoParaTela>

// ─── Ações do operador ───────────────────────────────────────────────────────

function acharMissao(banco: Banco, id: string): MissaoRegistro {
  const m = missoes(banco).find((x) => x.id === id)
  if (!m) throw new ErroLogistica('Missão não encontrada.', 404)
  return m
}

function exigirDono(m: MissaoRegistro, usuario: Registro) {
  if (m.responsavelId !== usuario.id) {
    throw new ErroLogistica(`Esta missão está com ${m.responsavelNome ?? 'outra pessoa'}.`, 403)
  }
}

function minhaMissao(banco: Banco, usuarioId: string) {
  return missoes(banco).find((m) => m.responsavelId === usuarioId && MISSAO_COM_OPERADOR.includes(m.status))
}

function texto(v: unknown) {
  return String(v ?? '').trim()
}

function acaoDaMissao(banco: Banco, m: MissaoRegistro, acao: string, corpo: Record<string, unknown>, usuario: Registro, agora: Date): Resposta {
  const iso = agoraIso(agora)
  switch (acao) {
    case 'aceitar': {
      exigirDono(m, usuario)
      if (m.status !== 'convocada') throw new ErroLogistica('Esta missão não está aguardando o seu aceite.', 409)
      m.status = 'em_execucao'
      m.aceitaEm = iso
      for (const r of itensDa(banco, m)) {
        if (!['pendente', 'disponivel', 'atribuida'].includes(String(r.status))) continue
        r.iniciadoEm = iso
        eventoRequisicao(r, 'iniciar', 'em_execucao', usuario, `Missão nº ${m.numero} aceita.`)
      }
      break
    }
    case 'recusar': {
      exigirDono(m, usuario)
      if (m.status !== 'convocada') throw new ErroLogistica('Só recusa a missão antes de aceitar.', 409)
      const motivo = texto(corpo.motivo)
      if (!motivo) throw new ErroLogistica('Escolha o motivo da recusa.')
      devolverAFila(banco, m, motivo, false, agora, usuario)
      distribuirMissoes(banco, agora)
      return { corpo: { missao: null, recusada: true } }
    }
    case 'pausar': {
      exigirDono(m, usuario)
      if (m.status !== 'em_execucao') throw new ErroLogistica('Só pausa a missão em execução.', 409)
      const motivo = texto(corpo.motivo)
      if (!motivo) throw new ErroLogistica('Escolha o motivo da pausa.')
      m.status = 'pausada'
      m.pausas.push({ inicio: iso, fim: null, motivo, observacao: texto(corpo.observacao) || null })
      for (const r of itensDa(banco, m)) {
        if (r.status !== 'em_execucao') continue
        r.pausadoEm = iso
        eventoRequisicao(r, 'pausar', 'pausada', usuario, motivo)
      }
      break
    }
    case 'retomar': {
      exigirDono(m, usuario)
      if (m.status !== 'pausada') throw new ErroLogistica('Só retoma a missão pausada.', 409)
      m.status = 'em_execucao'
      const aberta = m.pausas.find((p) => !p.fim)
      if (aberta) aberta.fim = iso
      for (const r of itensDa(banco, m)) {
        if (r.status !== 'pausada') continue
        r.pausadoEm = null
        eventoRequisicao(r, 'retomar', 'em_execucao', usuario)
      }
      break
    }
    case 'bipar': {
      exigirDono(m, usuario)
      if (m.status !== 'em_execucao') throw new ErroLogistica(m.status === 'pausada' ? 'Missão pausada: retome para continuar.' : 'Aceite a missão antes de bipar.', 409)
      const valor = texto(corpo.valor)
      if (!valor) throw new ErroLogistica('Bipe ou digite um código.')
      const itens = itensDa(banco, m)
      const pedido = texto(corpo.requisicaoId)
      const alvo = (pedido && itens.find((r) => r.id === pedido && !itemCompleto(r))) || itens.find((r) => !itemCompleto(r))
      if (!alvo) throw new ErroLogistica('Todos os itens já foram separados. Conclua a missão.', 409)
      try {
        biparRequisicao(banco, alvo, valor, usuario)
        m.leiturasCertas = (Number(m.leiturasCertas) || 0) + 1
      } catch (e) {
        if (!(e instanceof ErroLogistica)) throw e
        const tipo = e.message.startsWith('ENDEREÇO INCORRETO') ? 'endereco' : e.message.startsWith('PRODUTO INCORRETO') ? 'produto' : e.message.includes('já está completa') ? 'quantidade' : null
        if (!tipo) throw e
        // O erro de leitura fica gravado (indicador de precisão): responde sem desfazer.
        m.erros.push({ em: iso, tipo, valor, requisicaoId: String(alvo.id) })
        m.updatedAt = iso
        return { corpo: { mensagem: e.message, missao: missaoParaTela(banco, m, agora) }, status: 409 }
      }
      break
    }
    case 'concluir': {
      exigirDono(m, usuario)
      if (m.status !== 'em_execucao') throw new ErroLogistica('Só conclui a missão em execução.', 409)
      const itens = itensDa(banco, m)
      const faltando = itens.filter((r) => !itemCompleto(r))
      if (faltando.length) {
        throw new ErroLogistica(`Faltam ${faltando.length} item(ns) para separar: ${faltando.map((r) => r.produtoNome).join(', ')}.`, 409)
      }
      for (const r of itens) {
        if (r.status === 'concluida') continue
        r.concluidoEm = iso
        eventoRequisicao(r, 'concluir', 'concluida', usuario, `Missão nº ${m.numero} concluída.`)
      }
      if (itens.length) aoConcluirSeparacao(banco, itens[itens.length - 1], usuario)
      const unidades = itens.reduce((s, r) => s + (Number(r.quantidade) || 0), 0)
      m.status = 'concluida'
      m.concluidaEm = iso
      m.itens = itens.length
      m.unidades = unidades
      m.metaSeg = metaDaMissaoSeg(metasDe(banco), itens.length, unidades)
      m.tempoLiquidoSeg = tempoLiquidoSeg(m, agora)
      m.noPrazo = m.tempoLiquidoSeg != null ? m.tempoLiquidoSeg <= m.metaSeg : null
      m.updatedAt = iso
      const resumo = missaoParaTela(banco, m, agora)
      distribuirMissoes(banco, agora)
      return { corpo: { missao: null, concluida: resumo } }
    }
    default:
      throw new ErroLogistica('Ação da missão não suportada.', 400)
  }
  m.updatedAt = iso
  return { corpo: { missao: missaoParaTela(banco, m, agora) } }
}

// ─── Rotas ───────────────────────────────────────────────────────────────────

function periodo(params: URLSearchParams, hoje: string) {
  const de = /^\d{4}-\d{2}-\d{2}$/.test(params.get('de') ?? '') ? String(params.get('de')) : hoje
  const ate = /^\d{4}-\d{2}-\d{2}$/.test(params.get('ate') ?? '') ? String(params.get('ate')) : hoje
  return de <= ate ? { de, ate } : { de: ate, ate: de }
}

export function tratarMissoesSeparacao(
  banco: Banco,
  metodo: string,
  segmentos: string[],
  params: URLSearchParams,
  corpo: Record<string, unknown>,
  usuario: Registro,
  acesso: { supervisor: boolean; verEquipe: boolean },
  agora = new Date()
): Resposta {
  const podeSupervisionar = acesso.supervisor
  const podeVerEquipe = acesso.verEquipe || acesso.supervisor
  const [, id, acao] = segmentos
  const usuarioId = String(usuario.id)
  const hoje = hojeLocal(agora)

  if (metodo === 'GET' && id === 'minha') {
    const operadores = situacaoDosColaboradores(banco, 'separacao')
    const euOperador = operadores.find((c) => c.id === usuarioId)
    if (params.get('disponivel') === '1' && euOperador) marcarPresenca(usuarioId, agora.getTime())
    distribuirMissoes(banco, agora)
    const m = minhaMissao(banco, usuarioId)
    return {
      corpo: {
        operador: !!euOperador,
        noTurno: euOperador?.noTurno ?? false,
        disponivel: estaPresente(usuarioId, agora.getTime()),
        missao: m ? missaoParaTela(banco, m, agora) : null,
        fila: missoes(banco).filter((x) => x.status === 'aguardando').length,
        meuDia: calcularIndicadores(missoes(banco), { de: hoje, ate: hoje }, usuarioId),
        metas: metasDe(banco),
      },
    }
  }

  if (metodo === 'POST' && id === 'disponibilidade') {
    if (corpo.disponivel === true) {
      if (!situacaoDosColaboradores(banco, 'separacao').some((c) => c.id === usuarioId)) {
        throw new ErroLogistica('Seu cargo não tem a função "Separação de pedidos". Peça ao gestor para incluir em Pessoas › Cargos.', 403)
      }
      marcarPresenca(usuarioId, agora.getTime())
      distribuirMissoes(banco, agora)
    } else {
      tirarPresenca(usuarioId)
      const m = minhaMissao(banco, usuarioId)
      if (m?.status === 'convocada') devolverAFila(banco, m, 'Ficou indisponível.', true, agora, usuario)
      distribuirMissoes(banco, agora)
    }
    const m = minhaMissao(banco, usuarioId)
    return { corpo: { disponivel: estaPresente(usuarioId, agora.getTime()), missao: m ? missaoParaTela(banco, m, agora) : null } }
  }

  if (id === 'metas') {
    if (metodo === 'GET') return { corpo: { metas: metasDe(banco) } }
    if (metodo !== 'PUT' && metodo !== 'PATCH') throw new ErroLogistica('Ação não suportada.', 405)
    if (!podeSupervisionar) throw new ErroLogistica('Só o supervisor da separação muda as metas.', 403)
    const r = validarMetas(corpo as Partial<MetasSeparacao>)
    if ('erro' in r) throw new ErroLogistica(r.erro)
    banco.metasSeparacao = r.metas
    return { corpo: { metas: r.metas } }
  }

  if (metodo === 'GET' && id === 'indicadores') {
    distribuirMissoes(banco, agora)
    const p = periodo(params, hoje)
    const lista = missoes(banco)
    const pessoas = situacaoDosColaboradores(banco, 'separacao')
    // Também quem já executou no período e mudou de cargo.
    const nomes = new Map(pessoas.map((x) => [x.id, x.nome]))
    for (const m of lista) if (m.responsavelId && !nomes.has(m.responsavelId)) nomes.set(m.responsavelId, m.responsavelNome ?? '')
    const visiveis = [...nomes.entries()].filter(([pid]) => podeVerEquipe || pid === usuarioId)
    const comMissao = MISSAO_COM_OPERADOR as readonly StatusMissao[]
    return {
      corpo: {
        periodo: p,
        supervisor: podeSupervisionar,
        operadores: visiveis
          .map(([pid, nome]) => {
            const situacao = pessoas.find((x) => x.id === pid)
            const atual = lista.find((m) => m.responsavelId === pid && comMissao.includes(m.status))
            return {
              pessoaId: pid,
              nome,
              disponivel: estaPresente(pid, agora.getTime()),
              noTurno: situacao?.noTurno ?? false,
              missaoAtual: atual ? { numero: atual.numero, status: atual.status } : null,
              ...calcularIndicadores(lista, p, pid),
            }
          })
          .sort((a, b) => b.itens - a.itens || a.nome.localeCompare(b.nome, 'pt-BR')),
        equipe: podeVerEquipe ? calcularIndicadores(lista, p) : null,
        ativas: podeSupervisionar
          ? lista
              .filter((m) => MISSAO_ATIVA.includes(m.status))
              .sort((a, b) => a.prioridade - b.prioridade || String(a.createdAt).localeCompare(String(b.createdAt)))
              .map((m) => missaoParaTela(banco, m, agora))
          : [],
        metas: metasDe(banco),
      },
    }
  }

  if (metodo === 'POST' && id && acao) {
    return acaoDaMissao(banco, acharMissao(banco, id), acao, corpo, usuario, agora)
  }

  throw new ErroLogistica('Rota de missões não encontrada.', 404)
}
