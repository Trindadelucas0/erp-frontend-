'use client'

/**
 * Pessoas › Contratação — dados e documentos de admissão do colaborador.
 * Ao concluir, o funcionário é cadastrado automaticamente (Cadastros › Funcionários).
 * O CPF segue o cadastro compartilhado: se a pessoa já existe, os dados são reaproveitados.
 */
import { FormEvent, useMemo, useRef, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { Abas } from '@/components/ui/abas'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Modal } from '@/components/ui/modal'
import { clienteHttp } from '@/services/api'
import { useConsultaDocumento } from '@/hooks/use-consulta-documento'
import { mascaraCpf, mascaraTelefone, mascaraCep } from '@/lib/documentos'
import { mesclarTexto } from '@/lib/mesclar-pre-preenchimento'
import { cn } from '@/lib/utils'
import { AreaTexto, Aviso, LinhaVazia, LinhasCarregando, SelectNativo, Th, dataBr, mensagemDeErroApi, useColecao } from '@/components/pessoas/comum'
import {
  ESTADOS_CIVIS,
  GRAUS_INSTRUCAO,
  RACAS_COR,
  ROTULO_STATUS_ADMISSAO,
  SEXOS,
  validarPis,
  novaAdmissao,
  pendenciasDaAdmissao,
  progressoDocumentos,
  type Admissao,
} from '@/lib/rh/admissao'
import { formatarValor, interpretarValor } from '@/lib/rh/folha'
import { CONTRATOS_EXPERIENCIA_SUGERIDOS } from '@/lib/funcionarios'
import { resumoJornada, type Jornada } from '@/lib/rh/jornadas'
import type { Cargo } from '@/lib/rh/desempenho'

type Empresa = { id: string; name: string; active?: boolean }
type FormAdmissao = Omit<Admissao, 'id' | 'salario'> & { salario: string }
type Aba = 'pessoais' | 'contrato' | 'documentos'

function paraForm(a?: Admissao): FormAdmissao {
  // Admissões antigas não têm os campos novos: completa com os padrões.
  const base = a ? { ...novaAdmissao(), ...a } : { ...novaAdmissao(), id: '' }
  const { id: _id, ...resto } = base
  return { ...resto, cpf: base.cpf ? mascaraCpf(base.cpf) : '', salario: formatarValor(base.salario) }
}

function paraCorpo(f: FormAdmissao): Omit<Admissao, 'id'> {
  const salario = interpretarValor(f.salario)
  return { ...f, cpf: f.cpf.replace(/\D/g, ''), nome: f.nome.trim(), salario: salario == null || Number.isNaN(salario) ? null : salario }
}

function ConteudoContratacao() {
  const admissoes = useColecao<Admissao>('/admissoes', 'admissoes')
  const cargos = useColecao<Cargo>('/cargos', 'cargos')
  const jornadas = useColecao<Jornada>('/jornadas', 'jornadas')
  const empresas = useColecao<Empresa>('/companies', 'empresas')
  const [aberto, setAberto] = useState(false)
  const [idEdicao, setIdEdicao] = useState<string | null>(null)
  const [form, setForm] = useState<FormAdmissao>(paraForm())
  const [aba, setAba] = useState<Aba>('pessoais')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [avisoCpf, setAvisoCpf] = useState<{ tipo: 'info' | 'erro'; texto: string } | null>(null)
  const [criarAcesso, setCriarAcesso] = useState(false)
  const [senhaAcesso, setSenhaAcesso] = useState('')
  const [mensagem, setMensagem] = useState('')
  const formRef = useRef(form)
  formRef.current = form
  const concluida = form.status === 'concluida'
  const travado = concluida || form.status === 'cancelada'

  const { aoSairDocumento, verificandoDocumento, resetarConsulta } = useConsultaDocumento({
    getForm: () => ({ documento: formRef.current.cpf, tipo: 'PF' }),
    getModoEdicao: () => travado,
    endpointPorDocumento: '/funcionarios/por-documento',
    tocarCampo: () => undefined,
    aoAplicarDadosCnpj: () => undefined,
    aoProcessarResposta: (data) => {
      if (!data.encontrado) return setAvisoCpf(null)
      if (data.temPapelFuncionario) {
        return setAvisoCpf({ tipo: 'erro', texto: `Este CPF já é funcionário: ${data.pessoa?.nome}. Não é preciso admitir de novo.` })
      }
      const p = (data.pessoa ?? {}) as Record<string, string | null | undefined>
      setAvisoCpf({ tipo: 'info', texto: `Pessoa já cadastrada (${(data.papeis ?? []).join(', ')}): ${p.nome}. Dados pessoais reaproveitados do cadastro existente.` })
      setForm((f) => ({
        ...f,
        nome: mesclarTexto(f.nome, p.nome ?? ''),
        rg: mesclarTexto(f.rg, p.rg ?? ''),
        dataNascimento: mesclarTexto(f.dataNascimento, p.dataNascimento ?? ''),
        telefone: mesclarTexto(f.telefone, p.telefone ? mascaraTelefone(p.telefone) : ''),
        email: mesclarTexto(f.email, p.email ?? ''),
        cep: mesclarTexto(f.cep, p.cep ? mascaraCep(p.cep) : ''),
        logradouro: mesclarTexto(f.logradouro, p.logradouro ?? ''),
        numero: mesclarTexto(f.numero, p.numero ?? ''),
        bairro: mesclarTexto(f.bairro, p.bairro ?? ''),
        cidade: mesclarTexto(f.cidade, p.cidade ?? ''),
        estado: mesclarTexto(f.estado, p.estado ?? ''),
      }))
    },
  })

  const pendencias = useMemo(() => pendenciasDaAdmissao(paraCorpo(form)), [form])
  const prog = progressoDocumentos(form)
  const cpfDuplicado = avisoCpf?.tipo === 'erro'

  function set<K extends keyof FormAdmissao>(campo: K, valor: FormAdmissao[K]) {
    setForm((f) => ({ ...f, [campo]: valor }))
  }

  function abrir(a?: Admissao) {
    resetarConsulta()
    setIdEdicao(a?.id ?? null)
    setCriarAcesso(false)
    setSenhaAcesso('')
    const f = paraForm(a)
    if (!a && empresas.itens.length === 1) f.empresaIds = [empresas.itens[0].id]
    setForm(f)
    setAba('pessoais')
    setErro('')
    setAvisoCpf(null)
    setAberto(true)
  }

  async function salvarRascunho(): Promise<string | null> {
    const corpo = paraCorpo(form)
    if (idEdicao) {
      await clienteHttp.put(`/admissoes/${idEdicao}`, corpo)
      return idEdicao
    }
    const { data } = await clienteHttp.post<{ id: string }>('/admissoes', corpo)
    setIdEdicao(data.id)
    return data.id
  }

  async function salvar(e?: FormEvent) {
    e?.preventDefault()
    if (!form.nome.trim() && !form.cpf.trim()) return setErro('Informe pelo menos o CPF ou o nome para salvar.')
    setSalvando(true)
    setErro('')
    try {
      await salvarRascunho()
      setMensagem(`Admissão de ${form.nome || form.cpf} salva. Faltam ${pendencias.length} item(ns) para concluir.`)
      setAberto(false)
      await admissoes.recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível salvar.'))
    } finally {
      setSalvando(false)
    }
  }

  async function concluir() {
    if (pendencias.length) return setErro(`Para concluir, falta: ${pendencias.join(', ')}.`)
    if (cpfDuplicado) return setErro(avisoCpf?.texto ?? 'CPF já é funcionário.')
    if (criarAcesso && senhaAcesso.length < 6) return setErro('A senha de acesso precisa ter pelo menos 6 caracteres.')
    setSalvando(true)
    setErro('')
    try {
      const id = await salvarRascunho()
      // A senha vai só na conclusão (não fica gravada na admissão).
      await clienteHttp.post(`/admissoes/${id}/concluir`, { acesso: { habilitado: criarAcesso, senha: criarAcesso ? senhaAcesso : '' } })
      setMensagem(
        `Admissão de ${form.nome} concluída. ${form.nome} já aparece em Cadastros › Funcionários` +
          (criarAcesso ? ' e já pode entrar no sistema com o CPF.' : '.')
      )
      setSenhaAcesso('')
      setAberto(false)
      await admissoes.recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível concluir a admissão.'))
      await admissoes.recarregar()
    } finally {
      setSalvando(false)
    }
  }

  async function cancelarAdmissao() {
    if (!idEdicao) return setAberto(false)
    setSalvando(true)
    try {
      await clienteHttp.put(`/admissoes/${idEdicao}`, { status: 'cancelada' })
      setMensagem(`Admissão de ${form.nome || form.cpf} cancelada.`)
      setAberto(false)
      await admissoes.recarregar()
    } finally {
      setSalvando(false)
    }
  }

  const lista = [...admissoes.itens].sort((a, b) => (a.status === 'em_andamento' ? 0 : 1) - (b.status === 'em_andamento' ? 0 : 1) || (b.dataAdmissao ?? '').localeCompare(a.dataAdmissao ?? ''))
  const nomeCargo = (id: string) => cargos.itens.find((c) => c.id === id)?.nome ?? '—'

  return (
    <div className="space-y-4">
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
      <CardPadrao
        titulo="Contratação"
        descricao="Reúna os dados e documentos de admissão. Ao concluir, o funcionário é cadastrado automaticamente."
        acoes={<BotaoPrimario type="button" onClick={() => abrir()}>+ Nova admissão</BotaoPrimario>}
      >
        {admissoes.erro && <Aviso tipo="erro" className="mb-3">{admissoes.erro}</Aviso>}
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <Th>Nome</Th>
                <Th>CPF</Th>
                <Th>Cargo</Th>
                <Th>Admissão</Th>
                <Th>Documentos</Th>
                <Th>Situação</Th>
              </tr>
            </thead>
            <tbody>
              {admissoes.carregando && <LinhasCarregando colunas={6} />}
              {!admissoes.carregando && !lista.length && <LinhaVazia colunas={6}>Nenhuma admissão. Clique em “+ Nova admissão”.</LinhaVazia>}
              {lista.map((a) => {
                const p = progressoDocumentos(a)
                return (
                  <LinhaTabelaClicavel key={a.id} aoClicar={() => abrir(a)} ariaLabel={`Abrir admissão de ${a.nome || a.cpf}`}>
                    <td className="px-2 py-2 font-medium">{a.nome || '(sem nome)'}</td>
                    <td className="px-2 py-2 font-mono text-muted-foreground">{a.cpf ? mascaraCpf(a.cpf) : '—'}</td>
                    <td className="px-2 py-2">{nomeCargo(a.cargoId)}</td>
                    <td className="px-2 py-2">{dataBr(a.dataAdmissao)}</td>
                    <td className="px-2 py-2">
                      {p.obrigatoriosEntregues}/{p.obrigatorios} obrigatórios · {p.entregues}/{p.total} no total
                    </td>
                    <td className="px-2 py-2">
                      <BadgeStatus variante={a.status === 'concluida' ? 'sucesso' : a.status === 'cancelada' ? 'inativo' : 'pendente'}>
                        {ROTULO_STATUS_ADMISSAO[a.status]}
                      </BadgeStatus>
                    </td>
                  </LinhaTabelaClicavel>
                )
              })}
            </tbody>
          </table>
        </div>
      </CardPadrao>

      <Modal
        aberto={aberto}
        aoFechar={() => !salvando && setAberto(false)}
        titulo={idEdicao ? `Admissão — ${form.nome || form.cpf}` : 'Nova admissão'}
        descricao={concluida ? 'Admissão concluída — o funcionário já foi cadastrado.' : 'Salve quando quiser e continue depois. Conclua quando tudo estiver entregue.'}
        largura="4xl"
        alturaMinimaConteudo="lg"
        rodape={
          travado ? (
            <Button type="button" variant="outline" onClick={() => setAberto(false)}>Fechar</Button>
          ) : (
            <>
              {idEdicao && (
                <Button type="button" variant="outline" className="mr-auto text-destructive" onClick={cancelarAdmissao} disabled={salvando}>
                  Cancelar admissão
                </Button>
              )}
              <Button type="button" variant="outline" onClick={() => setAberto(false)} disabled={salvando}>Fechar</Button>
              <Button type="submit" form="form-admissao" variant="outline" disabled={salvando}>
                {salvando ? 'Salvando...' : 'Salvar e continuar depois'}
              </Button>
              <BotaoPrimario type="button" onClick={concluir} disabled={salvando || cpfDuplicado}>
                Concluir admissão
              </BotaoPrimario>
            </>
          )
        }
      >
        <form id="form-admissao" onSubmit={salvar} noValidate className="space-y-4">
          {erro && <Aviso tipo="erro">{erro}</Aviso>}
          {!travado && (
            <Aviso tipo={pendencias.length ? 'alerta' : 'sucesso'}>
              {pendencias.length ? (
                <>
                  <strong>Para concluir, falta ({pendencias.length}):</strong> {pendencias.join(' · ')}
                </>
              ) : (
                'Tudo pronto. Clique em “Concluir admissão” para cadastrar o funcionário.'
              )}
            </Aviso>
          )}
          <Abas
            abaAtiva={aba}
            aoMudar={(id) => setAba(id as Aba)}
            abas={[
              { id: 'pessoais', rotulo: '1. Dados pessoais' },
              { id: 'contrato', rotulo: '2. Contrato' },
              { id: 'documentos', rotulo: `3. Documentos (${prog.entregues}/${prog.total})` },
            ]}
          />
          <fieldset disabled={travado || salvando} className="space-y-3">
            {aba === 'pessoais' && (
              <>
                <div className="grid gap-3 sm:grid-cols-[14rem_1fr]">
                  <div>
                    <InputPadrao
                      rotulo="CPF"
                      name="cpf"
                      obrigatorio
                      inputMode="numeric"
                      placeholder="000.000.000-00"
                      value={form.cpf}
                      onChange={(e) => { setAvisoCpf(null); set('cpf', mascaraCpf(e.target.value)) }}
                      onBlur={() => aoSairDocumento()}
                      mensagemDeErro={cpfDuplicado ? avisoCpf?.texto : undefined}
                    />
                    {verificandoDocumento && <p className="mt-1 text-xs text-muted-foreground">Verificando CPF no sistema…</p>}
                  </div>
                  <InputPadrao rotulo="Nome completo" name="nome" obrigatorio value={form.nome} onChange={(e) => set('nome', e.target.value)} />
                </div>
                {avisoCpf?.tipo === 'info' && <Aviso>{avisoCpf.texto}</Aviso>}
                <div className="grid gap-3 sm:grid-cols-3">
                  <InputPadrao rotulo="RG" name="rg" value={form.rg} onChange={(e) => set('rg', e.target.value)} />
                  <InputPadrao rotulo="Data de nascimento" name="dataNascimento" type="date" obrigatorio value={form.dataNascimento} onChange={(e) => set('dataNascimento', e.target.value)} />
                  <InputPadrao rotulo="PIS/NIS" name="pis" inputMode="numeric" value={form.pis} onChange={(e) => set('pis', e.target.value)} mensagemDeErro={form.pis && !validarPis(form.pis) ? 'PIS/NIS inválido: confira os 11 dígitos.' : undefined} />
                  <InputPadrao rotulo="Telefone" name="telefone" value={form.telefone} onChange={(e) => set('telefone', mascaraTelefone(e.target.value))} />
                  <InputPadrao rotulo="E-mail" name="email" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} className="sm:col-span-2" />
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <SelectNativo rotulo="Sexo" name="sexo" obrigatorio valor={form.sexo} aoMudar={(v) => set('sexo', v)} opcoes={SEXOS.map((o) => ({ valor: o.valor, rotulo: o.rotulo }))} />
                  <SelectNativo rotulo="Raça/cor" name="racaCor" obrigatorio valor={form.racaCor} aoMudar={(v) => set('racaCor', v)} opcoes={RACAS_COR.map((o) => ({ valor: o.valor, rotulo: o.rotulo }))} />
                  <SelectNativo rotulo="Estado civil" name="estadoCivil" obrigatorio valor={form.estadoCivil} aoMudar={(v) => set('estadoCivil', v)} opcoes={ESTADOS_CIVIS.map((o) => ({ valor: o.valor, rotulo: o.rotulo }))} />
                  <SelectNativo rotulo="Grau de instrução" name="grauInstrucao" obrigatorio valor={form.grauInstrucao} aoMudar={(v) => set('grauInstrucao', v)} opcoes={GRAUS_INSTRUCAO.map((o) => ({ valor: o.valor, rotulo: o.rotulo }))} />
                  <InputPadrao rotulo="Nacionalidade" name="nacionalidade" value={form.nacionalidade} onChange={(e) => set('nacionalidade', e.target.value)} />
                </div>
                <div className="grid gap-3 sm:grid-cols-[10rem_1fr_7rem]">                  <InputPadrao rotulo="CEP" name="cep" value={form.cep} onChange={(e) => set('cep', mascaraCep(e.target.value))} />
                  <InputPadrao rotulo="Logradouro" name="logradouro" value={form.logradouro} onChange={(e) => set('logradouro', e.target.value)} />
                  <InputPadrao rotulo="Número" name="numero" value={form.numero} onChange={(e) => set('numero', e.target.value)} />
                </div>
                <div className="grid gap-3 sm:grid-cols-[1fr_1fr_6rem]">
                  <InputPadrao rotulo="Bairro" name="bairro" value={form.bairro} onChange={(e) => set('bairro', e.target.value)} />
                  <InputPadrao rotulo="Cidade" name="cidade" value={form.cidade} onChange={(e) => set('cidade', e.target.value)} />
                  <InputPadrao rotulo="UF" name="estado" maxLength={2} value={form.estado} onChange={(e) => set('estado', e.target.value.toUpperCase())} />
                </div>
                <div className="flex justify-end">
                  <Button type="button" variant="outline" onClick={() => setAba('contrato')}>Próximo: Contrato →</Button>
                </div>
              </>
            )}

            {aba === 'contrato' && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <SelectNativo
                    rotulo="Cargo"
                    name="cargoId"
                    obrigatorio
                    valor={form.cargoId}
                    aoMudar={(v) => set('cargoId', v)}
                    opcoes={cargos.itens.map((c) => ({ valor: c.id, rotulo: c.nome }))}
                    placeholder={cargos.itens.length ? 'Selecione o cargo...' : 'Cadastre cargos em Pessoas › Cargos'}
                  />
                  <SelectNativo
                    rotulo="Jornada"
                    name="jornadaId"
                    obrigatorio
                    valor={form.jornadaId}
                    aoMudar={(v) => set('jornadaId', v)}
                    opcoes={jornadas.itens.map((j) => ({ valor: j.id, rotulo: j.nome }))}
                    placeholder={jornadas.itens.length ? 'Selecione a jornada...' : 'Cadastre jornadas em Pessoas › Jornadas'}
                    dica={(() => {
                      const j = jornadas.itens.find((x) => x.id === form.jornadaId)
                      return j ? resumoJornada(j) : undefined
                    })()}
                  />
                  <InputPadrao rotulo="Data de admissão" name="dataAdmissao" type="date" obrigatorio value={form.dataAdmissao} onChange={(e) => set('dataAdmissao', e.target.value)} />
                  <InputPadrao rotulo="Salário na folha (R$)" name="salario" inputMode="decimal" placeholder="Vazio = usa a regra do cargo" value={form.salario} onChange={(e) => set('salario', e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <InputPadrao rotulo="Contrato de experiência (dias)" name="contratoExperiencia" placeholder="Ex.: 45/45" value={form.contratoExperiencia} onChange={(e) => set('contratoExperiencia', e.target.value)} className="sm:w-60" />
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Contratos de experiência comuns">
                    {CONTRATOS_EXPERIENCIA_SUGERIDOS.map((c) => (
                      <button key={c} type="button" onClick={() => set('contratoExperiencia', c)} aria-pressed={form.contratoExperiencia === c}
                        className={cn('rounded-md border px-2.5 py-1 text-xs font-medium', form.contratoExperiencia === c ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-accent')}>
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5" role="group" aria-labelledby="rotulo-empresas-admissao">
                  <p id="rotulo-empresas-admissao" className="text-sm font-medium">Empresas<span className="ml-0.5 text-destructive">*</span></p>
                  <div className="flex flex-wrap gap-2">
                    {empresas.itens.filter((e) => e.active !== false).map((e) => {
                      const marcada = form.empresaIds.includes(e.id)
                      return (
                        <label key={e.id} htmlFor={`adm-empresa-${e.id}`} className={cn('flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm', marcada ? 'border-primary bg-primary/5' : 'border-border')}>
                          <input id={`adm-empresa-${e.id}`} type="checkbox" name="empresaIds" checked={marcada} className="size-4"
                            onChange={() => set('empresaIds', marcada ? form.empresaIds.filter((x) => x !== e.id) : [...form.empresaIds, e.id])} />
                          {e.name}
                        </label>
                      )
                    })}
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <InputPadrao
                    rotulo="Dependentes para o IRRF"
                    name="dependentesIrrf"
                    type="number"
                    min={0}
                    value={String(form.dependentesIrrf ?? 0)}
                    onChange={(e) => set('dependentesIrrf', Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                  />
                  <label htmlFor="admissao-vale-transporte" className="flex cursor-pointer items-start gap-2 self-end rounded-md border border-border p-3 text-sm">
                    <input id="admissao-vale-transporte" name="optaValeTransporte" type="checkbox" className="mt-0.5 size-4" checked={!!form.optaValeTransporte} onChange={(e) => set('optaValeTransporte', e.target.checked)} />
                    <span>
                      Optou pelo vale-transporte
                      <span className="block text-xs text-muted-foreground">Desconto de até 6% do salário; a empresa paga o resto (Lei 7.418/1985).</span>
                    </span>
                  </label>
                </div>
                <Aviso>
                  A admissão precisa ser enviada ao eSocial (evento S-2200) até o dia anterior ao início do trabalho, e o exame admissional
                  (ASO) feito antes do início. Contrato de experiência: até 90 dias, com no máximo uma prorrogação (art. 445 e 451 da CLT).
                </Aviso>
                <div className="space-y-2 rounded-md border border-border p-3">
                  <label htmlFor="admissao-criar-acesso" className="flex cursor-pointer items-start gap-2 text-sm">
                    <input
                      id="admissao-criar-acesso"
                      name="criarAcesso"
                      type="checkbox"
                      className="mt-0.5 size-4"
                      checked={criarAcesso}
                      onChange={(e) => setCriarAcesso(e.target.checked)}
                    />
                    <span>
                      Vai usar o sistema
                      <span className="block text-xs text-muted-foreground">
                        Ao concluir, já cria o acesso: login pelo CPF, com as telas do cargo{' '}
                        {cargos.itens.find((c) => c.id === form.cargoId)?.nome ?? ''}.
                      </span>
                    </span>
                  </label>
                  {criarAcesso && (
                    <InputPadrao
                      rotulo="Senha inicial"
                      name="senhaAcesso"
                      type="password"
                      autoComplete="new-password"
                      value={senhaAcesso}
                      onChange={(e) => setSenhaAcesso(e.target.value)}
                      className="sm:w-72"
                      mensagemDeErro={senhaAcesso && senhaAcesso.length < 6 ? 'Mínimo de 6 caracteres.' : undefined}
                    />
                  )}
                </div>
                <div className="flex justify-between">
                  <Button type="button" variant="outline" onClick={() => setAba('pessoais')}>← Dados pessoais</Button>
                  <Button type="button" variant="outline" onClick={() => setAba('documentos')}>Próximo: Documentos →</Button>
                </div>
              </>
            )}

            {aba === 'documentos' && (
              <>
                <p className="text-sm text-muted-foreground">Marque o que já foi entregue. Os marcados com * são obrigatórios para concluir.</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {form.documentos.map((d, i) => (
                    <label key={d.chave} htmlFor={`doc-${d.chave}`} className={cn('flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm', d.entregue ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-border')}>
                      <input id={`doc-${d.chave}`} type="checkbox" name={`doc-${d.chave}`} checked={d.entregue} className="size-4"
                        onChange={() => set('documentos', form.documentos.map((x, idx) => (idx === i ? { ...x, entregue: !x.entregue } : x)))} />
                      <span className="flex-1">
                        {d.nome}
                        {d.obrigatorio && <span className="ml-0.5 text-destructive">*</span>}
                      </span>
                      <span className={cn('text-xs', d.entregue ? 'text-emerald-700' : 'text-muted-foreground')}>{d.entregue ? 'Entregue' : 'Pendente'}</span>
                    </label>
                  ))}
                </div>
                <AreaTexto rotulo="Observações" name="observacoes" valor={form.observacoes} aoMudar={(v) => set('observacoes', v)} placeholder="Ex.: ASO agendado para 05/12" />
                <div className="flex justify-start">
                  <Button type="button" variant="outline" onClick={() => setAba('contrato')}>← Contrato</Button>
                </div>
              </>
            )}
          </fieldset>
        </form>
      </Modal>
    </div>
  )
}

export default function PaginaContratacao() {
  return (
    <ProtegerRota chaveDaPagina="contratacao">
      <ConteudoContratacao />
    </ProtegerRota>
  )
}
