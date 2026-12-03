'use client'

/**
 * Separação › Minha missão — tela do coletor (convocação ativa).
 * O operador fica "disponível"; o sistema convoca a próxima missão (pedido inteiro, na ordem
 * do caminho), com som e vibração. Aceita ou recusa, bipa endereço e produto, pausa com
 * motivo e conclui. O tempo líquido (sem pausas) corre na tela contra a meta.
 */
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { ROTULO_MODALIDADE, type ModalidadeEntrega } from '@/lib/logistica'
import {
  MOTIVOS_PAUSA,
  MOTIVOS_RECUSA,
  formatarDuracao,
  type IndicadoresSeparacao,
  type MetasSeparacao,
} from '@/lib/missoes-separacao'
import type { MissaoTela } from '@/lib/servidor/missoes-separacao'
import { cn } from '@/lib/utils'

type RespostaMinha = {
  operador: boolean
  noTurno: boolean
  disponivel: boolean
  missao: MissaoTela | null
  fila: number
  meuDia: IndicadoresSeparacao
  metas: MetasSeparacao
}

const CHAVE_DISPONIVEL = 'separacao-disponivel'
const INTERVALO_MS = 4000

function horaCurta(iso: string | null | undefined) {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

function pct(v: number | null) {
  return v == null ? '—' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
}

function num(v: number | null) {
  return v == null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })
}

/** Bipe curto + vibração: avisa a convocação mesmo com o coletor no bolso. */
function avisarConvocacao(audio: AudioContext | null) {
  try {
    navigator.vibrate?.([300, 150, 300, 150, 300])
  } catch {
    /* sem vibração */
  }
  if (!audio) return
  try {
    void audio.resume()
    for (const [i, freq] of [880, 1175, 880].entries()) {
      const osc = audio.createOscillator()
      const ganho = audio.createGain()
      osc.frequency.value = freq
      ganho.gain.value = 0.2
      osc.connect(ganho).connect(audio.destination)
      const t = audio.currentTime + i * 0.25
      osc.start(t)
      osc.stop(t + 0.18)
    }
  } catch {
    /* sem som */
  }
}

function Indicador({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className="rounded-md border border-border p-2">
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className="text-lg font-semibold tabular-nums">{valor}</p>
    </div>
  )
}

function MeuDia({ d }: { d: IndicadoresSeparacao }) {
  return (
    <section className="rounded-lg border-2 border-border bg-card p-3" aria-labelledby="titulo-meu-dia">
      <h2 id="titulo-meu-dia" className="mb-2 font-semibold">
        Meu dia
      </h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Indicador rotulo="Missões concluídas" valor={String(d.missoes)} />
        <Indicador rotulo="Itens por hora" valor={num(d.itensPorHora)} />
        <Indicador rotulo="Unidades por hora" valor={num(d.unidadesPorHora)} />
        <Indicador rotulo="No prazo" valor={pct(d.noPrazoPct)} />
        <Indicador rotulo="Precisão das leituras" valor={pct(d.precisaoPct)} />
        <Indicador rotulo="Tempo separando" valor={formatarDuracao(d.tempoLiquidoSeg)} />
      </div>
      {d.erros ? <p className="mt-2 text-sm text-muted-foreground">Leituras erradas hoje: {d.erros}.</p> : null}
    </section>
  )
}

function ConteudoMissao() {
  const [disponivel, setDisponivel] = useState(false)
  const [dados, setDados] = useState<RespostaMinha | null>(null)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [concluida, setConcluida] = useState<MissaoTela | null>(null)
  const [codigo, setCodigo] = useState('')
  const [focoId, setFocoId] = useState<string | null>(null)
  const [motivoRecusa, setMotivoRecusa] = useState('')
  const [motivoPausa, setMotivoPausa] = useState('')
  const [agora, setAgora] = useState(() => Date.now())
  const audio = useRef<AudioContext | null>(null)
  const avisada = useRef<string | null>(null)
  const campoBip = useRef<HTMLInputElement>(null)

  const missao = dados?.missao ?? null

  useEffect(() => {
    setDisponivel(sessionStorage.getItem(CHAVE_DISPONIVEL) === '1')
  }, [])

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<RespostaMinha>('/missoes-separacao/minha', {
        params: { disponivel: disponivel ? 1 : 0 },
      })
      setDados(data)
      setErro('')
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível consultar a fila de missões.'))
    }
  }, [disponivel])

  // Fila: consulta a cada poucos segundos (e ao voltar para a tela).
  useEffect(() => {
    void carregar()
    const t = setInterval(() => void carregar(), INTERVALO_MS)
    const aoVoltar = () => document.visibilityState === 'visible' && void carregar()
    document.addEventListener('visibilitychange', aoVoltar)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', aoVoltar)
    }
  }, [carregar])

  // Relógio da tela (cronômetro e prazo de aceite).
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  // Nova convocação: som, vibração e título da aba.
  useEffect(() => {
    if (missao?.status === 'convocada' && avisada.current !== missao.id) {
      avisada.current = missao.id
      setConcluida(null)
      avisarConvocacao(audio.current)
    }
    document.title = missao?.status === 'convocada' ? '● Nova missão — Separação' : 'Minha missão — Separação'
  }, [missao?.id, missao?.status])

  // Ao sair da tela, o título da aba volta ao normal.
  useEffect(() => {
    const original = document.title
    return () => {
      document.title = original
    }
  }, [])

  // Foco no campo de leitura enquanto separa.
  useEffect(() => {
    if (missao?.status === 'em_execucao' && !ocupado) campoBip.current?.focus()
  }, [missao?.status, missao?.unidadesSeparadas, missao?.itemAtualId, ocupado])

  async function mudarDisponibilidade(ligar: boolean) {
    setOcupado('disponibilidade')
    setAviso(null)
    if (ligar && !audio.current) {
      // Criado no clique: o navegador só libera som depois de um gesto da pessoa.
      try {
        audio.current = new AudioContext()
      } catch {
        audio.current = null
      }
    }
    try {
      await clienteHttp.post('/missoes-separacao/disponibilidade', { disponivel: ligar })
      sessionStorage.setItem(CHAVE_DISPONIVEL, ligar ? '1' : '0')
      setDisponivel(ligar)
    } catch (e) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(e, 'Não foi possível mudar a disponibilidade.') })
    } finally {
      setOcupado(null)
    }
  }

  async function acao(nome: 'aceitar' | 'recusar' | 'pausar' | 'retomar' | 'concluir', corpo: Record<string, unknown> = {}) {
    if (!missao) return
    setOcupado(nome)
    setAviso(null)
    try {
      const { data } = await clienteHttp.post<{ missao: MissaoTela | null; concluida?: MissaoTela }>(
        `/missoes-separacao/${missao.id}/${nome}`,
        corpo
      )
      setDados((d) => (d ? { ...d, missao: data.missao } : d))
      if (nome === 'recusar') setAviso({ tipo: 'ok', texto: 'Missão recusada. Ela voltou para a fila.' })
      if (nome === 'concluir' && data.concluida) setConcluida(data.concluida)
      setMotivoPausa('')
      setMotivoRecusa('')
      setFocoId(null)
      void carregar()
    } catch (e) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(e, 'Não foi possível concluir a ação.') })
    } finally {
      setOcupado(null)
    }
  }

  async function bipar(e: FormEvent) {
    e.preventDefault()
    const valor = codigo.trim()
    if (!missao || !valor || ocupado) return
    setCodigo('')
    setOcupado('bipar')
    try {
      const { data } = await clienteHttp.post<{ missao: MissaoTela }>(`/missoes-separacao/${missao.id}/bipar`, {
        valor,
        requisicaoId: focoId ?? undefined,
      })
      const antes = missao.itens.find((i) => i.requisicaoId === (focoId ?? missao.itemAtualId))
      const depois = data.missao.itens.find((i) => i.requisicaoId === antes?.requisicaoId)
      setDados((d) => (d ? { ...d, missao: data.missao } : d))
      if (depois?.completo) setFocoId(null)
      setAviso({
        tipo: 'ok',
        texto:
          antes && !antes.enderecoConferido && depois?.enderecoConferido
            ? `Endereço ${depois.endereco} confirmado. Agora bipe o produto.`
            : depois?.completo
              ? `${depois.produtoNome}: completo (${depois.separada} ${depois.unidade}).`
              : `Produto confirmado: ${depois?.separada ?? 0} de ${depois?.quantidade ?? 0}.`,
      })
    } catch (falha) {
      const resposta = (falha as { response?: { data?: { missao?: MissaoTela } } }).response?.data
      if (resposta?.missao) setDados((d) => (d ? { ...d, missao: resposta.missao! } : d))
      try {
        navigator.vibrate?.([500])
      } catch {
        /* sem vibração */
      }
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Leitura não aceita.') })
    } finally {
      setOcupado(null)
    }
  }

  if (!dados && !erro) return <p className="text-sm text-muted-foreground">Carregando…</p>

  // Cronômetro: o servidor manda o tempo no instante `agora`; a tela soma o que passou.
  const tempoSeg =
    missao?.tempoLiquidoSeg != null
      ? missao.tempoLiquidoSeg + (missao.status === 'em_execucao' ? Math.max(0, (agora - new Date(missao.agora).getTime()) / 1000) : 0)
      : null
  const restanteAceite = missao?.prazoAceiteEm ? Math.max(0, Math.round((new Date(missao.prazoAceiteEm).getTime() - agora) / 1000)) : null
  const itemAtual = missao ? missao.itens.find((i) => i.requisicaoId === (focoId ?? missao.itemAtualId)) ?? null : null
  const tudoSeparado = !!missao && missao.totalItens > 0 && missao.itensCompletos === missao.totalItens
  const passouMeta = tempoSeg != null && missao ? tempoSeg - missao.metaSeg : null

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold">Minha missão</h1>
          <p className="text-sm text-muted-foreground">Separação de pedidos no coletor.</p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/separacao">Lista de ordens</Link>
        </Button>
      </div>

      {erro ? (
        <p className="text-sm text-destructive" role="alert">
          {erro}
        </p>
      ) : null}

      {dados && !dados.operador ? (
        <p className="rounded-lg border-2 border-amber-500 bg-amber-500/10 p-3 text-sm" role="status">
          Seu cargo não tem a função “Separação de pedidos”, ou seu acesso ao sistema está desligado. Peça ao gestor para incluir a
          função em Pessoas › Cargos para receber missões.
        </p>
      ) : null}

      {/* Disponibilidade */}
      {dados?.operador && (!missao || missao.status === 'convocada') ? (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-border bg-card p-3" aria-live="polite">
          <p className="text-sm" role="status">
            {disponivel ? (
              <>
                <strong>Você está disponível.</strong>{' '}
                {missao ? 'Há uma missão para você abaixo.' : `Aguardando missão… ${dados.fila} pedido(s) na fila.`}
                {!dados.noTurno ? ' Atenção: o ponto mostra você fora do turno; bata o ponto para receber missões.' : ''}
              </>
            ) : (
              <>
                <strong>Você está indisponível.</strong> Fique disponível para receber as missões de separação.
              </>
            )}
          </p>
          <Button
            type="button"
            size="lg"
            variant={disponivel ? 'outline' : 'default'}
            disabled={ocupado !== null}
            onClick={() => void mudarDisponibilidade(!disponivel)}
          >
            {disponivel ? 'Ficar indisponível' : 'Ficar disponível para missões'}
          </Button>
        </section>
      ) : null}

      {aviso ? (
        <p
          role={aviso.tipo === 'erro' ? 'alert' : 'status'}
          className={cn(
            'rounded-lg border-2 px-3 py-2 text-base font-medium',
            aviso.tipo === 'erro' ? 'border-destructive bg-destructive/10' : 'border-emerald-600 bg-emerald-600/10'
          )}
        >
          {aviso.texto}
        </p>
      ) : null}

      {/* Convocação */}
      {missao?.status === 'convocada' ? (
        <section className="space-y-3 rounded-lg border-4 border-primary bg-primary/5 p-4" aria-labelledby="titulo-convocacao">
          <h2 id="titulo-convocacao" className="text-xl font-bold">
            Nova missão nº {missao.numero}
          </h2>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <div>
              <dt className="text-muted-foreground">Pedido</dt>
              <dd className="font-medium">
                nº {missao.pedidoVendaNumero ?? '—'} · {missao.clienteNome ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Modalidade</dt>
              <dd className="font-medium">{ROTULO_MODALIDADE[(missao.modalidade ?? 'no_ato') as ModalidadeEntrega] ?? missao.modalidade}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Itens e unidades</dt>
              <dd className="font-medium">
                {missao.totalItens} item(ns), {missao.unidades} unidade(s)
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Meta de tempo</dt>
              <dd className="font-medium">{formatarDuracao(missao.metaSeg)}</dd>
            </div>
          </dl>
          <p className="text-base font-semibold" role="timer" aria-live="off">
            Aceite em {restanteAceite ?? '—'} s, senão a missão vai para outra pessoa.
          </p>
          <Button type="button" size="lg" className="min-h-14 w-full text-lg" disabled={ocupado !== null} onClick={() => void acao('aceitar')}>
            Aceitar missão
          </Button>
          <div className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1">
              <label htmlFor="motivo-recusa" className="text-sm font-medium">
                Motivo da recusa
              </label>
              <select
                id="motivo-recusa"
                name="motivo-recusa"
                className={classesCampo}
                value={motivoRecusa}
                onChange={(e) => setMotivoRecusa(e.target.value)}
              >
                <option value="">Escolha…</option>
                {MOTIVOS_RECUSA.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={ocupado !== null || !motivoRecusa}
              onClick={() => void acao('recusar', { motivo: motivoRecusa })}
            >
              Recusar missão
            </Button>
          </div>
        </section>
      ) : null}

      {/* Execução */}
      {missao && (missao.status === 'em_execucao' || missao.status === 'pausada') ? (
        <section className="space-y-4 rounded-lg border-2 border-border bg-card p-4" aria-labelledby="titulo-execucao">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="titulo-execucao" className="text-lg font-bold">
              Missão nº {missao.numero} · pedido nº {missao.pedidoVendaNumero ?? '—'}
            </h2>
            <p className="text-sm text-muted-foreground">{missao.clienteNome}</p>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Indicador rotulo="Tempo (sem pausas)" valor={formatarDuracao(tempoSeg)} />
            <Indicador rotulo="Meta" valor={formatarDuracao(missao.metaSeg)} />
            <Indicador rotulo="Itens" valor={`${missao.itensCompletos} de ${missao.totalItens}`} />
          </div>
          <p className={cn('text-sm font-medium', passouMeta != null && passouMeta > 0 ? 'text-destructive' : 'text-emerald-700')} role="status">
            {passouMeta == null
              ? ''
              : passouMeta > 0
                ? `Passou ${formatarDuracao(passouMeta)} da meta.`
                : `Dentro da meta: faltam ${formatarDuracao(-passouMeta)}.`}{' '}
            Unidades: {missao.unidadesSeparadas} de {missao.unidades}.
          </p>

          {missao.status === 'pausada' ? (
            <div className="space-y-2 rounded-lg border-2 border-amber-500 bg-amber-500/10 p-3">
              <p className="font-semibold" role="status">
                Missão pausada às {horaCurta(missao.pausaAberta?.inicio)} — {missao.pausaAberta?.motivo}. O tempo de pausa não conta.
              </p>
              <Button type="button" size="lg" disabled={ocupado !== null} onClick={() => void acao('retomar')}>
                Retomar missão
              </Button>
            </div>
          ) : itemAtual && !itemAtual.completo ? (
            <div className="space-y-3 rounded-lg border-2 border-primary p-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Item atual</p>
                  <p className="text-base font-semibold">{itemAtual.produtoNome}</p>
                  <p className="text-sm text-muted-foreground">
                    SKU {itemAtual.produtoSku ?? '—'} · barras {itemAtual.produtoCodigoBarras ?? '—'}
                  </p>
                  <p className="mt-1 text-lg font-semibold">
                    {itemAtual.separada} de {itemAtual.quantidade} {itemAtual.unidade}
                  </p>
                </div>
                <div className="rounded-lg border-2 border-border px-4 py-2 text-center">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Endereço</p>
                  <p className="font-mono text-2xl font-bold">{itemAtual.endereco ?? 'sem endereço'}</p>
                  <p className="text-xs">{itemAtual.endereco ? (itemAtual.enderecoConferido ? 'conferido ✓' : 'bipe a etiqueta') : 'não exigido'}</p>
                </div>
              </div>
              <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => void bipar(e)}>
                <div className="min-w-0 flex-1 space-y-1">
                  <label htmlFor="codigo-bipado" className="text-sm font-medium">
                    {itemAtual.endereco && !itemAtual.enderecoConferido
                      ? `Bipe a etiqueta do endereço ${itemAtual.endereco}`
                      : 'Bipe o código de barras do produto (cada leitura soma 1)'}
                  </label>
                  <input
                    ref={campoBip}
                    id="codigo-bipado"
                    name="codigo-bipado"
                    autoComplete="off"
                    className={cn(classesCampo, 'min-h-12 text-base')}
                    value={codigo}
                    onChange={(e) => setCodigo(e.target.value)}
                    disabled={ocupado !== null}
                  />
                </div>
                <Button type="submit" className="min-h-12" disabled={ocupado !== null || !codigo.trim()}>
                  Confirmar leitura
                </Button>
              </form>
            </div>
          ) : tudoSeparado ? (
            <p className="rounded-lg border-2 border-emerald-600 bg-emerald-600/10 p-3 font-semibold" role="status">
              Todos os itens foram separados. Leve ao ponto de entrega e conclua a missão.
            </p>
          ) : null}

          <div>
            <h3 className="mb-2 font-semibold">Itens na ordem do caminho</h3>
            <ol className="space-y-2">
              {missao.itens.map((item, i) => {
                const atual = item.requisicaoId === itemAtual?.requisicaoId && !item.completo
                return (
                  <li
                    key={item.requisicaoId}
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-2 rounded-md border-2 px-3 py-2 text-sm',
                      item.completo ? 'border-emerald-600' : atual ? 'border-primary bg-primary/5' : 'border-border'
                    )}
                  >
                    <span>
                      <span className="font-mono font-semibold">
                        {i + 1}. {item.endereco ?? 'sem endereço'}
                      </span>{' '}
                      · {item.produtoNome} · {item.separada}/{item.quantidade} {item.unidade} ·{' '}
                      <strong>{item.completo ? 'Separado ✓' : atual ? 'Atual' : 'Pendente'}</strong>
                    </span>
                    {!item.completo && !atual && missao.status === 'em_execucao' ? (
                      <Button type="button" size="sm" variant="outline" onClick={() => setFocoId(item.requisicaoId)}>
                        Separar este agora
                      </Button>
                    ) : null}
                  </li>
                )
              })}
            </ol>
          </div>

          {missao.status === 'em_execucao' ? (
            <div className="flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="space-y-1">
                  <label htmlFor="motivo-pausa" className="text-sm font-medium">
                    Motivo da pausa
                  </label>
                  <select
                    id="motivo-pausa"
                    name="motivo-pausa"
                    className={classesCampo}
                    value={motivoPausa}
                    onChange={(e) => setMotivoPausa(e.target.value)}
                  >
                    <option value="">Escolha…</option>
                    {MOTIVOS_PAUSA.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={ocupado !== null || !motivoPausa}
                  onClick={() => void acao('pausar', { motivo: motivoPausa })}
                >
                  Pausar missão
                </Button>
              </div>
              <Button type="button" size="lg" disabled={ocupado !== null || !tudoSeparado} onClick={() => void acao('concluir')}>
                Concluir missão
              </Button>
            </div>
          ) : null}
          {missao.status === 'em_execucao' && !tudoSeparado ? (
            <p className="text-sm text-muted-foreground">Concluir missão libera quando todos os itens estiverem separados.</p>
          ) : null}
        </section>
      ) : null}

      {/* Resumo da última missão */}
      {concluida && !missao ? (
        <section className="space-y-2 rounded-lg border-2 border-emerald-600 bg-emerald-600/10 p-4" role="status">
          <h2 className="text-lg font-bold">Missão nº {concluida.numero} concluída</h2>
          <p className="text-sm">
            Tempo: {formatarDuracao(concluida.tempoLiquidoSeg)} (meta {formatarDuracao(concluida.metaSeg)}) —{' '}
            {concluida.tempoLiquidoSeg != null && concluida.tempoLiquidoSeg <= concluida.metaSeg ? 'dentro da meta' : 'acima da meta'}.
            {' '}Itens: {concluida.totalItens}, unidades: {concluida.unidades}, leituras erradas: {concluida.erros}.
          </p>
          <p className="text-sm">
            {disponivel ? 'A próxima missão aparece aqui sozinha.' : 'Fique disponível para receber a próxima missão.'}
          </p>
        </section>
      ) : null}

      {dados?.operador ? <MeuDia d={dados.meuDia} /> : null}
    </div>
  )
}

export default function PaginaMinhaMissao() {
  return (
    <ProtegerRota chaveDaPagina="separacao">
      <ConteudoMissao />
    </ProtegerRota>
  )
}
