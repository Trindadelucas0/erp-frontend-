/**
 * Contratação pelo link do contratado e aprovação de acesso pelo administrador.
 *
 *   Com login (tela Contratação):
 *     POST /admissoes/gerar-link             → { cpf, cargoId, ... } cria a admissão e o link
 *     POST /admissoes                        → recusado: toda admissão começa pelo link
 *     POST /admissoes/:id/novo-link          → gera outro link (o anterior deixa de valer)
 *     POST /admissoes/:id/devolver           → { motivo } volta para o contratado corrigir
 *     GET  /admissoes/:id/arquivos/:arquivo  → arquivo anexado (base64)
 *     PUT  /admissoes/:id                    → protegido: o RH não sobrescreve o que o contratado preenche
 *   Com login (só Administrador — tela Aprovações pendentes):
 *     GET  /aprovacoes-pendentes             → acessos aguardando aprovação
 *     POST /aprovacoes-pendentes/:id/aprovar → libera o acesso do funcionário
 *     POST /aprovacoes-pendentes/:id/recusar → { motivo } mantém sem acesso
 *   Sem login (página do contratado, /admissao/<token>), sempre com o CPF no cabeçalho x-cpf:
 *     GET    /portal-contratado/:token
 *     GET    /portal-contratado/:token/bancos          → lista de bancos (campo "Banco")
 *     PUT    /portal-contratado/:token                 → dados pessoais
 *     POST   /portal-contratado/:token/documentos      → { chave, nome, tipo, base64 }
 *     DELETE /portal-contratado/:token/documentos/:id
 *     POST   /portal-contratado/:token/senha           → { senha }
 *     POST   /portal-contratado/:token/enviar          → envia para o RH conferir
 */
import { promises as fs } from 'fs'
import path from 'path'
import { randomBytes } from 'crypto'
import {
  CAMPOS_DO_CONTRATADO,
  CAMPOS_DO_RH,
  DIAS_VALIDADE_LINK,
  DOCUMENTOS_ADMISSAO,
  DOCUMENTOS_DA_EMPRESA,
  TAMANHO_MAXIMO_IMAGEM,
  TAMANHO_MAXIMO_PDF,
  TIPOS_ARQUIVO_ACEITOS,
  documentoExigido,
  normalizarDocumentos,
  novaAdmissao,
  pendenciasDoContratado,
  type Admissao,
  type ArquivoDocumento,
  type DocumentoAdmissao,
} from '@/lib/rh/admissao'
import { validarCpf } from '@/lib/documentos'
import { tratarIntegracoes } from '@/lib/servidor/integracoes'
import { alterarBanco, colecao, hashSenha, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'

type Resposta = { corpo: unknown; status?: number }
type AdmissaoBanco = Registro & Admissao & { senhaHash?: string | null }

function falha(mensagem: string, status = 400): Resposta {
  return { corpo: { mensagem }, status }
}

const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
const DIRETORIO_ARQUIVOS = path.join(process.cwd(), 'dados', 'admissoes')
const ABERTAS = new Set(['aguardando_contratado', 'em_conferencia', 'em_andamento'])

/** Campos que nunca entram pelo CRUD genérico (só pelos fluxos deste arquivo). */
const CAMPOS_PROTEGIDOS = ['linkToken', 'linkExpiraEm', 'linkGeradoPor', 'senhaHash', 'enviadaEm', 'devolucao', 'funcionarioId', 'concluidaEm', 'temSenha']

/** Admissões antigas: a lista passa para a versão atual, sem perder o que foi anexado. */
const documentosCompletos = (atuais: DocumentoAdmissao[] | undefined): DocumentoAdmissao[] => normalizarDocumentos(atuais)

function linkValido(adm: AdmissaoBanco): boolean {
  return !!adm.linkToken && !!adm.linkExpiraEm && adm.linkExpiraEm > new Date().toISOString()
}

function novoLink() {
  const expira = new Date(Date.now() + DIAS_VALIDADE_LINK * 86_400_000)
  return { linkToken: randomBytes(24).toString('hex'), linkExpiraEm: expira.toISOString() }
}

function extensao(tipo: string) {
  return tipo === 'application/pdf' ? 'pdf' : tipo === 'image/png' ? 'png' : 'jpg'
}

function caminhoArquivo(admissaoId: string, arquivo: ArquivoDocumento) {
  // Ids gerados por nós (UUID): sem risco de sair da pasta.
  return path.join(DIRETORIO_ARQUIVOS, admissaoId.replace(/[^a-zA-Z0-9-]/g, ''), `${arquivo.id.replace(/[^a-zA-Z0-9-]/g, '')}.${extensao(arquivo.tipo)}`)
}

/** Aprovação de acesso pendente (o RH aprovou a contratação; falta o Administrador). */
export type AprovacaoAcesso = {
  status: 'pendente' | 'aprovado' | 'recusado'
  solicitadoEm: string
  solicitadoPor: string
  observacao: string
  decididoEm?: string
  decididoPor?: string
  motivoRecusa?: string
}

// ─── Rotas com login ─────────────────────────────────────────────────────────

export async function tratarContratacao(
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro,
  ehAdmin: boolean
): Promise<Resposta | null> {
  const [recurso, id, acao, sub] = segmentos
  const quem = String(usuario.nome ?? usuario.id)

  if (recurso === 'aprovacoes-pendentes') return tratarAprovacoes(metodo, id, acao, corpo, quem, ehAdmin)
  if (recurso !== 'admissoes') return null

  if (id === 'gerar-link' && metodo === 'POST') {
    const cpf = digitos(corpo.cpf)
    const cargoId = String(corpo.cargoId ?? '')
    if (!validarCpf(cpf)) return falha('Informe um CPF válido.')
    if (!cargoId) return falha('Escolha o cargo do contratado.')
    let erro = ''
    const criada = await alterarBanco((banco) => {
      if (!colecao(banco, 'cargos').some((c) => c.id === cargoId)) {
        erro = 'Cargo não encontrado.'
        return null
      }
      if (colecao(banco, 'funcionarios').some((f) => digitos(f.cpf) === cpf)) {
        erro = 'Este CPF já está cadastrado como funcionário.'
        return null
      }
      const aberta = colecao(banco, 'admissoes').find((a) => digitos(a.cpf) === cpf && ABERTAS.has(String(a.status)))
      if (aberta) {
        erro = 'Já existe uma admissão em aberto para este CPF. Abra-a na lista para gerar um novo link.'
        return null
      }
      const empresaIds = Array.isArray(corpo.empresaIds) ? (corpo.empresaIds as unknown[]).map(String) : []
      const empresas = colecao(banco, 'empresas').filter((e) => e.active !== false)
      const adm: AdmissaoBanco = {
        ...novaAdmissao(),
        id: novoId(),
        status: 'aguardando_contratado',
        cpf,
        cargoId,
        jornadaId: String(corpo.jornadaId ?? ''),
        dataAdmissao: String(corpo.dataAdmissao ?? ''),
        empresaIds: empresaIds.length ? empresaIds : empresas.length === 1 ? [String(empresas[0].id)] : [],
        observacoes: String(corpo.observacoes ?? ''),
        ...novoLink(),
        linkGeradoPor: quem,
      }
      colecao(banco, 'admissoes').push(adm)
      return adm
    })
    if (!criada) return falha(erro, 409)
    return { corpo: { admissao: semSegredos(criada), token: criada.linkToken }, status: 201 }
  }

  // Toda admissão começa pelo link do contratado: não se cria admissão só pelo RH.
  if (!id && metodo === 'POST') return falha('A admissão começa pelo link do contratado: use “Gerar link para o contratado”.', 409)

  if (id && acao === 'novo-link' && metodo === 'POST') {
    const r = await alterarAdmissao(id, (adm) => {
      if (!['aguardando_contratado', 'em_conferencia'].includes(adm.status)) return 'Só dá para gerar link em admissão aguardando o contratado ou em conferência.'
      Object.assign(adm, novoLink(), { linkGeradoPor: quem })
      return ''
    })
    return 'erro' in r ? falha(r.erro, r.status) : { corpo: { admissao: semSegredos(r.adm), token: r.adm.linkToken } }
  }

  if (id && acao === 'devolver' && metodo === 'POST') {
    const motivo = String(corpo.motivo ?? '').trim()
    if (!motivo) return falha('Escreva o que o contratado precisa corrigir.')
    const r = await alterarAdmissao(id, (adm) => {
      if (adm.status !== 'em_conferencia') return 'Só dá para devolver uma admissão que está para conferir.'
      adm.status = 'aguardando_contratado'
      adm.devolucao = { motivo, por: quem, em: new Date().toISOString() }
      if (!linkValido(adm)) Object.assign(adm, novoLink())
      return ''
    })
    return 'erro' in r ? falha(r.erro, r.status) : { corpo: { admissao: semSegredos(r.adm), token: r.adm.linkToken } }
  }

  if (id && acao === 'arquivos' && sub && metodo === 'GET') {
    const banco = await lerBanco()
    const adm = colecao(banco, 'admissoes').find((a) => a.id === id) as AdmissaoBanco | undefined
    const arquivo = adm?.documentos?.flatMap((d) => d.arquivos ?? []).find((a) => a.id === sub)
    if (!adm || !arquivo) return falha('Arquivo não encontrado.', 404)
    try {
      const conteudo = await fs.readFile(caminhoArquivo(adm.id, arquivo))
      return { corpo: { nome: arquivo.nome, tipo: arquivo.tipo, conteudoBase64: conteudo.toString('base64') } }
    } catch {
      return falha('O arquivo não está mais no servidor.', 404)
    }
  }

  // Edição pelo CRUD genérico: protege os campos do fluxo e o que o contratado preencheu.
  if (id && !acao && (metodo === 'PUT' || metodo === 'PATCH')) {
    const banco = await lerBanco()
    const atual = colecao(banco, 'admissoes').find((a) => a.id === id) as AdmissaoBanco | undefined
    if (!atual) return null
    for (const campo of CAMPOS_PROTEGIDOS) delete corpo[campo]
    if (atual.status === 'concluida') return falha('Admissão aprovada não se altera.', 409)
    if (corpo.status === 'concluida' || (corpo.status && corpo.status !== atual.status && corpo.status !== 'cancelada')) {
      return falha('A situação da admissão muda só pelos botões da tela.', 409)
    }
    if (atual.status === 'aguardando_contratado') {
      // Enquanto o contratado preenche, o RH mexe só no contrato (ou cancela).
      for (const campo of Object.keys(corpo)) {
        if (!(CAMPOS_DO_RH as readonly string[]).includes(campo) && campo !== 'status') delete corpo[campo]
      }
    }
    if (Array.isArray(corpo.documentos)) {
      // Os anexos são do contratado: o RH marca "entregue", mas não apaga arquivo.
      const atuais = documentosCompletos(atual.documentos)
      corpo.documentos = (corpo.documentos as DocumentoAdmissao[]).map((d) => {
        const guardado = atuais.find((x) => x.chave === d.chave)
        return { ...d, arquivos: guardado?.arquivos ?? [] }
      })
    }
    return null
  }

  return null
}

function semSegredos(adm: AdmissaoBanco) {
  const { senhaHash, ...resto } = adm
  return { ...resto, temSenha: !!senhaHash }
}

async function alterarAdmissao(
  id: string,
  mudar: (adm: AdmissaoBanco, banco: Banco) => string
): Promise<{ adm: AdmissaoBanco } | { erro: string; status: number }> {
  let resultado: { adm: AdmissaoBanco } | { erro: string; status: number } = { erro: 'Admissão não encontrada.', status: 404 }
  await alterarBanco((banco) => {
    const adm = colecao(banco, 'admissoes').find((a) => a.id === id) as AdmissaoBanco | undefined
    if (!adm) return
    const erro = mudar(adm, banco)
    resultado = erro ? { erro, status: 409 } : { adm }
  })
  return resultado
}

// ─── Aprovações pendentes (Administrador) ────────────────────────────────────

async function tratarAprovacoes(
  metodo: string,
  funcionarioId: string | undefined,
  acao: string | undefined,
  corpo: Record<string, unknown>,
  quem: string,
  ehAdmin: boolean
): Promise<Resposta> {
  if (!ehAdmin) {
    // A barra lateral pergunta o total para todos; só o Administrador vê e decide.
    if (metodo === 'GET' && funcionarioId === 'resumo') return { corpo: { total: 0 } }
    return falha('Só o Administrador aprova acessos.', 403)
  }
  if (metodo === 'GET') {
    const banco = await lerBanco()
    // Pendente = pedido em aberto e acesso ainda não liberado (o Administrador pode ter liberado em Funcionários).
    const pendentes = colecao(banco, 'funcionarios').filter((f) => {
      const acesso = f.acesso as { habilitado?: boolean; aprovacao?: AprovacaoAcesso } | undefined
      return acesso?.aprovacao?.status === 'pendente' && !acesso.habilitado && !f.dataDesligamento
    })
    if (funcionarioId === 'resumo') return { corpo: { total: pendentes.length } }
    const cargos = colecao(banco, 'cargos')
    const jornadas = colecao(banco, 'jornadas')
    const empresas = colecao(banco, 'empresas')
    const admissoes = colecao(banco, 'admissoes')
    return {
      corpo: {
        aprovacoes: pendentes.map((f) => {
          const aprovacao = (f.acesso as { aprovacao: AprovacaoAcesso }).aprovacao
          const admissao = admissoes.find((a) => a.id === f.admissaoId)
          const cargo = cargos.find((c) => c.id === f.cargoId)
          const jornada = jornadas.find((j) => j.id === f.jornadaId)
          return {
            funcionarioId: f.id,
            nome: f.nome,
            cpf: f.cpf,
            cargo: String(cargo?.nome ?? f.cargo ?? ''),
            cargoAdministrador: !!(cargo?.acesso as { administrador?: boolean } | undefined)?.administrador,
            jornada: String(jornada?.nome ?? f.escalaTrabalho ?? ''),
            dataAdmissao: f.dataAdmissao,
            empresas: ((f.empresaIds as string[]) ?? []).map((e) => String(empresas.find((x) => x.id === e)?.name ?? e)),
            observacao: aprovacao.observacao,
            observacoesAdmissao: String(admissao?.observacoes ?? ''),
            solicitadoPor: aprovacao.solicitadoPor,
            solicitadoEm: aprovacao.solicitadoEm,
          }
        }),
      },
    }
  }
  if (metodo === 'POST' && funcionarioId && (acao === 'aprovar' || acao === 'recusar')) {
    const motivo = String(corpo.motivo ?? '').trim()
    if (acao === 'recusar' && !motivo) return falha('Informe o motivo da recusa.')
    let erro = ''
    const nome = await alterarBanco((banco) => {
      const f = colecao(banco, 'funcionarios').find((x) => x.id === funcionarioId)
      const acesso = f?.acesso as ({ habilitado?: boolean; aprovacao?: AprovacaoAcesso } & Record<string, unknown>) | undefined
      if (!f || !acesso?.aprovacao || acesso.aprovacao.status !== 'pendente' || acesso.habilitado) {
        erro = 'Esta aprovação não está mais pendente.'
        return null
      }
      const decidido = { decididoEm: new Date().toISOString(), decididoPor: quem }
      if (acao === 'aprovar') {
        acesso.habilitado = true
        acesso.aprovacao = { ...acesso.aprovacao, status: 'aprovado', ...decidido }
      } else {
        acesso.habilitado = false
        acesso.aprovacao = { ...acesso.aprovacao, status: 'recusado', motivoRecusa: motivo, ...decidido }
      }
      f.updatedAt = new Date().toISOString()
      return String(f.nome ?? '')
    })
    if (nome === null) return falha(erro, 409)
    return { corpo: { ok: true, nome } }
  }
  return falha('Rota não encontrada.', 404)
}

// ─── Página do contratado (sem login) ────────────────────────────────────────

const tentativasCpf = new Map<string, { quantidade: number; desde: number }>()

function dadosParaContratado(banco: Banco, adm: AdmissaoBanco) {
  const cargo = colecao(banco, 'cargos').find((c) => c.id === adm.cargoId)
  const empresas = colecao(banco, 'empresas').filter((e) => adm.empresaIds?.includes(String(e.id)))
  const dados = Object.fromEntries(CAMPOS_DO_CONTRATADO.map((c) => [c, (adm as Record<string, unknown>)[c] ?? '']))
  const temSenha = !!adm.senhaHash
  const completo = { ...novaAdmissao(), ...adm, documentos: documentosCompletos(adm.documentos) }
  return {
    status: adm.status,
    cpf: adm.cpf,
    empresa: empresas.map((e) => String(e.name ?? '')).join(', '),
    cargo: String(cargo?.nome ?? ''),
    dataAdmissao: adm.dataAdmissao,
    dados,
    documentos: completo.documentos.map((d) => ({
      chave: d.chave,
      nome: d.nome,
      // Exigido conforme a idade, o estado civil e os filhos informados.
      obrigatorio: documentoExigido(d.chave, completo),
      dica: DOCUMENTOS_ADMISSAO.find((x) => x.chave === d.chave)?.dica ?? '',
      daEmpresa: DOCUMENTOS_DA_EMPRESA.has(d.chave),
      arquivos: (d.arquivos ?? []).map((a) => ({ id: a.id, nome: a.nome, tamanho: a.tamanho })),
    })),
    temSenha,
    devolucao: adm.devolucao ?? null,
    enviadaEm: adm.enviadaEm ?? null,
    linkExpiraEm: adm.linkExpiraEm,
    pendencias: pendenciasDoContratado(completo, temSenha),
  }
}

export async function tratarPortalContratado(metodo: string, segmentos: string[], cabecalhos: Headers, corpoTexto: string): Promise<Resposta> {
  const [, token, acao, sub] = segmentos
  if (!token || token.length < 32) return falha('Link inválido.', 404)
  const t = tentativasCpf.get(token)
  if (t && Date.now() - t.desde < 15 * 60_000 && t.quantidade >= 5) return falha('Muitas tentativas com CPF errado. Aguarde 15 minutos.', 429)

  let corpo: Record<string, unknown> = {}
  try {
    corpo = corpoTexto ? (JSON.parse(corpoTexto) as Record<string, unknown>) : {}
  } catch {
    return falha('Dados inválidos.')
  }

  const banco = await lerBanco()
  const adm = colecao(banco, 'admissoes').find((a) => a.linkToken === token) as AdmissaoBanco | undefined
  if (!adm || !['aguardando_contratado', 'em_conferencia'].includes(adm.status)) {
    return falha('Este link não está mais ativo. Fale com o RH da empresa.', 404)
  }
  if (!linkValido(adm)) return falha('Este link venceu. Peça um novo ao RH da empresa.', 410)
  if (digitos(cabecalhos.get('x-cpf')) !== digitos(adm.cpf)) {
    const atual = tentativasCpf.get(token)
    tentativasCpf.set(token, atual && Date.now() - atual.desde < 15 * 60_000 ? { ...atual, quantidade: atual.quantidade + 1 } : { quantidade: 1, desde: Date.now() })
    return falha('O CPF não confere com o desta contratação.', 403)
  }
  tentativasCpf.delete(token)

  if (metodo === 'GET' && !acao) return { corpo: dadosParaContratado(banco, adm) }
  // Lista de bancos para o campo "Banco" (a mesma do cadastro de fornecedores, sem precisar de login).
  if (metodo === 'GET' && acao === 'bancos') {
    return (await tratarIntegracoes('GET', ['integracoes', 'bancos'])) ?? falha('Não foi possível carregar a lista de bancos agora.', 502)
  }

  if (adm.status !== 'aguardando_contratado') return falha('Seus dados já foram enviados e estão em conferência pelo RH.', 409)

  // Toda alteração relê a admissão dentro da gravação (o RH pode ter mexido no meio).
  async function alterar(mudar: (a: AdmissaoBanco, b: Banco) => string): Promise<Resposta> {
    let resposta: Resposta = falha('Este link não está mais ativo.', 404)
    await alterarBanco((b) => {
      const a = colecao(b, 'admissoes').find((x) => x.id === adm!.id) as AdmissaoBanco | undefined
      if (!a || a.linkToken !== token || a.status !== 'aguardando_contratado') return
      a.documentos = documentosCompletos(a.documentos)
      const erro = mudar(a, b)
      a.updatedAt = new Date().toISOString()
      resposta = erro ? falha(erro) : { corpo: dadosParaContratado(b, a) }
    })
    return resposta
  }

  if (metodo === 'PUT' && !acao) {
    return alterar((a) => {
      for (const campo of CAMPOS_DO_CONTRATADO) {
        if (!(campo in corpo)) continue
        const valor = corpo[campo]
        if (campo === 'dependentesIrrf' || campo === 'filhosMenores14') (a as Record<string, unknown>)[campo] = Math.min(30, Math.max(0, Math.floor(Number(valor) || 0)))
        else if (campo === 'optaValeTransporte' || campo === 'primeiroEmprego') (a as Record<string, unknown>)[campo] = valor === true
        else if (campo === 'tipoConta') a.tipoConta = valor === 'corrente' || valor === 'poupanca' ? valor : ''
        else if (campo === 'digitoConta') a.digitoConta = String(valor ?? '').trim().slice(0, 2).toUpperCase()
        else (a as Record<string, unknown>)[campo] = String(valor ?? '').slice(0, 200)
      }
      return ''
    })
  }

  if (acao === 'documentos' && metodo === 'POST') {
    const chave = String(corpo.chave ?? '')
    const tipo = String(corpo.tipo ?? '')
    const nome = String(corpo.nome ?? 'arquivo').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120)
    const base64 = String(corpo.base64 ?? '').replace(/^data:[^,]+,/, '')
    if (!(TIPOS_ARQUIVO_ACEITOS as readonly string[]).includes(tipo)) return falha('Envie uma foto (JPG ou PNG) ou um PDF.')
    const conteudo = Buffer.from(base64, 'base64')
    if (!conteudo.length) return falha('O arquivo está vazio.')
    // As fotos chegam já comprimidas pela página; o PDF não é comprimido, então tem limite próprio.
    const ehPdf = tipo === 'application/pdf'
    if (ehPdf && conteudo.subarray(0, 5).toString('latin1') !== '%PDF-') return falha('Este arquivo não é um PDF válido.')
    if (ehPdf && conteudo.length > TAMANHO_MAXIMO_PDF) return falha('O PDF passa de 5 MB. Envie uma foto do documento ou um PDF menor.')
    const ehJpeg = conteudo[0] === 0xff && conteudo[1] === 0xd8 && conteudo[2] === 0xff
    const ehPng = conteudo.subarray(0, 4).toString('hex') === '89504e47'
    if (!ehPdf && !(tipo === 'image/jpeg' ? ehJpeg : ehPng)) return falha('Esta imagem não pôde ser lida. Tire outra foto ou envie em PDF.')
    if (!ehPdf && conteudo.length > TAMANHO_MAXIMO_IMAGEM) return falha('A foto passa de 3 MB mesmo comprimida. Tire outra foto ou envie em PDF.')
    const arquivo: ArquivoDocumento = { id: novoId(), nome, tipo, tamanho: conteudo.length, enviadoEm: new Date().toISOString() }
    const doc = documentosCompletos(adm.documentos).find((d) => d.chave === chave)
    if (!doc) return falha('Documento desconhecido.')
    if ((doc.arquivos?.length ?? 0) >= 5) return falha('No máximo 5 arquivos por documento.')
    const destino = caminhoArquivo(adm.id, arquivo)
    await fs.mkdir(path.dirname(destino), { recursive: true })
    await fs.writeFile(destino, conteudo)
    const resposta = await alterar((a) => {
      const d = a.documentos.find((x) => x.chave === chave)!
      d.arquivos = [...(d.arquivos ?? []), arquivo]
      d.entregue = true
      return ''
    })
    if (resposta.status) await fs.unlink(destino).catch(() => undefined)
    return resposta
  }

  if (acao === 'documentos' && sub && metodo === 'DELETE') {
    let removido: ArquivoDocumento | null = null
    const resposta = await alterar((a) => {
      for (const d of a.documentos) {
        const achado = d.arquivos?.find((x) => x.id === sub)
        if (!achado) continue
        removido = achado
        d.arquivos = d.arquivos!.filter((x) => x.id !== sub)
        if (!d.arquivos.length) d.entregue = false
      }
      return removido ? '' : 'Arquivo não encontrado.'
    })
    if (removido) await fs.unlink(caminhoArquivo(adm.id, removido)).catch(() => undefined)
    return resposta
  }

  if (acao === 'senha' && metodo === 'POST') {
    const senha = String(corpo.senha ?? '')
    if (senha.length < 8) return falha('A senha precisa ter pelo menos 8 caracteres.')
    if (senha !== String(corpo.confirmacao ?? '')) return falha('A confirmação não é igual à senha.')
    return alterar((a) => {
      a.senhaHash = hashSenha(senha)
      return ''
    })
  }

  if (acao === 'enviar' && metodo === 'POST') {
    return alterar((a) => {
      const pendencias = pendenciasDoContratado({ ...novaAdmissao(), ...a }, !!a.senhaHash)
      if (pendencias.length) return `Ainda falta: ${pendencias.join(', ')}.`
      a.status = 'em_conferencia'
      a.enviadaEm = new Date().toISOString()
      a.devolucao = null
      return ''
    })
  }

  return falha('Rota não encontrada.', 404)
}
