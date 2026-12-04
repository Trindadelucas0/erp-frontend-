/**
 * Acesso ao sistema na API local: o funcionário é o usuário (login pelo CPF),
 * o cargo define telas/permissões e cada pessoa pode ter acessos extras.
 *
 * Migração (uma vez): papéis viram cargos com acesso; usuários viram funcionários
 * mantendo o mesmo id (orçamentos e clientes que apontam para o vendedor continuam
 * ligados). Quem ainda não tem CPF entra pelo login antigo até o CPF ser cadastrado.
 */
import { converterPermissaoAntiga, acessoEfetivo, type AcessoCargo, type AcessoPessoa } from '@/lib/acessos'
import { limiteDoCargo } from '@/lib/descontos'
import { paginasPermitidas } from '@/lib/perfil-design-cliente'
import { alterarBanco, colecao, hashSenha, lerBanco, senhaBate, type Banco, type Registro } from '@/lib/servidor/banco-json'

export const VERSAO_ACESSOS = 1

function normalizar(t: unknown) {
  return String(t ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
}

const digitos = (t: unknown) => String(t ?? '').replace(/\D/g, '')

function capitalizar(t: string) {
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t
}

type PermissaoAntiga = { permission?: { key?: string; id?: string } }

function chavesDoPapel(papel: Registro, porId: Map<string, string>): string[] {
  return ((papel.permissions as PermissaoAntiga[] | undefined) ?? []).flatMap((p) => {
    const chave = p.permission?.key ?? porId.get(String(p.permission?.id ?? '')) ?? ''
    return converterPermissaoAntiga(chave)
  })
}

/** Converte papéis → cargos e usuários → funcionários. Idempotente. */
export function migrarAcessos(banco: Banco): boolean {
  if (Number(banco.versaoAcessos) >= VERSAO_ACESSOS) return false
  const porId = new Map(colecao(banco, 'permissoes').map((p) => [String(p.id), String(p.key ?? '')]))
  const cargos = colecao(banco, 'cargos')
  const usuarios = colecao(banco, 'usuarios')
  const funcionarios = colecao(banco, 'funcionarios')
  const agora = new Date().toISOString()

  // Telas de cada papel = telas em comum dos usuários que o têm como papel principal.
  const telasPorPapel = new Map<string, string[]>()
  for (const u of usuarios) {
    const principal = (u.roles as { role?: { id?: string } }[] | undefined)?.[0]?.role?.id
    if (!principal) continue
    const telas = ((u.paginasPermitidas as { pageKey: string }[] | undefined) ?? []).map((p) => p.pageKey)
    const atual = telasPorPapel.get(principal)
    telasPorPapel.set(principal, atual ? atual.filter((t) => telas.includes(t)) : telas)
  }

  const cargoDoPapel = new Map<string, Registro>()
  for (const papel of colecao(banco, 'papeis')) {
    const ehAdmin = papel.name === 'admin'
    const nome = ehAdmin ? 'Administrador' : capitalizar(String(papel.name ?? ''))
    const acesso: AcessoCargo = {
      administrador: ehAdmin,
      paginas: telasPorPapel.get(String(papel.id)) ?? [],
      permissoes: [...new Set(chavesDoPapel(papel, porId))],
    }
    let cargo = cargos.find((c) => normalizar(c.nome) === normalizar(nome))
    if (cargo) {
      const atual = (cargo.acesso as AcessoCargo | undefined) ?? { administrador: false, paginas: [], permissoes: [] }
      cargo.acesso = {
        administrador: atual.administrador || acesso.administrador,
        paginas: [...new Set([...atual.paginas, ...acesso.paginas])],
        permissoes: [...new Set([...atual.permissoes, ...acesso.permissoes])],
      }
    } else {
      cargo = {
        id: `cargo-${papel.id}`,
        nome,
        descricao: String(papel.description ?? ''),
        metricas: [],
        acesso,
        ativo: true,
        createdAt: agora,
        updatedAt: agora,
      }
      cargos.push(cargo)
    }
    cargoDoPapel.set(String(papel.id), cargo)
  }

  for (const u of usuarios) {
    if (funcionarios.some((f) => f.id === u.id)) continue
    const papeis = ((u.roles as { role?: { id?: string } }[] | undefined) ?? []).map((r) => String(r.role?.id ?? ''))
    const cargo = cargoDoPapel.get(papeis[0] ?? '')
    const doCargo = acessoEfetivo(cargo as { acesso?: Partial<AcessoCargo> } | undefined, { acesso: null })
    const telasUsuario = ((u.paginasPermitidas as { pageKey: string }[] | undefined) ?? []).map((p) => p.pageKey)
    const permissoesOutrosPapeis = papeis.slice(1).flatMap((id) => {
      const c = cargoDoPapel.get(id)
      return (c?.acesso as AcessoCargo | undefined)?.permissoes ?? []
    })
    const permissoesAvulsas = ((u.permissoesExtras as PermissaoAntiga[] | undefined) ?? []).flatMap((p) =>
      converterPermissaoAntiga(p.permission?.key ?? porId.get(String(p.permission?.id ?? '')) ?? '')
    )
    const acesso: AcessoPessoa & { senhaHash: string | null } = {
      habilitado: true,
      senhaHash: (u.senhaHash as string) ?? null,
      paginasExtras: [...new Set(telasUsuario.filter((t) => !doCargo.paginas.includes(t)))],
      permissoesExtras: [...new Set([...permissoesOutrosPapeis, ...permissoesAvulsas].filter((p) => !doCargo.permissoes.includes(p)))],
      loginLegado: String(u.login ?? u.email ?? ''),
    }
    funcionarios.push({
      id: u.id,
      tipo: 'PF',
      cpf: '',
      nome: String(u.name ?? ''),
      email: (u.email as string) ?? null,
      cargoId: cargo?.id ?? null,
      cargo: String(cargo?.nome ?? u.cargo ?? ''),
      cargoAnterior: (u.cargo as string) ?? null,
      jornadaId: null,
      escalaTrabalho: null,
      empresaIds: ((u.companies as { company?: { id?: string } }[] | undefined) ?? []).map((c) => String(c.company?.id ?? '')).filter(Boolean),
      dataAdmissao: '',
      contratoExperiencia: null,
      salario: null,
      dataDesligamento: null,
      tipoDesligamento: null,
      externo: false,
      ativo: u.active !== false,
      tema: u.tema ?? null,
      acesso,
      createdAt: (u.createdAt as string) ?? agora,
      updatedAt: agora,
    })
  }

  banco.usuariosLegado = usuarios
  banco.usuarios = []
  banco.versaoAcessos = VERSAO_ACESSOS
  return true
}

// ─── Cargos fixos ────────────────────────────────────────────────────────────

export type CargoFixo = 'administrador' | 'vendedor'

const ACESSO_FIXO: Record<CargoFixo, AcessoCargo> = {
  administrador: { administrador: true, paginas: [], permissoes: [] },
  vendedor: {
    administrador: false,
    paginas: ['clientes', 'produtos', 'orcamentos', 'pedidos-venda'],
    permissoes: ['clientes:view', 'clientes:create', 'clientes:edit', 'produtos:view', 'vendas:view', 'vendas:create', 'vendas:edit'],
  },
}
const NOME_FIXO: Record<CargoFixo, string> = { administrador: 'Administrador', vendedor: 'Vendedor' }

const faltaCargoFixo = (banco: Banco) =>
  (Object.keys(NOME_FIXO) as CargoFixo[]).some((fixo) => !colecao(banco, 'cargos').some((c) => c.fixo === fixo))

/** Administrador e Vendedor sempre existem e ficam marcados como fixos (não se excluem). */
export function garantirCargosFixos(banco: Banco): boolean {
  const cargos = colecao(banco, 'cargos')
  let mudou = false
  for (const fixo of Object.keys(NOME_FIXO) as CargoFixo[]) {
    if (cargos.some((c) => c.fixo === fixo)) continue
    const existente =
      cargos.find((c) => !c.fixo && normalizar(c.nome) === fixo && (fixo !== 'administrador' || (c.acesso as AcessoCargo | undefined)?.administrador)) ??
      cargos.find((c) => !c.fixo && normalizar(c.nome) === fixo)
    if (existente) {
      existente.fixo = fixo
      if (fixo === 'administrador') existente.acesso = { ...ACESSO_FIXO.administrador, ...(existente.acesso as object), administrador: true }
    } else {
      const agora = new Date().toISOString()
      cargos.push({
        id: `cargo-${fixo}`,
        nome: NOME_FIXO[fixo],
        descricao: '',
        metricas: [],
        acesso: ACESSO_FIXO[fixo],
        fixo,
        ativo: true,
        createdAt: agora,
        updatedAt: agora,
      })
    }
    mudou = true
  }
  return mudou
}

/**
 * Regras de cargo fixo numa gravação. Devolve o motivo da recusa ou '' (e ajusta o corpo:
 * nome e marca "fixo" não mudam; o Administrador continua com acesso total).
 */
export function protegerCargoFixo(metodo: string, corpo: Record<string, unknown>, existente: Registro | undefined): string {
  delete corpo.fixo
  const fixo = existente?.fixo as CargoFixo | undefined
  if (!fixo) return ''
  if (metodo === 'DELETE') return `O cargo ${NOME_FIXO[fixo]} é fixo do sistema e não pode ser excluído.`
  if ('nome' in corpo) corpo.nome = existente!.nome
  if (fixo === 'administrador' && corpo.acesso) {
    corpo.acesso = { ...(corpo.acesso as object), administrador: true }
  }
  return ''
}

export async function garantirMigracaoAcessos() {
  const banco = await lerBanco()
  if (Number(banco.versaoAcessos) >= VERSAO_ACESSOS && !faltaCargoFixo(banco)) return
  await alterarBanco((b) => {
    migrarAcessos(b)
    garantirCargosFixos(b)
  })
}

// ─── Login e sessão ──────────────────────────────────────────────────────────

function dataBr(iso: string) {
  return iso.slice(0, 10).split('-').reverse().join('/')
}

/** Motivo de bloqueio do acesso, ou '' se pode entrar. */
export function motivoBloqueio(f: Registro, hoje: string): string {
  const acesso = f.acesso as (AcessoPessoa & { senhaHash?: string; aprovacao?: { status?: string } }) | undefined
  if (!acesso?.habilitado) {
    // O acesso liberado pelo Administrador (em qualquer tela) vale mais que o pedido da contratação.
    if (acesso?.aprovacao?.status === 'pendente') return 'Seu acesso ainda aguarda a aprovação do administrador.'
    if (acesso?.aprovacao?.status === 'recusado') return 'Seu acesso ao sistema não foi aprovado. Fale com o RH.'
    return 'Esta pessoa não tem acesso ao sistema.'
  }
  if (f.ativo === false) return 'Acesso bloqueado. Fale com o administrador.'
  const desligamento = f.dataDesligamento as string | null
  if (desligamento && desligamento <= hoje) return `Acesso encerrado: desligamento em ${dataBr(desligamento)}.`
  return ''
}

export function encontrarParaLogin(banco: Banco, identificador: string): Registro | undefined {
  const funcionarios = colecao(banco, 'funcionarios')
  const cpf = digitos(identificador)
  if (cpf.length === 11) return funcionarios.find((f) => digitos(f.cpf) === cpf)
  // Login antigo (e-mail/"admin") só vale enquanto a pessoa não tem CPF cadastrado.
  const id = normalizar(identificador)
  return funcionarios.find(
    (f) =>
      !digitos(f.cpf) &&
      (normalizar((f.acesso as AcessoPessoa | undefined)?.loginLegado) === id || (!!f.email && normalizar(f.email) === id))
  )
}

export function senhaConfere(f: Registro, senha: string): boolean {
  const hash = (f.acesso as { senhaHash?: string } | undefined)?.senhaHash
  return senhaBate(senha, hash)
}

export function montarPerfilPessoa(banco: Banco, f: Registro) {
  const cargo = colecao(banco, 'cargos').find((c) => c.id === f.cargoId)
  const acesso = acessoEfetivo(cargo as { acesso?: Partial<AcessoCargo> } | undefined, f as { acesso?: Partial<AcessoPessoa> })
  const ehAdmin = acesso.administrador
  const empresaIds = (f.empresaIds as string[] | undefined) ?? []
  return {
    usuario: {
      id: f.id,
      name: f.nome,
      email: f.email ?? '',
      active: f.ativo !== false,
      cargo: (cargo?.nome as string) ?? (f.cargo as string) ?? undefined,
      tema: f.tema ?? 'escuro',
      roles: [{ role: { name: ehAdmin ? 'admin' : String(cargo?.nome ?? 'sem-cargo') } }],
    },
    ehAdmin,
    /** Limite de desconto em % (null = sem limite, só o Administrador; cargo em branco = 0). */
    descontoMaximo: ehAdmin ? null : limiteDoCargo(cargo?.descontoMaximo),
    paginasPermitidas: ehAdmin ? paginasPermitidas : paginasPermitidas.filter((p) => acesso.paginas.includes(p.chave)),
    permissoesEfetivas: ehAdmin ? [] : acesso.permissoes,
    /** Detalhe por tela: itens bloqueados ("tela/item"). Ver lib/liberacoes. */
    bloqueiosEfetivos: ehAdmin ? [] : acesso.bloqueios ?? [],
    empresas: colecao(banco, 'empresas')
      .filter((e) => e.active !== false && (ehAdmin || !empresaIds.length || empresaIds.includes(String(e.id))))
      .map((e) => ({ company: { id: e.id, name: e.name, cnpj: e.cnpj, active: e.active !== false } })),
  }
}

/** Compatibilidade: telas antigas que listam "usuários" (ex.: escolher vendedor). */
export function listarComoUsuarios(banco: Banco) {
  const cargos = colecao(banco, 'cargos')
  const empresas = colecao(banco, 'empresas')
  const d = new Date()
  const hoje = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return colecao(banco, 'funcionarios')
    .filter((f) => (f.acesso as AcessoPessoa | undefined)?.habilitado)
    .map((f) => {
      const cargo = cargos.find((c) => c.id === f.cargoId)
      return {
        id: f.id,
        name: f.nome,
        email: f.email ?? '',
        cargo: cargo?.nome ?? f.cargo ?? null,
        active: f.ativo !== false && !(f.dataDesligamento && String(f.dataDesligamento) <= hoje),
        roles: cargo ? [{ role: { id: cargo.id, name: cargo.nome } }] : [],
        companies: ((f.empresaIds as string[] | undefined) ?? []).map((id) => ({
          company: { id, name: empresas.find((e) => e.id === id)?.name ?? id },
        })),
      }
    })
}

/**
 * Prepara o corpo de criação/edição de funcionário: mescla o acesso sem perder a
 * senha gravada, gera o hash da senha nova e valida CPF/senha quando há acesso.
 */
export function prepararAcessoDoCorpo(corpo: Record<string, unknown>, existente: Registro | undefined): string {
  const acessoAtual = (existente?.acesso as (AcessoPessoa & { senhaHash?: string | null }) | undefined) ?? null
  const recebido = (corpo.acesso as Partial<AcessoPessoa> | undefined) ?? null
  const senhaNova = typeof corpo.senhaNova === 'string' ? corpo.senhaNova : ''
  delete corpo.senhaNova
  if (!recebido && !senhaNova) return ''

  const acesso = {
    habilitado: false,
    paginasExtras: [] as string[],
    permissoesExtras: [] as string[],
    loginLegado: acessoAtual?.loginLegado ?? null,
    ...(acessoAtual ?? {}),
    ...(recebido ?? {}),
    senhaHash: senhaNova ? hashSenha(senhaNova) : acessoAtual?.senhaHash ?? null,
  }
  delete (acesso as { temSenha?: boolean }).temSenha
  if (senhaNova && senhaNova.length < 6) return 'A senha precisa ter pelo menos 6 caracteres.'
  if (acesso.habilitado) {
    const cpf = digitos(corpo.cpf ?? existente?.cpf)
    if (!cpf && !acesso.loginLegado) return 'Para dar acesso ao sistema, informe o CPF (ele é o login).'
    if (!acesso.senhaHash) return 'Defina a senha de acesso.'
  }
  corpo.acesso = acesso
  return ''
}
