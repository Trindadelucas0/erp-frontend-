'use client'

/**
 * Pessoas › Vale-transporte — o VT é de cada funcionário:
 *  - Linhas e tarifas: o RH cadastra as linhas da região (o funcionário escolhe, não digita valor).
 *  - Trajetos: o funcionário declara (no link de admissão, ou o RH registra a declaração dele) e o
 *    RH aprova — pode trocar por linhas mais baratas, com motivo. O contracheque usa só o aprovado.
 *  - Teto por dia (opcional): avisa quando o trajeto passa do valor.
 */
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { Abas } from '@/components/ui/abas'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Modal } from '@/components/ui/modal'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, LinhaVazia, LinhasCarregando, Th, mensagemDeErroApi } from '@/components/pessoas/comum'
import { EditorTrajetoVt } from '@/components/pessoas/editor-trajeto-vt'
import { ImportarLinhasDf } from '@/components/pessoas/importar-linhas-df'
import { clienteHttp } from '@/services/api'
import { formatarMoeda, formatarValor, interpretarValor } from '@/lib/rh/folha'
import {
  ROTULO_SITUACAO_VT,
  TIPOS_CONDUCAO,
  acimaDoTeto,
  custoDia,
  descreverTrajeto,
  trajetoAjustado,
  validarLinha,
  validarTrechos,
  type ConfigValeTransporte,
  type LinhaTransporte,
  type SituacaoVT,
  type TipoConducao,
  type TrechoVT,
  type ValeTransporteFuncionario,
} from '@/lib/rh/vale-transporte'

type FuncionarioVt = ValeTransporteFuncionario & {
  id: string
  nome: string
  cargo: string
  optaValeTransporte: boolean
  situacao: SituacaoVT
  custoDeclarado: number
  custoAprovado: number | null
}
type Dados = { linhas: LinhaTransporte[]; config: ConfigValeTransporte; funcionarios: FuncionarioVt[] }
type Aba = 'trajetos' | 'linhas'

const ORDEM_SITUACAO: Record<SituacaoVT, number> = { aguardando: 0, sem_trajeto: 1, aprovado: 2, nao_usa: 3 }
const dataHora = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—')

function Conteudo() {
  const [aba, setAba] = useState<Aba>('trajetos')
  const [dados, setDados] = useState<Dados | null>(null)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [filtro, setFiltro] = useState<'todos' | 'aguardando'>('todos')
  const [aberto, setAberto] = useState<FuncionarioVt | null>(null)
  const [linhaAberta, setLinhaAberta] = useState<LinhaTransporte | 'nova' | null>(null)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<Dados>('/vale-transporte')
      setDados(data)
      setErro('')
      return data
    } catch (e) {
      setErro(mensagemDeErroApi(e, 'Não foi possível carregar o vale-transporte.'))
      return null
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const aguardando = dados?.funcionarios.filter((f) => f.situacao === 'aguardando').length ?? 0
  const lista = useMemo(
    () =>
      (dados?.funcionarios ?? [])
        .filter((f) => filtro === 'todos' || f.situacao === 'aguardando')
        .sort((a, b) => ORDEM_SITUACAO[a.situacao] - ORDEM_SITUACAO[b.situacao] || a.nome.localeCompare(b.nome, 'pt-BR')),
    [dados, filtro]
  )

  async function depoisDeSalvar(texto: string, funcionarioId?: string) {
    setMensagem(texto)
    const novos = await carregar()
    if (funcionarioId && novos) setAberto(novos.funcionarios.find((f) => f.id === funcionarioId) ?? null)
  }

  return (
    <div className="space-y-4">
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      <CardPadrao
        titulo="Vale-transporte"
        descricao="Cada funcionário declara o trajeto escolhendo as linhas da lista; o RH aprova (pode trocar por linhas mais baratas). O contracheque usa só o trajeto aprovado."
      >
        <Abas
          className="mb-4"
          abaAtiva={aba}
          aoMudar={(id) => setAba(id as Aba)}
          abas={[
            { id: 'trajetos', rotulo: aguardando ? `Trajetos (${aguardando} para aprovar)` : 'Trajetos' },
            { id: 'linhas', rotulo: 'Linhas e tarifas', contador: dados?.linhas.length ?? 0 },
          ]}
        />

        {aba === 'trajetos' && (
          <div className="space-y-4">
            {dados && <ConfigTeto config={dados.config} aoSalvar={() => void depoisDeSalvar('Teto do vale-transporte salvo.')} />}
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <label htmlFor="filtro-situacao" className="text-sm font-medium">
                  Mostrar
                </label>
                <select id="filtro-situacao" name="filtro-situacao" className={classesCampo} value={filtro} onChange={(e) => setFiltro(e.target.value as 'todos' | 'aguardando')}>
                  <option value="todos">Todos os funcionários</option>
                  <option value="aguardando">Só os que aguardam aprovação</option>
                </select>
              </div>
              <p className="pb-2 text-xs text-muted-foreground">Clique num funcionário para registrar a declaração dele ou aprovar o trajeto.</p>
            </div>
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[860px] text-sm">
                <caption className="sr-only">Vale-transporte por funcionário</caption>
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <Th>Funcionário</Th>
                    <Th>Situação</Th>
                    <Th>Trajeto aprovado (vale no contracheque)</Th>
                    <Th className="text-right">Aprovado / dia</Th>
                    <Th>Declarado pelo funcionário</Th>
                    <Th className="text-right">Declarado / dia</Th>
                  </tr>
                </thead>
                <tbody>
                  {!dados && !erro && <LinhasCarregando colunas={6} />}
                  {dados && !lista.length && <LinhaVazia colunas={6}>{filtro === 'aguardando' ? 'Nenhum trajeto aguardando aprovação.' : 'Nenhum funcionário ativo.'}</LinhaVazia>}
                  {dados &&
                    lista.map((f) => (
                      <LinhaTabelaClicavel key={f.id} aoClicar={() => setAberto(f)} ariaLabel={`Abrir vale-transporte de ${f.nome}`}>
                        <td className="px-2 py-2">
                          <span className="font-medium">{f.nome}</span>
                          {f.cargo && <span className="block text-xs text-muted-foreground">{f.cargo}</span>}
                        </td>
                        <td className={f.situacao === 'aguardando' || f.situacao === 'sem_trajeto' ? 'px-2 py-2 font-medium text-destructive' : 'px-2 py-2 text-muted-foreground'}>
                          {ROTULO_SITUACAO_VT[f.situacao]}
                        </td>
                        <td className="px-2 py-2 text-muted-foreground">{f.optaValeTransporte && f.aprovado ? descreverTrajeto(f.aprovado, dados.linhas) : '—'}</td>
                        <td className="px-2 py-2 text-right tabular-nums">
                          {f.optaValeTransporte && f.custoAprovado != null ? formatarMoeda(f.custoAprovado) : '—'}
                          {f.optaValeTransporte && f.custoAprovado != null && acimaDoTeto(f.custoAprovado, dados.config) && (
                            <span className="block text-xs text-destructive">acima do teto</span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-muted-foreground">{f.optaValeTransporte && f.declarado.length ? descreverTrajeto(f.declarado, dados.linhas) : '—'}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{f.optaValeTransporte && f.declarado.length ? formatarMoeda(f.custoDeclarado) : '—'}</td>
                      </LinhaTabelaClicavel>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {aba === 'linhas' && dados && (
          <div className="space-y-4">
            <ImportarLinhasDf config={dados.config} aoMudar={(texto) => void depoisDeSalvar(texto)} />
            <AbaLinhas linhas={dados.linhas} aoAbrir={setLinhaAberta} />
          </div>
        )}
      </CardPadrao>

      {aberto && dados && (
        <ModalFuncionario
          // Recomeça a janela quando os dados mudam (depois de salvar a declaração, a aprovação parte do novo declarado).
          key={`${aberto.id}-${aberto.optaValeTransporte}-${aberto.declaradoEm}-${aberto.aprovadoEm}`}
          funcionario={aberto}
          linhas={dados.linhas}
          config={dados.config}
          aoFechar={() => setAberto(null)}
          aoSalvar={(texto) => void depoisDeSalvar(texto, aberto.id)}
        />
      )}
      {linhaAberta && (
        <ModalLinha
          linha={linhaAberta === 'nova' ? null : linhaAberta}
          aoFechar={() => setLinhaAberta(null)}
          aoSalvar={(texto) => {
            setLinhaAberta(null)
            void depoisDeSalvar(texto)
          }}
        />
      )}
    </div>
  )
}

function ConfigTeto({ config, aoSalvar }: { config: ConfigValeTransporte; aoSalvar: () => void }) {
  const [valor, setValor] = useState(config.tetoDia != null ? formatarValor(config.tetoDia) : '')
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  useEffect(() => setValor(config.tetoDia != null ? formatarValor(config.tetoDia) : ''), [config.tetoDia])
  const alterado = valor !== (config.tetoDia != null ? formatarValor(config.tetoDia) : '')

  async function salvar(e: FormEvent) {
    e.preventDefault()
    const teto = valor.trim() ? interpretarValor(valor) : null
    if (valor.trim() && (teto == null || Number.isNaN(teto))) return setErro('Valor inválido. Ex.: 15,00')
    setSalvando(true)
    setErro('')
    try {
      await clienteHttp.put('/vale-transporte/config', { tetoDia: teto })
      aoSalvar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível salvar o teto.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <form onSubmit={(e) => void salvar(e)} noValidate className="flex flex-wrap items-end gap-3 rounded-md border border-border p-3">
      <div className="space-y-1">
        <label htmlFor="vt-teto-dia" className="text-sm font-medium">
          Teto do VT por dia (R$, opcional)
        </label>
        <input id="vt-teto-dia" name="vt-teto-dia" inputMode="decimal" placeholder="Ex.: 15,00" className={classesCampo + ' w-40'} value={valor} onChange={(e) => setValor(e.target.value)} />
      </div>
      <Button type="submit" variant="outline" name="salvar-teto-vt" disabled={salvando || !alterado}>
        {salvando ? 'Salvando...' : 'Salvar teto'}
      </Button>
      <p className="max-w-xl pb-2 text-xs text-muted-foreground">
        Trajeto com custo por dia acima do teto aparece marcado “acima do teto” para o RH conferir se há linha mais barata. Vazio = sem teto.
      </p>
      {erro && <p className="w-full text-sm text-destructive">{erro}</p>}
    </form>
  )
}

function ModalFuncionario({
  funcionario: f,
  linhas,
  config,
  aoFechar,
  aoSalvar,
}: {
  funcionario: FuncionarioVt
  linhas: LinhaTransporte[]
  config: ConfigValeTransporte
  aoFechar: () => void
  aoSalvar: (texto: string) => void
}) {
  const [opta, setOpta] = useState(f.optaValeTransporte)
  const [declarado, setDeclarado] = useState<TrechoVT[]>(f.declarado)
  // A aprovação começa pelo que o funcionário declarou (ou pelo aprovado, se não há declaração nova).
  const [aprovado, setAprovado] = useState<TrechoVT[]>(f.situacao === 'aprovado' && f.aprovado ? f.aprovado : f.declarado)
  const [motivo, setMotivo] = useState(f.situacao === 'aprovado' ? f.motivoAjuste : '')
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)

  const declaracaoAlterada = opta !== f.optaValeTransporte || trajetoAjustado(declarado, f.declarado)
  const custoDeclarado = custoDia(f.declarado, linhas)
  const custoAprovado = custoDia(aprovado, linhas)
  const ajustado = trajetoAjustado(f.declarado, aprovado)

  async function salvarDeclaracao() {
    if (opta) {
      const e = validarTrechos(declarado, linhas)
      if (e) return setErro(e)
    }
    setSalvando(true)
    setErro('')
    try {
      await clienteHttp.put(`/vale-transporte/${f.id}/declaracao`, { optaValeTransporte: opta, trechos: declarado })
      aoSalvar(opta ? `Declaração de ${f.nome} registrada. Agora aprove o trajeto.` : `${f.nome}: não usa vale-transporte.`)
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível salvar a declaração.'))
    } finally {
      setSalvando(false)
    }
  }

  async function aprovar() {
    const e = validarTrechos(aprovado, linhas, false)
    if (e) return setErro(e)
    if (ajustado && !motivo.trim()) return setErro('O trajeto aprovado é diferente do declarado: informe o motivo.')
    setSalvando(true)
    setErro('')
    try {
      await clienteHttp.post(`/vale-transporte/${f.id}/aprovar`, { trechos: aprovado, motivo })
      aoSalvar(`Trajeto de ${f.nome} aprovado: ${formatarMoeda(custoAprovado)} por dia.`)
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível aprovar o trajeto.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <Modal
      aberto
      aoFechar={() => !salvando && aoFechar()}
      titulo={`Vale-transporte — ${f.nome}`}
      descricao={ROTULO_SITUACAO_VT[f.situacao]}
      largura="2xl"
      rodape={
        <Button type="button" variant="outline" name="fechar-vt" onClick={aoFechar} disabled={salvando}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-5">
        {erro && <Aviso tipo="erro">{erro}</Aviso>}

        <section aria-labelledby="vt-titulo-declaracao" className="space-y-3 rounded-md border border-border p-4">
          <h3 id="vt-titulo-declaracao" className="text-sm font-semibold">
            1. Declaração do funcionário
          </h3>
          <p className="text-xs text-muted-foreground">
            Vem do link de admissão. Quando o funcionário pedir mudança (endereço ou trajeto), registre aqui o que ele declarou e guarde a declaração assinada.
            {f.declaradoEm && ` Última declaração: ${dataHora(f.declaradoEm)}.`}
          </p>
          <fieldset className="flex flex-wrap gap-4">
            <legend className="mb-1 text-sm font-medium">Usa vale-transporte?</legend>
            {([
              [true, 'Sim'],
              [false, 'Não (desconto zero)'],
            ] as const).map(([valor, rotulo]) => (
              <div key={String(valor)} className="flex items-center gap-2">
                <input id={`vt-opta-${valor}`} name="vt-opta" type="radio" className="size-4" checked={opta === valor} onChange={() => setOpta(valor)} />
                <label htmlFor={`vt-opta-${valor}`} className="text-sm">
                  {rotulo}
                </label>
              </div>
            ))}
          </fieldset>
          {opta && <EditorTrajetoVt prefixo="vt-declarado" rotulo="Trajeto declarado" trechos={declarado} linhas={linhas} aoMudar={setDeclarado} />}
          <Button type="button" variant="outline" name="salvar-declaracao-vt" onClick={() => void salvarDeclaracao()} disabled={salvando || !declaracaoAlterada}>
            {salvando ? 'Salvando...' : 'Salvar declaração'}
          </Button>
          {declaracaoAlterada && <p className="text-xs text-destructive">Há mudanças na declaração ainda não salvas.</p>}
        </section>

        {f.optaValeTransporte && f.declarado.length > 0 && !declaracaoAlterada && (
          <section aria-labelledby="vt-titulo-aprovacao" className="space-y-3 rounded-md border border-border p-4">
            <h3 id="vt-titulo-aprovacao" className="text-sm font-semibold">
              2. Aprovação do RH (é o que vale no contracheque)
            </h3>
            <p className="text-sm">
              Declarado: <strong>{descreverTrajeto(f.declarado, linhas)}</strong> — {formatarMoeda(custoDeclarado)} por dia.
            </p>
            {acimaDoTeto(custoDeclarado, config) && (
              <Aviso tipo="alerta">
                Custo declarado de {formatarMoeda(custoDeclarado)} por dia, acima do teto de {formatarMoeda(config.tetoDia ?? 0)}: confira se há linha mais barata para o mesmo trajeto.
              </Aviso>
            )}
            <EditorTrajetoVt prefixo="vt-aprovado" rotulo="Trajeto aprovado (troque por linhas mais baratas, se houver)" trechos={aprovado} linhas={linhas} aoMudar={setAprovado} soAtivas={false} />
            {ajustado && (
              <p className="text-sm">
                {custoAprovado < custoDeclarado
                  ? `Economia de ${formatarMoeda(custoDeclarado - custoAprovado)} por dia em relação ao declarado.`
                  : `O aprovado custa ${formatarMoeda(custoAprovado - custoDeclarado)} a mais por dia que o declarado.`}
              </p>
            )}
            <div className="space-y-1">
              <label htmlFor="vt-motivo" className="text-sm font-medium">
                Motivo do ajuste{ajustado && <span className="text-destructive"> (obrigatório: o aprovado é diferente do declarado)</span>}
              </label>
              <textarea
                id="vt-motivo"
                name="vt-motivo"
                rows={2}
                maxLength={300}
                placeholder="Ex.: linha 0.112 faz o mesmo trajeto e é R$ 1,00 mais barata"
                className={classesCampo + ' h-auto'}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
              />
            </div>
            <BotaoPrimario type="button" name="aprovar-trajeto-vt" onClick={() => void aprovar()} disabled={salvando}>
              {salvando ? 'Salvando...' : `Aprovar trajeto (${formatarMoeda(custoAprovado)} por dia)`}
            </BotaoPrimario>
            {f.aprovadoEm && (
              <p className="text-xs text-muted-foreground">
                Aprovação em vigor: {f.aprovado ? descreverTrajeto(f.aprovado, linhas) : '—'} ({f.custoAprovado != null ? formatarMoeda(f.custoAprovado) : '—'} por dia), em {dataHora(f.aprovadoEm)} por{' '}
                {f.aprovadoPor}.{f.motivoAjuste && ` Motivo: ${f.motivoAjuste}`}
              </p>
            )}
          </section>
        )}

        {f.historico.length > 0 && (
          <section aria-labelledby="vt-titulo-historico" className="space-y-1">
            <h3 id="vt-titulo-historico" className="text-sm font-semibold">
              Histórico
            </h3>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {[...f.historico].reverse().map((h, i) => (
                <li key={i}>
                  {dataHora(h.em)} · {h.por}: {h.texto}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  )
}

function AbaLinhas({ linhas, aoAbrir }: { linhas: LinhaTransporte[]; aoAbrir: (l: LinhaTransporte | 'nova') => void }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted-foreground">
          Cadastre as linhas que os funcionários usam, com o valor da passagem. Quando a tarifa reajustar, mude aqui: o custo de todos os trajetos com a linha se
          atualiza. Linha que não existe mais: marque como inativa (some da escolha, mas os trajetos antigos continuam).
        </p>
        <BotaoPrimario type="button" name="nova-linha-transporte" onClick={() => aoAbrir('nova')}>
          + Nova linha
        </BotaoPrimario>
      </div>
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[600px] text-sm">
          <caption className="sr-only">Linhas e tarifas do vale-transporte</caption>
          <thead>
            <tr className="border-b border-border bg-muted/50">
              <Th>Linha</Th>
              <Th>Tipo</Th>
              <Th className="text-right">Tarifa (passagem)</Th>
              <Th>Situação</Th>
            </tr>
          </thead>
          <tbody>
            {!linhas.length && <LinhaVazia colunas={4}>Nenhuma linha. Clique em “+ Nova linha”.</LinhaVazia>}
            {linhas.map((l) => (
              <LinhaTabelaClicavel key={l.id} aoClicar={() => aoAbrir(l)} ariaLabel={`Editar linha ${l.nome}`}>
                <td className="px-2 py-2 font-medium">{l.nome}</td>
                <td className="px-2 py-2 text-muted-foreground">{TIPOS_CONDUCAO.find((t) => t.valor === l.tipo)?.rotulo ?? l.tipo}</td>
                <td className="px-2 py-2 text-right tabular-nums">{formatarMoeda(l.tarifa)}</td>
                <td className="px-2 py-2 text-muted-foreground">{l.ativa ? 'Ativa' : 'Inativa'}</td>
              </LinhaTabelaClicavel>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ModalLinha({ linha, aoFechar, aoSalvar }: { linha: LinhaTransporte | null; aoFechar: () => void; aoSalvar: (texto: string) => void }) {
  const [nome, setNome] = useState(linha?.nome ?? '')
  const [tipo, setTipo] = useState<TipoConducao>(linha?.tipo ?? 'onibus')
  const [tarifa, setTarifa] = useState(linha ? formatarValor(linha.tarifa) : '')
  const [ativa, setAtiva] = useState(linha?.ativa ?? true)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)

  async function salvar(e: FormEvent) {
    e.preventDefault()
    const dados = { nome: nome.trim(), tipo, tarifa: interpretarValor(tarifa) ?? NaN, ativa }
    const msg = validarLinha(dados)
    if (msg) return setErro(msg)
    setSalvando(true)
    setErro('')
    try {
      if (linha) await clienteHttp.put(`/linhas-transporte/${linha.id}`, dados)
      else await clienteHttp.post('/linhas-transporte', dados)
      aoSalvar(`Linha ${dados.nome} salva.`)
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível salvar a linha.'))
    } finally {
      setSalvando(false)
    }
  }

  async function excluir() {
    if (!linha) return
    setSalvando(true)
    setErro('')
    try {
      await clienteHttp.delete(`/linhas-transporte/${linha.id}`)
      aoSalvar(`Linha ${linha.nome} excluída.`)
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível excluir a linha.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <Modal
      aberto
      aoFechar={() => !salvando && aoFechar()}
      titulo={linha ? `Editar linha — ${linha.nome}` : 'Nova linha'}
      rodape={
        <>
          {linha && (
            <Button type="button" variant="outline" name="excluir-linha-transporte" className="mr-auto text-destructive" onClick={() => void excluir()} disabled={salvando}>
              Excluir linha
            </Button>
          )}
          <Button type="button" variant="outline" name="cancelar-linha-transporte" onClick={aoFechar} disabled={salvando}>
            Cancelar
          </Button>
          <BotaoPrimario type="submit" form="form-linha-transporte" name="salvar-linha-transporte" disabled={salvando}>
            {salvando ? 'Salvando...' : 'Salvar linha'}
          </BotaoPrimario>
        </>
      }
    >
      <form id="form-linha-transporte" onSubmit={(e) => void salvar(e)} noValidate className="space-y-4">
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        <div className="space-y-1">
          <label htmlFor="linha-nome" className="text-sm font-medium">
            Linha (nome ou número)<span className="text-destructive"> *</span>
          </label>
          <input id="linha-nome" name="linha-nome" className={classesCampo} value={nome} maxLength={80} placeholder="Ex.: 0.110 – Taguatinga / Plano Piloto" onChange={(e) => setNome(e.target.value)} />
        </div>
        <div className="grid items-end gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="linha-tipo" className="text-sm font-medium">
              Tipo
            </label>
            <select id="linha-tipo" name="linha-tipo" className={classesCampo} value={tipo} onChange={(e) => setTipo(e.target.value as TipoConducao)}>
              {TIPOS_CONDUCAO.map((t) => (
                <option key={t.valor} value={t.valor}>
                  {t.rotulo}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="linha-tarifa" className="text-sm font-medium">
              Tarifa de uma passagem (R$)<span className="text-destructive"> *</span>
            </label>
            <input id="linha-tarifa" name="linha-tarifa" inputMode="decimal" className={classesCampo} value={tarifa} placeholder="Ex.: 5,50" onChange={(e) => setTarifa(e.target.value)} />
          </div>
        </div>
        <div className="flex items-start gap-2">
          <input id="linha-ativa" name="linha-ativa" type="checkbox" className="mt-1 size-4" checked={ativa} onChange={(e) => setAtiva(e.target.checked)} />
          <label htmlFor="linha-ativa" className="text-sm">
            Linha ativa
            <span className="block text-xs text-muted-foreground">Desmarcada: some da lista de escolha, mas os trajetos que já usam a linha continuam com ela.</span>
          </label>
        </div>
      </form>
    </Modal>
  )
}

export default function PaginaValeTransporte() {
  return (
    <ProtegerRota chaveDaPagina="vale-transporte">
      <Conteudo />
    </ProtegerRota>
  )
}
