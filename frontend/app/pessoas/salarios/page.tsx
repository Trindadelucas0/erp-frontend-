'use client'

/**
 * Pessoas › Salários — regras de salário por cargo (ex.: Vendedor = Mínimo + Comissão;
 * Logística = Mínimo + V.A. por dia), regras de comissão e os valores legais da folha.
 */
import { FormEvent, useEffect, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { Abas } from '@/components/ui/abas'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Modal } from '@/components/ui/modal'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import { Aviso, LinhaVazia, LinhasCarregando, SelectNativo, Th, mensagemDeErroApi, useColecao } from '@/components/pessoas/comum'
import {
  CONFIG_FOLHA_PADRAO,
  calcularComissao,
  calcularInss,
  descreverRegraComissao,
  descreverRegraSalario,
  formatarMoeda,
  formatarValor,
  interpretarValor,
  validarConfigFolha,
  validarRegraComissao,
  validarRegraSalario,
  type ConfigFolha,
  type RegraComissao,
  type RegraSalario,
} from '@/lib/rh/folha'
import type { Cargo } from '@/lib/rh/desempenho'

type Aba = 'salarios' | 'comissoes' | 'legais'

// ─── Formulários em texto (valores digitados em R$ / %) ──────────────────────

type FormRegra = {
  nome: string
  cargoId: string
  base: 'minimo' | 'fixo'
  valorFixo: string
  regraComissaoId: string
  valeAlimentacaoDia: string
  adicionais: { descricao: string; valor: string }[]
}

const REGRA_VAZIA: FormRegra = {
  nome: '',
  cargoId: '',
  base: 'minimo',
  valorFixo: '',
  regraComissaoId: '',
  valeAlimentacaoDia: '',
  adicionais: [],
}

function regraParaForm(r: RegraSalario): FormRegra {
  return {
    nome: r.nome,
    cargoId: r.cargoId ?? '',
    base: r.base,
    valorFixo: formatarValor(r.valorFixo),
    regraComissaoId: r.regraComissaoId ?? '',
    valeAlimentacaoDia: formatarValor(r.valeAlimentacaoDia),
    adicionais: (r.adicionais ?? []).map((a) => ({ descricao: a.descricao, valor: formatarValor(a.valor) })),
  }
}

function formParaRegra(f: FormRegra): Omit<RegraSalario, 'id'> {
  const num = (t: string) => {
    const v = interpretarValor(t)
    return v == null ? null : v
  }
  return {
    nome: f.nome.trim(),
    cargoId: f.cargoId || null,
    base: f.base,
    valorFixo: f.base === 'fixo' ? num(f.valorFixo) : null,
    regraComissaoId: f.regraComissaoId || null,
    valeAlimentacaoDia: num(f.valeAlimentacaoDia),
    adicionais: f.adicionais.map((a) => ({ descricao: a.descricao.trim(), valor: num(a.valor) ?? NaN })),
  }
}

type FormComissao = {
  nome: string
  tipo: 'percentual' | 'faixas'
  percentual: string
  faixas: { ate: string; percentual: string }[]
}

const COMISSAO_VAZIA: FormComissao = {
  nome: '',
  tipo: 'percentual',
  percentual: '',
  faixas: [
    { ate: '20.000,00', percentual: '1' },
    { ate: '', percentual: '2' },
  ],
}

function pct(t: string) {
  const v = Number(String(t).replace(',', '.'))
  return Number.isFinite(v) ? v : NaN
}

function formParaComissao(f: FormComissao): Omit<RegraComissao, 'id'> {
  return {
    nome: f.nome.trim(),
    tipo: f.tipo,
    percentual: f.tipo === 'percentual' ? pct(f.percentual) : null,
    faixas:
      f.tipo === 'faixas'
        ? f.faixas.map((x) => ({ ate: x.ate.trim() ? interpretarValor(x.ate) ?? NaN : null, percentual: pct(x.percentual) }))
        : [],
  }
}

function comissaoParaForm(r: RegraComissao): FormComissao {
  return {
    nome: r.nome,
    tipo: r.tipo,
    percentual: r.percentual != null ? String(r.percentual).replace('.', ',') : '',
    faixas: (r.faixas ?? []).map((x) => ({ ate: formatarValor(x.ate), percentual: String(x.percentual).replace('.', ',') })),
  }
}

// ─── Página ──────────────────────────────────────────────────────────────────

function ConteudoSalarios() {
  const [aba, setAba] = useState<Aba>('salarios')
  const regras = useColecao<RegraSalario>('/regras-salario', 'regras')
  const comissoes = useColecao<RegraComissao>('/regras-comissao', 'regras')
  const cargos = useColecao<Cargo>('/cargos', 'cargos')
  const [config, setConfig] = useState<ConfigFolha>(CONFIG_FOLHA_PADRAO)
  const [mensagem, setMensagem] = useState('')

  useEffect(() => {
    clienteHttp
      .get<{ config: ConfigFolha }>('/configuracoes-rh')
      .then(({ data }) => data.config && setConfig(data.config))
      .catch(() => undefined)
  }, [])

  return (
    <div className="space-y-4">
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
      <CardPadrao titulo="Salários" descricao="Como o salário de cada cargo é composto. Usado para gerar os contracheques.">
        <Abas
          className="mb-4"
          abaAtiva={aba}
          aoMudar={(id) => setAba(id as Aba)}
          abas={[
            { id: 'salarios', rotulo: 'Regras de salário', contador: regras.itens.length },
            { id: 'comissoes', rotulo: 'Regras de comissão', contador: comissoes.itens.length },
            { id: 'legais', rotulo: 'Salário mínimo e INSS' },
          ]}
        />
        {aba === 'salarios' && (
          <AbaRegrasSalario regras={regras} comissoes={comissoes.itens} cargos={cargos.itens} config={config} aoMensagem={setMensagem} />
        )}
        {aba === 'comissoes' && <AbaComissoes comissoes={comissoes} regras={regras.itens} aoMensagem={setMensagem} />}
        {aba === 'legais' && <AbaValoresLegais config={config} aoSalvar={(c) => { setConfig(c); setMensagem('Valores legais atualizados.') }} />}
      </CardPadrao>
    </div>
  )
}

function AbaRegrasSalario({
  regras,
  comissoes,
  cargos,
  config,
  aoMensagem,
}: {
  regras: ReturnType<typeof useColecao<RegraSalario>>
  comissoes: RegraComissao[]
  cargos: Cargo[]
  config: ConfigFolha
  aoMensagem: (m: string) => void
}) {
  const [aberto, setAberto] = useState(false)
  const [idEdicao, setIdEdicao] = useState<string | null>(null)
  const [form, setForm] = useState<FormRegra>(REGRA_VAZIA)
  const [tentou, setTentou] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const dados = useMemo(() => formParaRegra(form), [form])
  const erros = useMemo(() => {
    const e = validarRegraSalario(dados)
    if (dados.cargoId && regras.itens.some((r) => r.cargoId === dados.cargoId && r.id !== idEdicao)) {
      e.cargoId = 'Este cargo já tem uma regra de salário.'
    }
    return e
  }, [dados, regras.itens, idEdicao])

  function abrir(r?: RegraSalario) {
    setIdEdicao(r?.id ?? null)
    setForm(r ? regraParaForm(r) : REGRA_VAZIA)
    setTentou(false)
    setErro('')
    setAberto(true)
  }

  async function salvar(e: FormEvent) {
    e.preventDefault()
    setTentou(true)
    if (Object.keys(erros).length) return setErro('Corrija os itens destacados antes de salvar.')
    setSalvando(true)
    try {
      if (idEdicao) await clienteHttp.put(`/regras-salario/${idEdicao}`, dados)
      else await clienteHttp.post('/regras-salario', dados)
      setAberto(false)
      aoMensagem(`Regra ${dados.nome} salva.`)
      await regras.recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível salvar a regra.'))
    } finally {
      setSalvando(false)
    }
  }

  async function excluir() {
    if (!idEdicao) return
    setSalvando(true)
    try {
      await clienteHttp.delete(`/regras-salario/${idEdicao}`)
      setAberto(false)
      aoMensagem(`Regra ${form.nome} excluída.`)
      await regras.recarregar()
    } finally {
      setSalvando(false)
    }
  }

  const salarioBase = form.base === 'minimo' ? config.salarioMinimo : interpretarValor(form.valorFixo) ?? 0

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Uma regra por cargo. O salário do cadastro do funcionário, se preenchido, prevalece sobre a base da regra.</p>
        <BotaoPrimario type="button" onClick={() => abrir()}>+ Nova regra de salário</BotaoPrimario>
      </div>
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/50">
              <Th>Regra</Th>
              <Th>Cargo</Th>
              <Th>Composição</Th>
            </tr>
          </thead>
          <tbody>
            {regras.carregando && <LinhasCarregando colunas={3} />}
            {!regras.carregando && !regras.itens.length && <LinhaVazia colunas={3}>Nenhuma regra. Ex.: “Vendedor: Mínimo + Comissão”.</LinhaVazia>}
            {regras.itens.map((r) => (
              <LinhaTabelaClicavel key={r.id} aoClicar={() => abrir(r)} ariaLabel={`Abrir regra ${r.nome}`}>
                <td className="px-2 py-2 font-medium">{r.nome}</td>
                <td className="px-2 py-2">{cargos.find((c) => c.id === r.cargoId)?.nome ?? '—'}</td>
                <td className="px-2 py-2 text-muted-foreground">{descreverRegraSalario(r, config, comissoes)}</td>
              </LinhaTabelaClicavel>
            ))}
          </tbody>
        </table>
      </div>

      <Modal
        aberto={aberto}
        aoFechar={() => !salvando && setAberto(false)}
        titulo={idEdicao ? `Editar regra — ${form.nome}` : 'Nova regra de salário'}
        largura="2xl"
        rodape={
          <>
            {idEdicao && (
              <Button type="button" variant="outline" className="mr-auto text-destructive" onClick={excluir} disabled={salvando}>
                Excluir regra
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => setAberto(false)} disabled={salvando}>Cancelar</Button>
            <BotaoPrimario type="submit" form="form-regra-salario" disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar regra'}</BotaoPrimario>
          </>
        }
      >
        <form id="form-regra-salario" onSubmit={salvar} noValidate className="space-y-4">
          {erro && <Aviso tipo="erro">{erro}</Aviso>}
          <div className="grid gap-3 sm:grid-cols-2">
            <InputPadrao rotulo="Nome da regra" name="nome" obrigatorio placeholder="Ex.: Vendedor" value={form.nome} onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))} mensagemDeErro={tentou ? erros.nome : undefined} />
            <SelectNativo
              rotulo="Cargo"
              name="cargoId"
              valor={form.cargoId}
              aoMudar={(v) => setForm((f) => ({ ...f, cargoId: v, nome: f.nome || cargos.find((c) => c.id === v)?.nome || '' }))}
              opcoes={cargos.map((c) => ({ valor: c.id, rotulo: c.nome }))}
              placeholder={cargos.length ? 'Selecione o cargo...' : 'Cadastre cargos em Pessoas › Cargos'}
              mensagemDeErro={tentou ? erros.cargoId : undefined}
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Salário base</legend>
            <div className="flex flex-wrap gap-4">
              {([
                ['minimo', `Salário mínimo (${formatarMoeda(config.salarioMinimo)})`],
                ['fixo', 'Valor fixo'],
              ] as const).map(([valor, rotulo]) => (
                <label key={valor} htmlFor={`base-${valor}`} className="flex cursor-pointer items-center gap-2 text-sm">
                  <input id={`base-${valor}`} type="radio" name="base" value={valor} checked={form.base === valor} onChange={() => setForm((f) => ({ ...f, base: valor }))} className="size-4" />
                  {rotulo}
                </label>
              ))}
            </div>
            {form.base === 'fixo' && (
              <InputPadrao rotulo="Salário fixo (R$)" name="valorFixo" inputMode="decimal" placeholder="Ex.: 2.200,00" value={form.valorFixo} onChange={(e) => setForm((f) => ({ ...f, valorFixo: e.target.value }))} mensagemDeErro={tentou ? erros.valorFixo : undefined} className="sm:w-60" />
            )}
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2">
            <SelectNativo
              rotulo="+ Comissão"
              name="regraComissaoId"
              valor={form.regraComissaoId}
              aoMudar={(v) => setForm((f) => ({ ...f, regraComissaoId: v }))}
              opcoes={comissoes.map((c) => ({ valor: c.id, rotulo: `${c.nome} — ${descreverRegraComissao(c)}` }))}
              placeholder="Sem comissão"
              dica={comissoes.length ? undefined : 'Cadastre na aba “Regras de comissão”.'}
            />
            <InputPadrao
              rotulo="+ Vale-alimentação por dia trabalhado (R$)"
              name="valeAlimentacaoDia"
              inputMode="decimal"
              placeholder="Ex.: 25,00 (deixe vazio se não tiver)"
              value={form.valeAlimentacaoDia}
              onChange={(e) => setForm((f) => ({ ...f, valeAlimentacaoDia: e.target.value }))}
              mensagemDeErro={tentou ? erros.valeAlimentacaoDia : undefined}
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">+ Adicionais fixos por mês</legend>
            {form.adicionais.map((a, i) => (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <InputPadrao rotulo={`Descrição ${i + 1}`} name={`adicional-${i}-descricao`} placeholder="Ex.: Insalubridade" value={a.descricao} onChange={(e) => setForm((f) => ({ ...f, adicionais: f.adicionais.map((x, idx) => (idx === i ? { ...x, descricao: e.target.value } : x)) }))} />
                <InputPadrao rotulo={`Valor ${i + 1} (R$)`} name={`adicional-${i}-valor`} inputMode="decimal" value={a.valor} onChange={(e) => setForm((f) => ({ ...f, adicionais: f.adicionais.map((x, idx) => (idx === i ? { ...x, valor: e.target.value } : x)) }))} className="w-40" />
                <Button type="button" variant="ghost" size="sm" onClick={() => setForm((f) => ({ ...f, adicionais: f.adicionais.filter((_, idx) => idx !== i) }))}>Remover</Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={() => setForm((f) => ({ ...f, adicionais: [...f.adicionais, { descricao: '', valor: '' }] }))}>
              + Adicional fixo
            </Button>
            {tentou && erros.adicionais && <p className="text-sm text-destructive">{erros.adicionais}</p>}
          </fieldset>

          <Aviso>
            <strong>Resumo:</strong> {form.base === 'minimo' ? 'Mínimo' : 'Fixo'} {formatarMoeda(salarioBase)}
            {form.regraComissaoId && ' + comissão'}
            {interpretarValor(form.valeAlimentacaoDia) ? ` + V.A. ${formatarMoeda(interpretarValor(form.valeAlimentacaoDia))}/dia` : ''}
            {form.adicionais.length ? ` + ${form.adicionais.length} adicional(is)` : ''}
          </Aviso>
        </form>
      </Modal>
    </>
  )
}

function AbaComissoes({
  comissoes,
  regras,
  aoMensagem,
}: {
  comissoes: ReturnType<typeof useColecao<RegraComissao>>
  regras: RegraSalario[]
  aoMensagem: (m: string) => void
}) {
  const [aberto, setAberto] = useState(false)
  const [idEdicao, setIdEdicao] = useState<string | null>(null)
  const [form, setForm] = useState<FormComissao>(COMISSAO_VAZIA)
  const [simulacao, setSimulacao] = useState('50.000,00')
  const [tentou, setTentou] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const dados = useMemo(() => formParaComissao(form), [form])
  const erros = useMemo(() => validarRegraComissao(dados), [dados])

  function abrir(r?: RegraComissao) {
    setIdEdicao(r?.id ?? null)
    setForm(r ? comissaoParaForm(r) : { ...COMISSAO_VAZIA, faixas: COMISSAO_VAZIA.faixas.map((x) => ({ ...x })) })
    setTentou(false)
    setErro('')
    setAberto(true)
  }

  async function salvar(e: FormEvent) {
    e.preventDefault()
    setTentou(true)
    if (Object.keys(erros).length) return setErro('Corrija os itens destacados antes de salvar.')
    setSalvando(true)
    try {
      if (idEdicao) await clienteHttp.put(`/regras-comissao/${idEdicao}`, dados)
      else await clienteHttp.post('/regras-comissao', dados)
      setAberto(false)
      aoMensagem(`Comissão ${dados.nome} salva.`)
      await comissoes.recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível salvar a comissão.'))
    } finally {
      setSalvando(false)
    }
  }

  async function excluir() {
    if (!idEdicao) return
    if (regras.some((r) => r.regraComissaoId === idEdicao)) return setErro('Esta comissão está em uso numa regra de salário. Tire de lá antes de excluir.')
    setSalvando(true)
    try {
      await clienteHttp.delete(`/regras-comissao/${idEdicao}`)
      setAberto(false)
      aoMensagem(`Comissão ${form.nome} excluída.`)
      await comissoes.recarregar()
    } finally {
      setSalvando(false)
    }
  }

  const valorSimulado = interpretarValor(simulacao) ?? 0

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">A comissão é calculada sobre o valor vendido no mês, informado ao gerar o contracheque.</p>
        <BotaoPrimario type="button" onClick={() => abrir()}>+ Nova regra de comissão</BotaoPrimario>
      </div>
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/50">
              <Th>Comissão</Th>
              <Th>Cálculo</Th>
              <Th>Usada em</Th>
            </tr>
          </thead>
          <tbody>
            {comissoes.carregando && <LinhasCarregando colunas={3} />}
            {!comissoes.carregando && !comissoes.itens.length && <LinhaVazia colunas={3}>Nenhuma regra de comissão.</LinhaVazia>}
            {comissoes.itens.map((c) => (
              <LinhaTabelaClicavel key={c.id} aoClicar={() => abrir(c)} ariaLabel={`Abrir comissão ${c.nome}`}>
                <td className="px-2 py-2 font-medium">{c.nome}</td>
                <td className="px-2 py-2 text-muted-foreground">{descreverRegraComissao(c)}</td>
                <td className="px-2 py-2 text-muted-foreground">{regras.filter((r) => r.regraComissaoId === c.id).map((r) => r.nome).join(', ') || '—'}</td>
              </LinhaTabelaClicavel>
            ))}
          </tbody>
        </table>
      </div>

      <Modal
        aberto={aberto}
        aoFechar={() => !salvando && setAberto(false)}
        titulo={idEdicao ? `Editar comissão — ${form.nome}` : 'Nova regra de comissão'}
        largura="2xl"
        rodape={
          <>
            {idEdicao && (
              <Button type="button" variant="outline" className="mr-auto text-destructive" onClick={excluir} disabled={salvando}>Excluir comissão</Button>
            )}
            <Button type="button" variant="outline" onClick={() => setAberto(false)} disabled={salvando}>Cancelar</Button>
            <BotaoPrimario type="submit" form="form-comissao" disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar comissão'}</BotaoPrimario>
          </>
        }
      >
        <form id="form-comissao" onSubmit={salvar} noValidate className="space-y-4">
          {erro && <Aviso tipo="erro">{erro}</Aviso>}
          <InputPadrao rotulo="Nome da comissão" name="nome" obrigatorio placeholder="Ex.: Vendas 2%" value={form.nome} onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))} mensagemDeErro={tentou ? erros.nome : undefined} />
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Tipo de cálculo</legend>
            <div className="flex flex-wrap gap-4">
              {([
                ['percentual', 'Percentual único sobre o vendido'],
                ['faixas', 'Faixas progressivas (escalonado)'],
              ] as const).map(([valor, rotulo]) => (
                <label key={valor} htmlFor={`tipo-${valor}`} className="flex cursor-pointer items-center gap-2 text-sm">
                  <input id={`tipo-${valor}`} type="radio" name="tipo" value={valor} checked={form.tipo === valor} onChange={() => setForm((f) => ({ ...f, tipo: valor }))} className="size-4" />
                  {rotulo}
                </label>
              ))}
            </div>
          </fieldset>
          {form.tipo === 'percentual' ? (
            <InputPadrao rotulo="Percentual (%)" name="percentual" inputMode="decimal" placeholder="Ex.: 2" value={form.percentual} onChange={(e) => setForm((f) => ({ ...f, percentual: e.target.value }))} mensagemDeErro={tentou ? erros.percentual : undefined} className="w-40" />
          ) : (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Faixas</legend>
              <p className="text-xs text-muted-foreground">Cada faixa paga o seu percentual sobre a parte das vendas dentro dela. Deixe o “até” da última faixa vazio.</p>
              {form.faixas.map((x, i) => (
                <div key={i} className="flex flex-wrap items-end gap-2">
                  <InputPadrao rotulo={`Faixa ${i + 1}: vendas até (R$)`} name={`faixa-${i}-ate`} inputMode="decimal" placeholder={i === form.faixas.length - 1 ? 'sem limite' : 'Ex.: 20.000,00'} value={x.ate} onChange={(e) => setForm((f) => ({ ...f, faixas: f.faixas.map((y, idx) => (idx === i ? { ...y, ate: e.target.value } : y)) }))} className="w-48" />
                  <InputPadrao rotulo="Percentual (%)" name={`faixa-${i}-percentual`} inputMode="decimal" value={x.percentual} onChange={(e) => setForm((f) => ({ ...f, faixas: f.faixas.map((y, idx) => (idx === i ? { ...y, percentual: e.target.value } : y)) }))} className="w-28" />
                  <Button type="button" variant="ghost" size="sm" onClick={() => setForm((f) => ({ ...f, faixas: f.faixas.filter((_, idx) => idx !== i) }))}>Remover</Button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={() => setForm((f) => ({ ...f, faixas: [...f.faixas, { ate: '', percentual: '' }] }))}>+ Faixa</Button>
              {tentou && erros.faixas && <p className="text-sm text-destructive">{erros.faixas}</p>}
            </fieldset>
          )}
          <div className="rounded-md border border-border p-3">
            <InputPadrao rotulo="Simular: vendas no mês (R$)" name="simulacao" inputMode="decimal" value={simulacao} onChange={(e) => setSimulacao(e.target.value)} className="w-48" />
            <p className="mt-2 text-sm">
              Comissão: <strong>{Object.keys(erros).length ? '—' : formatarMoeda(calcularComissao({ ...dados, id: 'simulacao' }, valorSimulado))}</strong>
            </p>
          </div>
        </form>
      </Modal>
    </>
  )
}

function AbaValoresLegais({ config, aoSalvar }: { config: ConfigFolha; aoSalvar: (c: ConfigFolha) => void }) {
  const [minimo, setMinimo] = useState(formatarValor(config.salarioMinimo))
  const [faixas, setFaixas] = useState(config.tabelaInss.map((f) => ({ ate: formatarValor(f.ate), aliquota: String(f.aliquota).replace('.', ',') })))
  const [divisor, setDivisor] = useState(String(config.divisorHora))
  const [adicional, setAdicional] = useState(String(config.adicionalHoraExtra))
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')

  useEffect(() => {
    setMinimo(formatarValor(config.salarioMinimo))
    setFaixas(config.tabelaInss.map((f) => ({ ate: formatarValor(f.ate), aliquota: String(f.aliquota).replace('.', ',') })))
    setDivisor(String(config.divisorHora))
    setAdicional(String(config.adicionalHoraExtra))
  }, [config])

  const nova: ConfigFolha = {
    salarioMinimo: interpretarValor(minimo) ?? NaN,
    tabelaInss: faixas.map((f) => ({ ate: f.ate.trim() ? interpretarValor(f.ate) ?? NaN : null, aliquota: pct(f.aliquota) })),
    divisorHora: Number(divisor),
    adicionalHoraExtra: Number(adicional),
  }
  const erroValidacao = validarConfigFolha(nova)

  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (erroValidacao) return setErro(erroValidacao)
    setSalvando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.put<{ config: ConfigFolha }>('/configuracoes-rh', nova)
      aoSalvar(data.config)
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível salvar.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <form onSubmit={salvar} noValidate className="max-w-2xl space-y-4">
      <Aviso tipo="alerta">
        Estes valores mudam todo ano. Os preenchidos de início são de referência (2025) — <strong>confira os vigentes antes de fechar a folha</strong>.
        O IRRF não é calculado automaticamente.
      </Aviso>
      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      <div className="grid gap-3 sm:grid-cols-3">
        <InputPadrao rotulo="Salário mínimo (R$)" name="salarioMinimo" inputMode="decimal" value={minimo} onChange={(e) => setMinimo(e.target.value)} />
        <InputPadrao rotulo="Divisor da hora" name="divisorHora" type="number" value={divisor} onChange={(e) => setDivisor(e.target.value)} />
        <InputPadrao rotulo="Adicional hora extra (%)" name="adicionalHoraExtra" type="number" value={adicional} onChange={(e) => setAdicional(e.target.value)} />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Faixas do INSS (progressivo)</legend>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border">
              <Th>Faixa</Th>
              <Th>Salário até (R$)</Th>
              <Th>Alíquota (%)</Th>
              <Th className="sr-only">Ações</Th>
            </tr>
          </thead>
          <tbody>
            {faixas.map((f, i) => (
              <tr key={i} className="border-b border-border last:border-0">
                <td className="px-2 py-1.5">{i + 1}ª</td>
                <td className="px-2 py-1.5">
                  <label className="sr-only" htmlFor={`inss-${i}-ate`}>Faixa {i + 1}: salário até</label>
                  <input id={`inss-${i}-ate`} name={`inss-${i}-ate`} inputMode="decimal" value={f.ate} onChange={(e) => setFaixas((l) => l.map((x, idx) => (idx === i ? { ...x, ate: e.target.value } : x)))} className={cn(classesCampo, 'w-40')} />
                </td>
                <td className="px-2 py-1.5">
                  <label className="sr-only" htmlFor={`inss-${i}-aliquota`}>Faixa {i + 1}: alíquota</label>
                  <input id={`inss-${i}-aliquota`} name={`inss-${i}-aliquota`} inputMode="decimal" value={f.aliquota} onChange={(e) => setFaixas((l) => l.map((x, idx) => (idx === i ? { ...x, aliquota: e.target.value } : x)))} className={cn(classesCampo, 'w-24')} />
                </td>
                <td className="px-2 py-1.5">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setFaixas((l) => l.filter((_, idx) => idx !== i))}>Remover</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Button type="button" variant="outline" size="sm" onClick={() => setFaixas((l) => [...l, { ate: '', aliquota: '' }])}>+ Faixa</Button>
        {!erroValidacao && (
          <p className="text-xs text-muted-foreground">
            Exemplo: salário de {formatarMoeda(3000)} → INSS {formatarMoeda(calcularInss(3000, nova.tabelaInss))}. Teto: {formatarMoeda(calcularInss(1e9, nova.tabelaInss))}.
          </p>
        )}
      </fieldset>
      <BotaoPrimario type="submit" disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar valores legais'}</BotaoPrimario>
    </form>
  )
}

export default function PaginaSalarios() {
  return (
    <ProtegerRota chaveDaPagina="salarios">
      <ConteudoSalarios />
    </ProtegerRota>
  )
}
