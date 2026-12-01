/**
 * Rotas especiais da seção Pessoas (RH) na API local.
 * O CRUD simples (jornadas, cargos, regras, ponto, férias...) fica no genérico.
 *
 *   GET|PUT /configuracoes-rh            → salário mínimo, tabela do INSS
 *   POST    /registros-ponto/bater       → registra batida agora para o funcionário
 *   POST    /admissoes/:id/concluir      → valida e cria o funcionário
 *   POST    /contracheques/gerar         → calcula os contracheques da competência
 *   POST    /contracheques/:id/fechar    → trava o contracheque
 */
import { pendenciasDaAdmissao, type Admissao } from '@/lib/rh/admissao'
import {
  CONFIG_FOLHA_PADRAO,
  calcularContracheque,
  diasDeContratoNoMes,
  validarConfigFolha,
  type ConfigFolha,
  type RegraComissao,
  type RegraSalario,
} from '@/lib/rh/folha'
import type { Jornada } from '@/lib/rh/jornadas'
import { apurarMes } from '@/lib/rh/ponto'
import { alterarBanco, colecao, hashSenha, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'

type Resposta = { corpo: unknown; status?: number }

function falha(mensagem: string, status = 400): Resposta {
  return { corpo: { mensagem }, status }
}

/** Data e hora locais do servidor (o ERP roda na máquina da empresa). */
function agoraLocal() {
  const d = new Date()
  const dois = (n: number) => String(n).padStart(2, '0')
  return {
    data: `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`,
    hora: `${dois(d.getHours())}:${dois(d.getMinutes())}`,
  }
}

export function configFolha(banco: Banco): ConfigFolha {
  const salva = banco.configFolha as Partial<ConfigFolha> | undefined
  return { ...CONFIG_FOLHA_PADRAO, ...(salva ?? {}) }
}

function somenteDigitos(v: unknown) {
  return String(v ?? '').replace(/\D/g, '')
}

export async function tratarPessoas(
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>
): Promise<Resposta | null> {
  const [recurso, id, acao] = segmentos

  if (recurso === 'configuracoes-rh') {
    if (metodo === 'GET') {
      const banco = await lerBanco()
      return { corpo: { config: configFolha(banco), padrao: CONFIG_FOLHA_PADRAO } }
    }
    if (metodo === 'PUT' || metodo === 'PATCH') {
      const nova = { ...CONFIG_FOLHA_PADRAO, ...(corpo as Partial<ConfigFolha>) }
      const erro = validarConfigFolha(nova)
      if (erro) return falha(erro)
      await alterarBanco((banco) => {
        banco.configFolha = nova
      })
      return { corpo: { config: nova, ok: true } }
    }
    return null
  }

  if (recurso === 'registros-ponto' && id === 'bater' && metodo === 'POST') {
    const funcionarioId = String(corpo.funcionarioId ?? '')
    const { data, hora } = agoraLocal()
    const horaBatida = typeof corpo.hora === 'string' && corpo.hora ? corpo.hora : hora
    const dataBatida = typeof corpo.data === 'string' && corpo.data ? corpo.data : data
    const registro = await alterarBanco((banco) => {
      if (!colecao(banco, 'funcionarios').some((f) => f.id === funcionarioId)) return null
      const registros = colecao(banco, 'registrosPonto')
      let r = registros.find((x) => x.funcionarioId === funcionarioId && x.data === dataBatida)
      if (!r) {
        r = { id: novoId(), funcionarioId, data: dataBatida, batidas: [], observacao: null }
        registros.push(r)
      }
      const batidas = (r.batidas as string[]) ?? []
      if (!batidas.includes(horaBatida)) batidas.push(horaBatida)
      r.batidas = batidas.sort()
      return r
    })
    if (!registro) return falha('Funcionário não encontrado.', 404)
    return { corpo: { registro, hora: horaBatida, data: dataBatida }, status: 201 }
  }

  // Um registro de ponto por funcionário e dia: um segundo POST junta as batidas no existente.
  if (recurso === 'registros-ponto' && !id && metodo === 'POST') {
    const funcionarioId = String(corpo.funcionarioId ?? '')
    const data = String(corpo.data ?? '').slice(0, 10)
    if (!funcionarioId || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return falha('Informe o funcionário e a data.')
    const batidasNovas = Array.isArray(corpo.batidas) ? (corpo.batidas as string[]) : []
    const registro = await alterarBanco((banco) => {
      const registros = colecao(banco, 'registrosPonto')
      const existente = registros.find((r) => r.funcionarioId === funcionarioId && r.data === data)
      if (existente) {
        existente.batidas = [...new Set([...((existente.batidas as string[]) ?? []), ...batidasNovas])].sort()
        if (corpo.observacao) existente.observacao = corpo.observacao
        return existente
      }
      const novo: Registro = {
        id: novoId(),
        funcionarioId,
        data,
        batidas: [...new Set(batidasNovas)].sort(),
        observacao: (corpo.observacao as string) ?? null,
      }
      registros.push(novo)
      return novo
    })
    return { corpo: { ...registro, registro }, status: 201 }
  }

  if (recurso === 'admissoes' && id && acao === 'concluir' && metodo === 'POST') {
    let mensagemErro = ''
    let statusErro = 400
    const pedidoAcesso = (corpo.acesso ?? {}) as { habilitado?: boolean; senha?: string }
    const comAcesso = !!pedidoAcesso.habilitado
    const senhaAcesso = String(pedidoAcesso.senha ?? '')
    if (comAcesso && senhaAcesso.length < 6) return falha('A senha de acesso precisa ter pelo menos 6 caracteres.')
    const resultado = await alterarBanco((banco) => {
      const adm = colecao(banco, 'admissoes').find((a) => a.id === id) as (Registro & Admissao) | undefined
      if (!adm) {
        mensagemErro = 'Admissão não encontrada.'
        statusErro = 404
        return null
      }
      if (adm.status === 'concluida') {
        mensagemErro = 'Esta admissão já foi concluída.'
        statusErro = 409
        return null
      }
      const pendencias = pendenciasDaAdmissao(adm)
      if (pendencias.length) {
        mensagemErro = `Falta: ${pendencias.join(', ')}.`
        return null
      }
      const cpf = somenteDigitos(adm.cpf)
      const funcionarios = colecao(banco, 'funcionarios')
      if (funcionarios.some((f) => somenteDigitos(f.cpf) === cpf)) {
        mensagemErro = 'CPF já cadastrado como funcionário.'
        statusErro = 409
        return null
      }
      const cargo = colecao(banco, 'cargos').find((c) => c.id === adm.cargoId)
      const jornada = colecao(banco, 'jornadas').find((j) => j.id === adm.jornadaId)
      const agora = new Date().toISOString()
      const funcionario: Registro = {
        id: novoId(),
        tipo: 'PF',
        cpf,
        nome: adm.nome.trim(),
        cargoId: adm.cargoId,
        cargo: String(cargo?.nome ?? ''),
        jornadaId: adm.jornadaId,
        escalaTrabalho: String(jornada?.nome ?? ''),
        empresaIds: adm.empresaIds,
        dataAdmissao: adm.dataAdmissao,
        contratoExperiencia: adm.contratoExperiencia || null,
        salario: adm.salario ?? null,
        dataDesligamento: null,
        tipoDesligamento: null,
        rg: adm.rg || null,
        dataNascimento: adm.dataNascimento || null,
        pis: adm.pis || null,
        telefone: adm.telefone || null,
        email: adm.email || null,
        cep: adm.cep || null,
        logradouro: adm.logradouro || null,
        numero: adm.numero || null,
        bairro: adm.bairro || null,
        cidade: adm.cidade || null,
        estado: adm.estado || null,
        admissaoId: adm.id,
        externo: false,
        ativo: true,
        // O funcionário é o usuário: com acesso, entra pelo CPF com as telas do cargo.
        acesso: {
          habilitado: comAcesso,
          senhaHash: comAcesso ? hashSenha(senhaAcesso) : null,
          paginasExtras: [],
          permissoesExtras: [],
        },
        createdAt: agora,
        updatedAt: agora,
      }
      funcionarios.push(funcionario)
      adm.status = 'concluida'
      adm.funcionarioId = funcionario.id
      adm.concluidaEm = agora
      return { admissao: adm, funcionario }
    })
    if (!resultado) return falha(mensagemErro, statusErro)
    return { corpo: resultado }
  }

  if (recurso === 'contracheques' && id === 'gerar' && metodo === 'POST') {
    const competencia = String(corpo.competencia ?? '')
    if (!/^\d{4}-\d{2}$/.test(competencia)) return falha('Informe a competência (mês/ano).')
    const bases = (corpo.basesComissao ?? {}) as Record<string, number>
    const { data: hoje } = agoraLocal()
    const gerados = await alterarBanco((banco) => {
      const config = configFolha(banco)
      const contracheques = colecao(banco, 'contracheques')
      const fechados = new Set(
        contracheques.filter((c) => c.competencia === competencia && c.status === 'fechado').map((c) => c.funcionarioId)
      )
      const rascunhosAnteriores = new Map(
        contracheques
          .filter((c) => c.competencia === competencia && c.status !== 'fechado')
          .map((c) => [String(c.funcionarioId), c])
      )
      banco.contracheques = contracheques.filter((c) => !(c.competencia === competencia && c.status !== 'fechado'))
      const lista = colecao(banco, 'contracheques')
      const regras = colecao(banco, 'regrasSalario') as unknown as RegraSalario[]
      const comissoes = colecao(banco, 'regrasComissao') as unknown as RegraComissao[]
      const jornadas = colecao(banco, 'jornadas') as unknown as Jornada[]
      const registros = colecao(banco, 'registrosPonto')
      const novos: Registro[] = []
      for (const f of colecao(banco, 'funcionarios')) {
        if (fechados.has(f.id)) continue
        const admissao = (f.dataAdmissao as string) || null
        const desligamento = (f.dataDesligamento as string) || null
        if (!diasDeContratoNoMes(competencia, admissao, desligamento)) continue
        const regra = regras.find((r) => r.cargoId === f.cargoId && r.ativo !== false) ?? null
        const comissao = regra?.regraComissaoId ? comissoes.find((c) => c.id === regra.regraComissaoId) ?? null : null
        const jornada = jornadas.find((j) => j.id === f.jornadaId) ?? null
        const apuracao = jornada
          ? apurarMes(
              competencia,
              registros
                .filter((r) => r.funcionarioId === f.id && String(r.data).startsWith(competencia))
                .map((r) => ({ data: String(r.data), batidas: (r.batidas as string[]) ?? [] })),
              jornada,
              { hoje, admissao, desligamento }
            )
          : null
        const anterior = rascunhosAnteriores.get(f.id)
        const baseComissao = Number(bases[f.id] ?? anterior?.baseComissao ?? 0) || 0
        const calculado = calcularContracheque({
          competencia,
          funcionario: {
            id: f.id,
            nome: String(f.nome),
            cargo: (f.cargo as string) ?? '',
            salario: (f.salario as number) ?? null,
            dataAdmissao: admissao,
            dataDesligamento: desligamento,
          },
          regra,
          comissao,
          config,
          apuracao,
          baseComissao,
        })
        const registro: Registro = {
          ...calculado,
          id: novoId(),
          status: 'rascunho',
          geradoEm: new Date().toISOString(),
          ativo: true,
        }
        lista.push(registro)
        novos.push(registro)
      }
      return novos
    })
    return { corpo: { contracheques: gerados, total: gerados.length } }
  }

  if (recurso === 'contracheques' && id && (acao === 'fechar' || acao === 'reabrir') && metodo === 'POST') {
    const atualizado = await alterarBanco((banco) => {
      const c = colecao(banco, 'contracheques').find((x) => x.id === id)
      if (!c) return null
      c.status = acao === 'fechar' ? 'fechado' : 'rascunho'
      return c
    })
    if (!atualizado) return falha('Contracheque não encontrado.', 404)
    return { corpo: { contracheque: atualizado } }
  }

  return null
}
