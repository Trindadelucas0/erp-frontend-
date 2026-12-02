/**
 * Rotas especiais da seção Pessoas (RH) na API local.
 * O CRUD simples (jornadas, cargos, regras, ponto, férias...) fica no genérico.
 *
 *   GET|PUT /configuracoes-rh            → salário mínimo, tabela do INSS
 *   GET      /configuracoes-rh/salario-minimo-oficial → valor publicado pelo Banco Central
 *   GET|PUT /feriados/:ano               → calendário de feriados (trabalha/folga e feriados locais)
 *   GET      /meu-ponto                  → marcações de hoje (o ponto é registrado só no terminal de ponto)
 *   POST    /registros-ponto/ajustar     → gestor inclui/desconsidera marcações ou abona, com motivo
 *   POST    /admissoes/:id/concluir      → valida e cria o funcionário
 *   POST    /contracheques/gerar         → calcula os contracheques da competência
 *   POST    /contracheques/:id/fechar    → trava o contracheque
 */
import { pendenciasDaAdmissao, type Admissao } from '@/lib/rh/admissao'
import {
  CONFIG_FOLHA_PADRAO,
  calcularContracheque,
  completarConfigFolha,
  diasDeContratoNoMes,
  regraDoCargo,
  validarConfigFolha,
  type ConfigFolha,
  type GrauInsalubridade,
  type RegraComissao,
  type RegraSalario,
} from '@/lib/rh/folha'
import { JORNADA_VAZIA, validarJornada, type Jornada } from '@/lib/rh/jornadas'
import { interpretarSerieSalarioMinimo, urlSalarioMinimoBc, type SalarioMinimoOficial } from '@/lib/rh/salario-minimo-bc'
import { datasDeFolga, feriadosDoAno, validarFeriadoLocal, type CalendarioAno, type DecisaoFeriado } from '@/lib/rh/feriados'
import {
  TIPOS_ABONO,
  apurarMes,
  batidasEfetivas,
  ordenarBatidas,
  planejarAjustes,
  proximaMarcacao,
  validarBatida,
  type AjustePonto,
  type RegistroPonto,
} from '@/lib/rh/ponto'
import { alterarBanco, colecao, hashSenha, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { contasDaPessoa, gravarContasDaPessoa, type ContaBancariaPessoa } from '@/lib/servidor/contas-pessoa'
import { comissaoDoFuncionario } from '@/lib/servidor/vendas-gestao'
import { completarConfigComissao, descreverRegra, type ConfigComissaoVendas } from '@/lib/vendas/comissao'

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
  return completarConfigFolha(banco.configFolha as Partial<ConfigFolha> | undefined)
}

function calendarioDoAno(banco: Banco, ano: number): CalendarioAno {
  const salvo = ((banco.calendarioFeriados ?? {}) as Record<string, CalendarioAno>)[String(ano)]
  return { decisoes: salvo?.decisoes ?? {}, locais: salvo?.locais ?? [] }
}

/** Feriados de folga da competência (AAAA-MM), para o ponto e o VA/VT. */
export function feriadosFolgaDoMes(banco: Banco, competencia: string): string[] {
  const ano = Number(competencia.slice(0, 4))
  return datasDeFolga(feriadosDoAno(ano, calendarioDoAno(banco, ano))).filter((d) => d.startsWith(competencia))
}

/** Consulta ao BC guardada por 6 horas (a série muda no máximo uma vez por mês). */
let cacheSalarioMinimo: { em: number; dado: SalarioMinimoOficial } | null = null

async function salarioMinimoDoBancoCentral(): Promise<SalarioMinimoOficial | null> {
  if (cacheSalarioMinimo && Date.now() - cacheSalarioMinimo.em < 6 * 60 * 60 * 1000) return cacheSalarioMinimo.dado
  try {
    const resposta = await fetch(urlSalarioMinimoBc(), { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000), cache: 'no-store' })
    if (!resposta.ok) return null
    const dado = interpretarSerieSalarioMinimo(await resposta.json())
    if (dado) cacheSalarioMinimo = { em: Date.now(), dado }
    return dado
  } catch {
    return null
  }
}

function somenteDigitos(v: unknown) {
  return String(v ?? '').replace(/\D/g, '')
}

export async function tratarPessoas(
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro,
  ehAdmin: boolean
): Promise<Resposta | null> {
  const [recurso, id, acao] = segmentos

  // Calendário de feriados do ano: decisões (trabalha/folga) e feriados estaduais/municipais.
  if (recurso === 'feriados' && id && !acao) {
    const ano = Number(id)
    if (!Number.isInteger(ano) || ano < 2000 || ano > 2100) return falha('Ano inválido.')
    if (metodo === 'GET') {
      const banco = await lerBanco()
      const cal = calendarioDoAno(banco, ano)
      return { corpo: { ano, feriados: feriadosDoAno(ano, cal), calendario: cal } }
    }
    if (metodo === 'PUT') {
      const decisoes: Record<string, DecisaoFeriado> = {}
      for (const [data, d] of Object.entries((corpo.decisoes ?? {}) as Record<string, unknown>)) {
        if (data.startsWith(`${ano}-`) && (d === 'folga' || d === 'trabalha')) decisoes[data] = d
      }
      const locais: CalendarioAno['locais'] = []
      for (const f of Array.isArray(corpo.locais) ? (corpo.locais as Record<string, unknown>[]) : []) {
        const local = { data: String(f.data ?? ''), nome: String(f.nome ?? '').trim().slice(0, 80), tipo: f.tipo === 'municipal' ? ('municipal' as const) : ('estadual' as const) }
        const erro = validarFeriadoLocal(local, ano)
        if (erro) return falha(`${local.nome || 'Feriado local'}: ${erro}`)
        locais.push(local)
      }
      const cal: CalendarioAno = { decisoes, locais }
      await alterarBanco((banco) => {
        const todos = (banco.calendarioFeriados ?? {}) as Record<string, CalendarioAno>
        todos[String(ano)] = cal
        banco.calendarioFeriados = todos
      })
      return { corpo: { ano, feriados: feriadosDoAno(ano, cal), calendario: cal, ok: true } }
    }
    return null
  }

  // Regras de comissão: são as de Configurações › Vendas › Comissão (cadastro único).
  // Esta rota só lista, para a regra de salário escolher e o RH não precisar de acesso a Configurações.
  if (recurso === 'regras-comissao') {
    if (metodo !== 'GET') return falha('As regras de comissão são cadastradas em Configurações › Vendas › Comissão de Vendas.', 405)
    const banco = await lerBanco()
    const config = completarConfigComissao(banco.configComissaoVendas as Partial<ConfigComissaoVendas>)
    const regras = config.regras.map((r) => ({ id: r.id, nome: r.nome, descricao: descreverRegra(r) }))
    return { corpo: { regras, ativo: config.ativo, total: regras.length } }
  }

  // Salário mínimo publicado pelo Banco Central (só consulta; quem salva é o RH).
  if (recurso === 'configuracoes-rh' && id === 'salario-minimo-oficial') {
    if (metodo !== 'GET') return null
    const oficial = await salarioMinimoDoBancoCentral()
    if (!oficial) return falha('Não foi possível consultar o Banco Central agora. Tente de novo mais tarde ou digite o valor.', 502)
    return { corpo: { ...oficial, fonte: 'Banco Central do Brasil (SGS, série 1619)' } }
  }

  if (recurso === 'configuracoes-rh') {
    if (metodo === 'GET') {
      const banco = await lerBanco()
      return { corpo: { config: configFolha(banco), padrao: CONFIG_FOLHA_PADRAO } }
    }
    if (metodo === 'PUT' || metodo === 'PATCH') {
      const nova = completarConfigFolha(corpo as Partial<ConfigFolha>)
      const erro = validarConfigFolha(nova)
      if (erro) return falha(erro)
      await alterarBanco((banco) => {
        banco.configFolha = nova
      })
      return { corpo: { config: nova, ok: true } }
    }
    return null
  }

  // Meu ponto: quem está logado consulta as próprias marcações de hoje.
  if (recurso === 'meu-ponto' && !id) {
    const funcionarioId = String(usuario.id ?? '')
    const { data, hora } = agoraLocal()
    if (metodo === 'GET') {
      const banco = await lerBanco()
      const funcionario = colecao(banco, 'funcionarios').find((f) => f.id === funcionarioId && !f.externo)
      if (!funcionario) return { corpo: { funcionario: null } }
      const registro = colecao(banco, 'registrosPonto').find((r) => r.funcionarioId === funcionarioId && r.data === data)
      const batidas = ordenarBatidas((registro?.batidas as string[]) ?? [])
      const jornada = colecao(banco, 'jornadas').find((j) => j.id === funcionario.jornadaId)
      return {
        corpo: {
          funcionario: { id: funcionario.id, nome: funcionario.nome },
          data,
          hora,
          batidas,
          proxima: proximaMarcacao(batidas),
          jornada: jornada ? String(jornada.nome ?? '') : null,
        },
      }
    }
    if (metodo === 'POST') {
      // O ponto só é registrado no terminal de ponto (/terminal-ponto), com a digital.
      return { corpo: { mensagem: 'Registre o ponto no terminal de ponto.' }, status: 405 }
    }
    return null
  }

  // Gestão do ponto: o gestor inclui ou desconsidera marcações e abona faltas, sempre com motivo.
  // As marcações originais não se apagam (Portaria 671/2021).
  if (recurso === 'registros-ponto' && id === 'ajustar' && metodo === 'POST') {
    const funcionarioId = String(corpo.funcionarioId ?? '')
    const data = String(corpo.data ?? '').slice(0, 10)
    const motivo = String(corpo.motivo ?? '').trim()
    if (!funcionarioId || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return falha('Informe o funcionário e a data.')
    if (data > agoraLocal().data) return falha('Não é possível ajustar o ponto de um dia que ainda não chegou.')
    if (funcionarioId === usuario.id && !ehAdmin) return falha('Você não pode ajustar o seu próprio ponto. Peça ao seu gestor.', 403)
    const desejadas = Array.isArray(corpo.batidas) ? (corpo.batidas as unknown[]).map(String) : []
    if (desejadas.some((h) => validarBatida(h))) return falha('Horário inválido. Use HH:MM.')
    if (new Set(desejadas).size !== desejadas.length) return falha('Há marcações repetidas.')
    const pedidoAbono = corpo.abono as { tipo?: string; motivo?: string } | null | undefined
    if (pedidoAbono && !TIPOS_ABONO.some((t) => t.valor === pedidoAbono.tipo)) return falha('Escolha o tipo do abono.')
    let mensagemErro = ''
    const registro = await alterarBanco((banco) => {
      if (!colecao(banco, 'funcionarios').some((f) => f.id === funcionarioId)) {
        mensagemErro = 'Funcionário não encontrado.'
        return null
      }
      const registros = colecao(banco, 'registrosPonto')
      let r = registros.find((x) => x.funcionarioId === funcionarioId && x.data === data)
      const atuais = ordenarBatidas((r?.batidas as string[]) ?? [])
      const mudancas = planejarAjustes(atuais, ordenarBatidas(desejadas))
      const abonoAtual = (r?.abono as { tipo?: string } | null | undefined) ?? null
      const mudaAbono = (abonoAtual?.tipo ?? null) !== (pedidoAbono?.tipo ?? null)
      if (!mudancas.length && !mudaAbono) {
        mensagemErro = 'Nada mudou neste dia.'
        return null
      }
      if (!motivo) {
        mensagemErro = 'Informe o motivo do ajuste (fica registrado no histórico do ponto).'
        return null
      }
      if (!r) {
        r = { id: novoId(), funcionarioId, data, batidas: [], originais: [], nsr: {}, ajustes: [], abono: null, observacao: null }
        registros.push(r)
      }
      // Registros antigos (antes do histórico): as marcações que existiam viram as originais.
      if (!Array.isArray(r.originais)) r.originais = [...atuais]
      const em = new Date().toISOString()
      const por = String(usuario.nome ?? usuario.id ?? '')
      const ajustes = [...((r.ajustes as AjustePonto[]) ?? []), ...mudancas.map((m) => ({ ...m, motivo, por, em }))]
      r.ajustes = ajustes
      r.batidas = batidasEfetivas(r.originais as string[], ajustes)
      if (mudaAbono) {
        r.abono = pedidoAbono ? { tipo: pedidoAbono.tipo, motivo, por, em } : null
      }
      r.observacao = motivo
      return r
    })
    if (!registro) return falha(mensagemErro, mensagemErro === 'Funcionário não encontrado.' ? 404 : 400)
    return { corpo: { registro } }
  }

  // Jornada: as regras da CLT valem também no servidor (a tela confere, o servidor garante).
  if (recurso === 'jornadas' && (metodo === 'POST' || metodo === 'PUT' || metodo === 'PATCH') && !acao) {
    const existente = id ? colecao(await lerBanco(), 'jornadas').find((j) => j.id === id) : undefined
    const final = { ...JORNADA_VAZIA, ...(existente ?? {}), ...corpo } as Omit<Jornada, 'id'>
    const erros = validarJornada(final)
    const primeiro = Object.values(erros)[0]
    if (primeiro) return falha(primeiro)
    return null
  }

  if (recurso === 'registros-ponto' && metodo !== 'GET') {
    return falha('As marcações de ponto não se apagam nem se editam (Portaria 671/2021). Use “Ajustar” na tela Controle de ponto.', 405)
  }

  if (recurso === 'admissoes' && id && acao === 'concluir' && metodo === 'POST') {
    let mensagemErro = ''
    let statusErro = 400
    // O acesso ao sistema não é liberado aqui: vira um pedido para o Administrador
    // (tela Aprovações pendentes). A senha é a que o contratado definiu pelo link ou,
    // na admissão feita pelo RH, a senha inicial informada na tela.
    const pedidoAcesso = (corpo.acesso ?? {}) as { habilitado?: boolean; senha?: string }
    const senhaDoRh = pedidoAcesso.habilitado ? String(pedidoAcesso.senha ?? '') : ''
    if (pedidoAcesso.habilitado && senhaDoRh.length < 6) return falha('A senha de acesso precisa ter pelo menos 6 caracteres.')
    const observacaoAprovacao = String(corpo.observacaoAprovacao ?? '').trim().slice(0, 1000)
    const resultado = await alterarBanco((banco) => {
      const adm = colecao(banco, 'admissoes').find((a) => a.id === id) as (Registro & Admissao & { senhaHash?: string | null }) | undefined
      if (!adm) {
        mensagemErro = 'Admissão não encontrada.'
        statusErro = 404
        return null
      }
      if (adm.status === 'concluida') {
        mensagemErro = 'Esta admissão já foi aprovada.'
        statusErro = 409
        return null
      }
      if (adm.status === 'aguardando_contratado') {
        mensagemErro = 'O contratado ainda não enviou os dados pelo link. Aguarde o envio para conferir e aprovar.'
        statusErro = 409
        return null
      }
      if (adm.status === 'cancelada') {
        mensagemErro = 'Esta admissão foi cancelada.'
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
        sexo: adm.sexo || null,
        racaCor: adm.racaCor || null,
        estadoCivil: adm.estadoCivil || null,
        grauInstrucao: adm.grauInstrucao || null,
        nacionalidade: adm.nacionalidade || null,
        dependentesIrrf: Number(adm.dependentesIrrf) || 0,
        optaValeTransporte: !!adm.optaValeTransporte,
        filhosMenores14: Number(adm.filhosMenores14) || 0,
        contatoEmergencia: adm.emergenciaNome
          ? { nome: adm.emergenciaNome, telefone: adm.emergenciaTelefone || '', parentesco: adm.emergenciaParentesco || '' }
          : null,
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
        // O funcionário é o usuário: entra pelo CPF com as telas do cargo, depois que o Administrador aprovar.
        acesso: {
          habilitado: false,
          senhaHash: senhaDoRh ? hashSenha(senhaDoRh) : adm.senhaHash ?? null,
          paginasExtras: [],
          permissoesExtras: [],
          ...(senhaDoRh || adm.senhaHash
            ? {
                aprovacao: {
                  status: 'pendente',
                  solicitadoEm: agora,
                  solicitadoPor: String(usuario.nome ?? usuario.id),
                  observacao: observacaoAprovacao,
                },
              }
            : {}),
        },
        createdAt: agora,
        updatedAt: agora,
      }
      funcionarios.push(funcionario)
      // Conta do salário e PIX: vão para o cadastro único de contas da pessoa (por CPF), sem
      // copiar no funcionário. Se a pessoa já é cliente/fornecedor com outras contas, elas ficam.
      if (adm.banco || adm.conta || adm.chavePix) {
        const atuais = contasDaPessoa(banco, cpf)
        const mesmaConta = (c: ContaBancariaPessoa) =>
          somenteDigitos(c.agencia) === somenteDigitos(adm.agencia) && somenteDigitos(c.conta) === somenteDigitos(adm.conta) && (c.banco ?? '') === adm.banco
        const contaSalario: ContaBancariaPessoa = {
          apelido: 'Salário',
          banco: adm.banco,
          agencia: adm.agencia,
          conta: adm.conta,
          digitoConta: adm.digitoConta,
          tipoConta: adm.tipoConta,
          pix: adm.chavePix,
          favorecido: adm.nome.trim(),
          documentoFavorecido: cpf,
          principal: true,
        }
        gravarContasDaPessoa(banco, cpf, [contaSalario, ...atuais.filter((c) => !mesmaConta(c)).map((c) => ({ ...c, principal: false }))])
      }
      adm.status = 'concluida'
      adm.funcionarioId = funcionario.id
      adm.concluidaEm = agora
      adm.aprovadaPor = String(usuario.nome ?? usuario.id)
      // O link e a senha não ficam mais na admissão.
      adm.linkToken = null
      adm.linkExpiraEm = null
      delete adm.senhaHash
      return { admissao: adm, funcionario }
    })
    if (!resultado) return falha(mensagemErro, statusErro)
    return { corpo: resultado }
  }

  if (recurso === 'contracheques' && id === 'gerar' && metodo === 'POST') {
    const competencia = String(corpo.competencia ?? '')
    if (!/^\d{4}-\d{2}$/.test(competencia)) return falha('Informe a competência (mês/ano).')
    const { data: hoje } = agoraLocal()
    const gerados = await alterarBanco((banco) => {
      const config = configFolha(banco)
      const contracheques = colecao(banco, 'contracheques')
      const fechados = new Set(
        contracheques.filter((c) => c.competencia === competencia && c.status === 'fechado').map((c) => c.funcionarioId)
      )
      banco.contracheques = contracheques.filter((c) => !(c.competencia === competencia && c.status !== 'fechado'))
      const lista = colecao(banco, 'contracheques')
      const regras = colecao(banco, 'regrasSalario') as unknown as RegraSalario[]
      const jornadas = colecao(banco, 'jornadas') as unknown as Jornada[]
      const registros = colecao(banco, 'registrosPonto')
      const novos: Registro[] = []
      for (const f of colecao(banco, 'funcionarios')) {
        if (fechados.has(f.id)) continue
        const admissao = (f.dataAdmissao as string) || null
        const desligamento = (f.dataDesligamento as string) || null
        if (!diasDeContratoNoMes(competencia, admissao, desligamento)) continue
        const regra = regraDoCargo(regras, f.cargoId as string | undefined)
        // Comissão pelas vendas do mês (mesmo cálculo de Relatórios › Comissão).
        const vendas = comissaoDoFuncionario(banco, String(f.id), competencia)
        const comissao: RegraComissao | null = vendas
          ? { id: vendas.regra.id, nome: vendas.regra.nome, tipo: vendas.regra.tipo, percentual: vendas.regra.percentual, faixas: vendas.regra.faixas }
          : null
        const jornada = jornadas.find((j) => j.id === f.jornadaId) ?? null
        const apuracao = jornada
          ? apurarMes(
              competencia,
              registros
                .filter((r) => r.funcionarioId === f.id && String(r.data).startsWith(competencia))
                .map((r) => ({ data: String(r.data), batidas: (r.batidas as string[]) ?? [], abono: (r.abono as RegistroPonto['abono']) ?? null })),
              jornada,
              { hoje, admissao, desligamento, feriadosFolga: feriadosFolgaDoMes(banco, competencia) }
            )
          : null
        const baseComissao = vendas?.base ?? 0
        const calculado = calcularContracheque({
          competencia,
          funcionario: {
            id: f.id,
            nome: String(f.nome),
            cargo: (f.cargo as string) ?? '',
            salario: (f.salario as number) ?? null,
            dataAdmissao: admissao,
            dataDesligamento: desligamento,
            dependentesIrrf: (f.dependentesIrrf as number) ?? 0,
            optaValeTransporte: !!f.optaValeTransporte,
          },
          adicionaisCargo: (() => {
            const cargo = colecao(banco, 'cargos').find((c) => c.id === f.cargoId)
            return cargo ? { insalubridade: (cargo.insalubridade as GrauInsalubridade) ?? 'nao', periculosidade: !!cargo.periculosidade } : null
          })(),
          regra,
          comissao,
          config,
          apuracao,
          baseComissao,
          valorComissao: vendas?.comissao,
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
