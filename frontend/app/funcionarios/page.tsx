'use client'

/**
 * Cadastro de funcionários (Cadastros › Funcionários).
 * O CPF é compartilhado com clientes, fornecedores e transportadoras: ao sair do
 * campo CPF, /funcionarios/por-documento informa se a pessoa já existe — se existir
 * em outra entidade os dados são importados; se já for funcionário, bloqueia duplicar.
 */
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { CampoBuscaLista } from '@/components/compartilhado/campo-busca-lista'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Modal } from '@/components/ui/modal'
import { usePermissao } from '@/hooks/use-permissao'
import { useConsultaDocumento } from '@/hooks/use-consulta-documento'
import { clienteHttp } from '@/services/api'
import { mascaraCpf, normalizarCpf } from '@/lib/documentos'
import { filtrarCadastroPessoa } from '@/lib/normalizar-busca'
import { mesclarTexto } from '@/lib/mesclar-pre-preenchimento'
import { cn } from '@/lib/utils'
import { SelectNativo } from '@/components/pessoas/comum'
import { resumoJornada, type Jornada } from '@/lib/rh/jornadas'
import type { Cargo } from '@/lib/rh/desempenho'
import {
  CONTRATOS_EXPERIENCIA_SUGERIDOS,
  FORM_FUNCIONARIO_VAZIO,
  ROTULOS_SITUACAO,
  TIPOS_DESLIGAMENTO,
  fimDaExperiencia,
  formParaCorpoFuncionario,
  funcionarioParaForm,
  interpretarContratoExperiencia,
  situacaoFuncionario,
  validarFormFuncionario,
  type ErrosFuncionario,
  type FormFuncionario,
  type Funcionario,
} from '@/lib/funcionarios'

type Empresa = { id: string; name: string; active?: boolean }

type Aviso = { tipo: 'duplicado' | 'importado'; mensagem: string; funcionarioId?: string }

const ID_FORM = 'form-funcionario'

function hojeIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function dataBr(iso: string | null | undefined) {
  if (!iso) return '—'
  const [a, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${a}`
}

function extrairMensagem(erro: unknown, padrao: string) {
  const r = (erro as { response?: { data?: { mensagem?: string } } })?.response
  return r?.data?.mensagem || padrao
}

/** Botões de atalho para preencher um campo com um valor comum. */
function AtalhosDeValor({
  rotulo,
  valores,
  aoEscolher,
  valorAtual,
  disabled,
}: {
  rotulo: string
  valores: readonly string[]
  aoEscolher: (v: string) => void
  valorAtual: string
  disabled?: boolean
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={rotulo}>
      <span className="text-xs text-muted-foreground">Comuns:</span>
      {valores.map((v) => (
        <button
          key={v}
          type="button"
          disabled={disabled}
          onClick={() => aoEscolher(v)}
          aria-pressed={valorAtual === v}
          className={cn(
            'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
            valorAtual === v
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-border hover:bg-accent'
          )}
        >
          {v}
        </button>
      ))}
    </div>
  )
}

function ConteudoDaPaginaDeFuncionarios() {
  const podeCriar = usePermissao('funcionarios:create')
  const podeEditar = usePermissao('funcionarios:edit')

  const [lista, setLista] = useState<Funcionario[]>([])
  const [empresas, setEmpresas] = useState<Empresa[]>([])
  const [cargos, setCargos] = useState<Cargo[]>([])
  const [jornadas, setJornadas] = useState<Jornada[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erroLista, setErroLista] = useState('')
  const [busca, setBusca] = useState('')

  const [modalAberto, setModalAberto] = useState(false)
  const [idEmEdicao, setIdEmEdicao] = useState<string | null>(null)
  const [form, setForm] = useState<FormFuncionario>(FORM_FUNCIONARIO_VAZIO)
  const [tocados, setTocados] = useState<Set<string>>(new Set())
  const [tentouSalvar, setTentouSalvar] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erroSalvar, setErroSalvar] = useState('')
  const [aviso, setAviso] = useState<Aviso | null>(null)
  const [mensagem, setMensagem] = useState('')

  const formRef = useRef(form)
  formRef.current = form
  const modoEdicaoRef = useRef(false)
  modoEdicaoRef.current = idEmEdicao !== null

  const carregar = useCallback(async () => {
    setCarregando(true)
    try {
      const [rf, re, rc, rj] = await Promise.all([
        clienteHttp.get<{ funcionarios?: Funcionario[] }>('/funcionarios'),
        clienteHttp.get<{ empresas?: Empresa[] }>('/companies'),
        clienteHttp.get<{ cargos?: Cargo[] }>('/cargos'),
        clienteHttp.get<{ jornadas?: Jornada[] }>('/jornadas'),
      ])
      setLista(rf.data.funcionarios ?? [])
      setEmpresas((re.data.empresas ?? []).filter((e) => e.active !== false))
      setCargos((rc.data.cargos ?? []).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')))
      setJornadas((rj.data.jornadas ?? []).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')))
      setErroLista('')
    } catch (e) {
      setErroLista(extrairMensagem(e, 'Não foi possível carregar os funcionários.'))
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    carregar()
  }, [carregar])

  const tocarCampo = useCallback((campo: string) => {
    setTocados((t) => (t.has(campo) ? t : new Set(t).add(campo)))
  }, [])

  const { aoSairDocumento, verificandoDocumento, resetarConsulta } = useConsultaDocumento({
    getForm: () => ({ documento: formRef.current.cpf, tipo: 'PF' }),
    getModoEdicao: () => modoEdicaoRef.current,
    endpointPorDocumento: '/funcionarios/por-documento',
    tocarCampo: () => tocarCampo('cpf'),
    aoAplicarDadosCnpj: () => {},
    aoProcessarResposta: (data) => {
      if (!data.encontrado) {
        setAviso(null)
        return
      }
      if (data.temPapelFuncionario) {
        setAviso({
          tipo: 'duplicado',
          funcionarioId: data.pessoa?.id,
          mensagem: `CPF já cadastrado como funcionário: ${data.pessoa?.nome}.`,
        })
        return
      }
      setAviso({
        tipo: 'importado',
        mensagem: `Pessoa já cadastrada no sistema (${(data.papeis ?? []).join(', ')}): ${data.pessoa?.nome}. O nome foi trazido do cadastro existente — não será criado outro cadastro de pessoa.`,
      })
      if (data.pessoa?.nome) {
        setForm((f) => ({ ...f, nome: mesclarTexto(f.nome, String(data.pessoa?.nome)) }))
      }
    },
  })

  const erros: ErrosFuncionario = useMemo(() => validarFormFuncionario(form), [form])
  const cpfDuplicado = aviso?.tipo === 'duplicado'

  function erroVisivel(campo: keyof FormFuncionario): string | undefined {
    if (campo === 'cpf' && cpfDuplicado) return aviso?.mensagem
    if (!tentouSalvar && !tocados.has(campo)) return undefined
    return erros[campo]
  }

  function set<K extends keyof FormFuncionario>(campo: K, valor: FormFuncionario[K]) {
    setForm((f) => ({ ...f, [campo]: valor }))
  }

  function abrirNovo() {
    resetarConsulta()
    setIdEmEdicao(null)
    setForm({ ...FORM_FUNCIONARIO_VAZIO, empresaIds: empresas.length === 1 ? [empresas[0].id] : [] })
    setTocados(new Set())
    setTentouSalvar(false)
    setErroSalvar('')
    setAviso(null)
    setModalAberto(true)
  }

  function abrirEdicao(f: Funcionario) {
    resetarConsulta()
    setIdEmEdicao(f.id)
    setForm(funcionarioParaForm(f))
    setTocados(new Set())
    setTentouSalvar(false)
    setErroSalvar('')
    setAviso(null)
    setModalAberto(true)
  }

  function fecharModal() {
    if (salvando) return
    setModalAberto(false)
  }

  function alternarEmpresa(id: string) {
    tocarCampo('empresaIds')
    setForm((f) => ({
      ...f,
      empresaIds: f.empresaIds.includes(id) ? f.empresaIds.filter((e) => e !== id) : [...f.empresaIds, id],
    }))
  }

  async function salvar(evento: FormEvent) {
    evento.preventDefault()
    setTentouSalvar(true)
    if (Object.keys(erros).length || cpfDuplicado) {
      setErroSalvar('Corrija os campos destacados antes de salvar.')
      return
    }
    setSalvando(true)
    setErroSalvar('')
    try {
      const corpo = formParaCorpoFuncionario(form, {
        cargo: cargos.find((c) => c.id === form.cargoId)?.nome,
        jornada: jornadas.find((j) => j.id === form.jornadaId)?.nome,
      })
      if (idEmEdicao) await clienteHttp.put(`/funcionarios/${idEmEdicao}`, corpo)
      else await clienteHttp.post('/funcionarios', corpo)
      setModalAberto(false)
      setMensagem(idEmEdicao ? `Funcionário ${corpo.nome} atualizado.` : `Funcionário ${corpo.nome} cadastrado.`)
      await carregar()
    } catch (e) {
      setErroSalvar(extrairMensagem(e, 'Não foi possível salvar o funcionário.'))
    } finally {
      setSalvando(false)
    }
  }

  const hoje = hojeIso()
  const filtrados = useMemo(
    () =>
      filtrarCadastroPessoa(
        lista.map((f) => ({ ...f, nomeFantasia: f.cargo })),
        busca
      ).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    [lista, busca]
  )
  const nomeEmpresa = useMemo(() => new Map(empresas.map((e) => [e.id, e.name])), [empresas])

  const contrato = interpretarContratoExperiencia(form.contratoExperiencia)
  const fimExperiencia = fimDaExperiencia(form.dataAdmissao, form.contratoExperiencia)
  const somenteLeitura = idEmEdicao ? !podeEditar : !podeCriar
  const bloqueado = salvando || somenteLeitura
  const errosAtivos = tentouSalvar
    ? (Object.entries(erros) as [keyof FormFuncionario, string][]).filter(([, msg]) => msg)
    : []

  return (
    <div className="space-y-4">
      {mensagem && (
        <p role="status" className="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
          ✓ {mensagem}
        </p>
      )}

      <Modal
        aberto={modalAberto}
        aoFechar={fecharModal}
        titulo={idEmEdicao ? `Editar funcionário — ${form.nome || 'sem nome'}` : 'Novo funcionário'}
        descricao="Campos com * são obrigatórios. Se o CPF já existir como cliente, fornecedor ou transportadora, os dados são reaproveitados."
        largura="3xl"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={fecharModal} disabled={salvando}>
              Cancelar
            </Button>
            {!somenteLeitura && (
              <BotaoPrimario type="submit" form={ID_FORM} disabled={salvando || cpfDuplicado}>
                {salvando ? 'Salvando...' : idEmEdicao ? 'Salvar alterações' : 'Cadastrar funcionário'}
              </BotaoPrimario>
            )}
          </>
        }
      >
        <form id={ID_FORM} onSubmit={salvar} noValidate className="space-y-6">
          {erroSalvar && (
            <div role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <p className="font-medium">{erroSalvar}</p>
              {errosAtivos.length > 0 && (
                <ul className="mt-1 list-disc pl-5">
                  {errosAtivos.map(([campo, msg]) => (
                    <li key={campo}>{msg}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <fieldset className="space-y-3" disabled={bloqueado}>
            <legend className="mb-2 text-sm font-semibold">Identificação</legend>
            <div className="grid gap-3 sm:grid-cols-[14rem_1fr]">
              <div>
                <InputPadrao
                  rotulo="CPF"
                  name="cpf"
                  obrigatorio
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="000.000.000-00"
                  value={form.cpf}
                  disabled={bloqueado || idEmEdicao !== null}
                  onChange={(e) => {
                    setAviso(null)
                    set('cpf', mascaraCpf(e.target.value))
                  }}
                  onBlur={() => {
                    tocarCampo('cpf')
                    aoSairDocumento()
                  }}
                  mensagemDeErro={erroVisivel('cpf')}
                />
                {verificandoDocumento && (
                  <p className="mt-1 text-xs text-muted-foreground">Verificando CPF no sistema…</p>
                )}
                {idEmEdicao && (
                  <p className="mt-1 text-xs text-muted-foreground">O CPF não pode ser alterado após o cadastro.</p>
                )}
              </div>
              <InputPadrao
                rotulo="Nome"
                name="nome"
                obrigatorio
                placeholder="Nome completo"
                value={form.nome}
                onChange={(e) => set('nome', e.target.value)}
                onBlur={() => tocarCampo('nome')}
                mensagemDeErro={erroVisivel('nome')}
              />
            </div>
            {aviso?.tipo === 'importado' && (
              <p role="status" className="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
                ℹ {aviso.mensagem}
              </p>
            )}
            {cpfDuplicado && aviso?.funcionarioId && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const existente = lista.find((f) => f.id === aviso.funcionarioId)
                  if (existente) abrirEdicao(existente)
                }}
              >
                Abrir o cadastro existente
              </Button>
            )}
          </fieldset>

          <fieldset className="space-y-3" disabled={bloqueado}>
            <legend className="mb-2 text-sm font-semibold">Contrato</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <SelectNativo
                rotulo="Cargo"
                name="cargoId"
                obrigatorio
                valor={form.cargoId}
                aoMudar={(v) => {
                  tocarCampo('cargoId')
                  set('cargoId', v)
                }}
                opcoes={cargos.map((c) => ({ valor: c.id, rotulo: c.nome }))}
                placeholder={cargos.length ? 'Selecione o cargo...' : 'Nenhum cargo cadastrado'}
                mensagemDeErro={erroVisivel('cargoId')}
                dica={
                  cargos.length ? undefined : (
                    <>Cadastre em <a className="text-primary underline" href="/pessoas/cargos">Pessoas › Cargos</a>.</>
                  )
                }
              />
              <InputPadrao
                rotulo="Data de admissão"
                name="dataAdmissao"
                type="date"
                obrigatorio
                value={form.dataAdmissao}
                onChange={(e) => set('dataAdmissao', e.target.value)}
                onBlur={() => tocarCampo('dataAdmissao')}
                mensagemDeErro={erroVisivel('dataAdmissao')}
              />
            </div>

            <div className="space-y-1.5" role="group" aria-labelledby="rotulo-empresas">
              <p id="rotulo-empresas" className="text-sm font-medium">
                Empresas<span className="ml-0.5 text-destructive">*</span>
                <span className="ml-2 text-xs font-normal text-muted-foreground">marque uma ou mais</span>
              </p>
              {empresas.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhuma empresa ativa cadastrada.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {empresas.map((e) => {
                    const marcada = form.empresaIds.includes(e.id)
                    return (
                      <label
                        key={e.id}
                        htmlFor={`empresa-${e.id}`}
                        className={cn(
                          'flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm',
                          marcada ? 'border-primary bg-primary/5' : 'border-border'
                        )}
                      >
                        <input
                          id={`empresa-${e.id}`}
                          name="empresaIds"
                          type="checkbox"
                          value={e.id}
                          checked={marcada}
                          onChange={() => alternarEmpresa(e.id)}
                          className="size-4"
                        />
                        {e.name}
                      </label>
                    )
                  })}
                </div>
              )}
              {erroVisivel('empresaIds') && <p className="text-sm text-destructive">{erroVisivel('empresaIds')}</p>}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <InputPadrao
                  rotulo="Contrato de experiência (dias)"
                  name="contratoExperiencia"
                  placeholder="Ex.: 30/60 ou 45/45"
                  value={form.contratoExperiencia}
                  onChange={(e) => set('contratoExperiencia', e.target.value)}
                  onBlur={() => tocarCampo('contratoExperiencia')}
                  mensagemDeErro={erroVisivel('contratoExperiencia')}
                />
                <AtalhosDeValor
                  rotulo="Contratos de experiência comuns"
                  valores={CONTRATOS_EXPERIENCIA_SUGERIDOS}
                  valorAtual={form.contratoExperiencia}
                  aoEscolher={(v) => set('contratoExperiencia', v)}
                  disabled={bloqueado}
                />
                {!contrato.erro && contrato.total > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {contrato.total} dias
                    {fimExperiencia ? ` — experiência até ${dataBr(fimExperiencia)}` : ''}
                  </p>
                )}
              </div>
              <InputPadrao
                rotulo="Salário na folha (R$)"
                name="salario"
                inputMode="decimal"
                placeholder="Ex.: 2.500,00"
                value={form.salario}
                onChange={(e) => set('salario', e.target.value)}
                onBlur={() => tocarCampo('salario')}
                mensagemDeErro={erroVisivel('salario')}
              />
            </div>

            <SelectNativo
              className="sm:w-1/2 sm:pr-1.5"
              rotulo="Jornada (escala de trabalho)"
              name="jornadaId"
              valor={form.jornadaId}
              aoMudar={(v) => set('jornadaId', v)}
              opcoes={jornadas.map((j) => ({ valor: j.id, rotulo: j.setor ? `${j.nome} (${j.setor})` : j.nome }))}
              placeholder={jornadas.length ? 'Selecione a jornada...' : 'Nenhuma jornada cadastrada'}
              dica={(() => {
                const j = jornadas.find((x) => x.id === form.jornadaId)
                if (j) return resumoJornada(j)
                if (!jornadas.length) {
                  return <>Cadastre em <a className="text-primary underline" href="/pessoas/jornadas">Pessoas › Jornadas</a>.</>
                }
                return 'Usada no controle de ponto e no contracheque.'
              })()}
            />
          </fieldset>

          <fieldset className="space-y-3 rounded-md border border-border p-3" disabled={bloqueado}>
            <legend className="px-1 text-sm font-semibold">Desligamento</legend>
            <p className="text-xs text-muted-foreground">Preencha só quando o funcionário sair da empresa.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <InputPadrao
                rotulo="Data de desligamento"
                name="dataDesligamento"
                type="date"
                value={form.dataDesligamento}
                onChange={(e) => set('dataDesligamento', e.target.value)}
                onBlur={() => tocarCampo('dataDesligamento')}
                mensagemDeErro={erroVisivel('dataDesligamento')}
              />
              <div className="space-y-1.5" role="radiogroup" aria-labelledby="rotulo-tipo-desligamento">
                <p id="rotulo-tipo-desligamento" className="text-sm font-medium">
                  Tipo do desligamento
                  {form.dataDesligamento && <span className="ml-0.5 text-destructive">*</span>}
                </p>
                <div className="flex flex-col gap-2">
                  {TIPOS_DESLIGAMENTO.map((t) => (
                    <label
                      key={t.valor}
                      htmlFor={`tipo-desligamento-${t.valor}`}
                      className="flex cursor-pointer items-start gap-2 text-sm"
                    >
                      <input
                        id={`tipo-desligamento-${t.valor}`}
                        type="radio"
                        name="tipoDesligamento"
                        value={t.valor}
                        checked={form.tipoDesligamento === t.valor}
                        onChange={() => {
                          tocarCampo('tipoDesligamento')
                          set('tipoDesligamento', t.valor)
                        }}
                        className="mt-0.5 size-4"
                      />
                      <span>
                        {t.rotulo}
                        <span className="block text-xs text-muted-foreground">{t.dica}</span>
                      </span>
                    </label>
                  ))}
                  {form.tipoDesligamento && (
                    <button
                      type="button"
                      className="self-start text-xs text-primary underline"
                      onClick={() => set('tipoDesligamento', '')}
                    >
                      Limpar tipo do desligamento
                    </button>
                  )}
                </div>
                {erroVisivel('tipoDesligamento') && (
                  <p className="text-sm text-destructive">{erroVisivel('tipoDesligamento')}</p>
                )}
              </div>
            </div>
          </fieldset>
        </form>
      </Modal>

      <CardPadrao
        titulo="Funcionários"
        descricao="Funcionários das empresas. O CPF é o mesmo cadastro de pessoa usado em clientes, fornecedores e transportadoras."
        acoes={
          podeCriar && (
            <BotaoPrimario type="button" onClick={abrirNovo}>
              + Novo funcionário
            </BotaoPrimario>
          )
        }
      >
        <div className="mb-4">
          <CampoBuscaLista
            nomeCampo="busca-lista-funcionarios"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por nome, cargo ou CPF..."
          />
        </div>

        {erroLista && (
          <p role="alert" className="mb-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {erroLista}
          </p>
        )}

        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50 text-left">
                <th className="px-2 py-2 font-medium">Nome</th>
                <th className="px-2 py-2 font-medium">CPF</th>
                <th className="px-2 py-2 font-medium">Cargo</th>
                <th className="px-2 py-2 font-medium">Empresas</th>
                <th className="px-2 py-2 font-medium">Admissão</th>
                <th className="px-2 py-2 font-medium">Jornada</th>
                <th className="px-2 py-2 font-medium">Situação</th>
              </tr>
            </thead>
            <tbody>
              {carregando &&
                Array.from({ length: 3 }).map((_, i) => (
                  <tr key={i} className="border-b border-border last:border-0">
                    {Array.from({ length: 7 }).map((__, j) => (
                      <td key={j} className="px-2 py-2">
                        <div className="h-4 animate-pulse rounded bg-muted" />
                      </td>
                    ))}
                  </tr>
                ))}

              {!carregando && filtrados.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-sm text-muted-foreground">
                    {lista.length === 0 ? 'Nenhum funcionário cadastrado.' : 'Nenhum funcionário encontrado.'}
                  </td>
                </tr>
              )}

              {!carregando &&
                filtrados.map((f) => {
                  const situacao = situacaoFuncionario(f, hoje)
                  return (
                    <LinhaTabelaClicavel
                      key={f.id}
                      aoClicar={() => abrirEdicao(f)}
                      ariaLabel={`Abrir funcionário ${f.nome}`}
                    >
                      <td className="min-w-[14rem] px-2 py-2 font-medium">{f.nome}</td>
                      <td className="whitespace-nowrap px-2 py-2 font-mono text-muted-foreground">
                        {f.cpf ? mascaraCpf(normalizarCpf(f.cpf)) : '—'}
                      </td>
                      <td className="px-2 py-2 text-muted-foreground">{f.cargo || '—'}</td>
                      <td className="px-2 py-2 text-muted-foreground">
                        {(f.empresaIds ?? []).map((id) => nomeEmpresa.get(id) ?? id).join(', ') || '—'}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-muted-foreground">{dataBr(f.dataAdmissao)}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-muted-foreground">
                        {jornadas.find((j) => j.id === f.jornadaId)?.nome ?? (f.escalaTrabalho || '—')}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2">
                        <BadgeStatus variante={situacao === 'desligado' ? 'inativo' : 'ativo'}>
                          {ROTULOS_SITUACAO[situacao]}
                        </BadgeStatus>
                        {situacao === 'desligado' && f.dataDesligamento && (
                          <span className="ml-1 text-xs text-muted-foreground">em {dataBr(f.dataDesligamento)}</span>
                        )}
                      </td>
                    </LinhaTabelaClicavel>
                  )
                })}
            </tbody>
          </table>
        </div>

        {!carregando && lista.length > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            {filtrados.length} de {lista.length} funcionário{lista.length === 1 ? '' : 's'}
          </p>
        )}
      </CardPadrao>
    </div>
  )
}

export default function PaginaDeFuncionarios() {
  return (
    <ProtegerRota chaveDaPagina="funcionarios">
      <ConteudoDaPaginaDeFuncionarios />
    </ProtegerRota>
  )
}
