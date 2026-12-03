'use client'

/**
 * Separação › Indicadores — desempenho por operador e da equipe no período, missões em
 * andamento (com o tempo contra a meta) e as metas de tempo da separação.
 */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { hojeLocal } from '@/lib/logistica'
import {
  ROTULO_STATUS_MISSAO,
  formatarDuracao,
  type IndicadoresSeparacao,
  type MetasSeparacao,
  type StatusMissao,
} from '@/lib/missoes-separacao'
import type { MissaoTela } from '@/lib/servidor/missoes-separacao'
import { cn } from '@/lib/utils'

type Operador = IndicadoresSeparacao & {
  pessoaId: string
  nome: string
  disponivel: boolean
  noTurno: boolean
  missaoAtual: { numero: number; status: StatusMissao } | null
}

type Resposta = {
  periodo: { de: string; ate: string }
  supervisor: boolean
  operadores: Operador[]
  equipe: IndicadoresSeparacao | null
  ativas: MissaoTela[]
  metas: MetasSeparacao
}

const num = (v: number | null) => (v == null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }))
const pct = (v: number | null) => (v == null ? '—' : `${num(v)}%`)

function Cartao({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className="rounded-md border border-border p-3">
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className="text-xl font-semibold tabular-nums">{valor}</p>
    </div>
  )
}

const CAMPOS_METAS: { campo: keyof MetasSeparacao; rotulo: string }[] = [
  { campo: 'tempoBaseSeg', rotulo: 'Tempo base da missão (s)' },
  { campo: 'tempoPorItemSeg', rotulo: 'Tempo por item/linha (s)' },
  { campo: 'tempoPorUnidadeSeg', rotulo: 'Tempo por unidade (s)' },
  { campo: 'prazoAceiteSeg', rotulo: 'Prazo para aceitar a convocação (s)' },
]

function ConteudoIndicadores() {
  const hoje = hojeLocal()
  const [de, setDe] = useState(hoje)
  const [ate, setAte] = useState(hoje)
  const [dados, setDados] = useState<Resposta | null>(null)
  const [erro, setErro] = useState('')
  const [metas, setMetas] = useState<Record<keyof MetasSeparacao, string> | null>(null)
  const [avisoMetas, setAvisoMetas] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [salvando, setSalvando] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<Resposta>('/missoes-separacao/indicadores', { params: { de, ate } })
      setDados(data)
      setErro('')
      setMetas((m) => m ?? (Object.fromEntries(CAMPOS_METAS.map(({ campo }) => [campo, String(data.metas[campo])])) as Record<keyof MetasSeparacao, string>))
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar os indicadores.'))
    }
  }, [de, ate])

  useEffect(() => {
    void carregar()
    // Missões em andamento: atualiza o painel a cada 15 s.
    const t = setInterval(() => void carregar(), 15_000)
    return () => clearInterval(t)
  }, [carregar])

  async function salvarMetas(e: FormEvent) {
    e.preventDefault()
    if (!metas) return
    setSalvando(true)
    setAvisoMetas(null)
    try {
      const corpo = Object.fromEntries(CAMPOS_METAS.map(({ campo }) => [campo, Number(metas[campo].replace(',', '.'))]))
      await clienteHttp.put('/missoes-separacao/metas', corpo)
      setAvisoMetas({ tipo: 'ok', texto: 'Metas salvas. Valem para as próximas missões concluídas.' })
      void carregar()
    } catch (falha) {
      setAvisoMetas({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível salvar as metas.') })
    } finally {
      setSalvando(false)
    }
  }

  const equipe = dados?.equipe

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold">Indicadores da separação</h1>
          <p className="text-sm text-muted-foreground">
            Tempo líquido (sem pausas) contra a meta, produtividade e precisão das leituras de cada operador.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <label htmlFor="indicadores-de" className="text-sm font-medium">
              De
            </label>
            <input id="indicadores-de" name="indicadores-de" type="date" className={classesCampo} value={de} onChange={(e) => setDe(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="indicadores-ate" className="text-sm font-medium">
              Até
            </label>
            <input id="indicadores-ate" name="indicadores-ate" type="date" className={classesCampo} value={ate} onChange={(e) => setAte(e.target.value)} />
          </div>
          <Button type="button" variant="outline" onClick={() => void carregar()}>
            Atualizar
          </Button>
          <Button asChild variant="outline">
            <Link href="/separacao/missao">Minha missão</Link>
          </Button>
        </div>
      </div>

      {erro ? (
        <p className="text-sm text-destructive" role="alert">
          {erro}
        </p>
      ) : null}
      {!dados && !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}

      {equipe ? (
        <section aria-labelledby="titulo-equipe" className="space-y-2">
          <h2 id="titulo-equipe" className="font-semibold">
            Equipe no período
          </h2>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-8">
            <Cartao rotulo="Missões concluídas" valor={String(equipe.missoes)} />
            <Cartao rotulo="Itens" valor={String(equipe.itens)} />
            <Cartao rotulo="Unidades" valor={String(equipe.unidades)} />
            <Cartao rotulo="Itens por hora" valor={num(equipe.itensPorHora)} />
            <Cartao rotulo="No prazo" valor={pct(equipe.noPrazoPct)} />
            <Cartao rotulo="Precisão" valor={pct(equipe.precisaoPct)} />
            <Cartao rotulo="Aceite médio" valor={formatarDuracao(equipe.tempoMedioAceiteSeg)} />
            <Cartao rotulo="Recusas / expiradas" valor={`${equipe.recusas} / ${equipe.expiradas}`} />
          </div>
        </section>
      ) : null}

      {dados ? (
        <section aria-labelledby="titulo-operadores" className="space-y-2">
          <h2 id="titulo-operadores" className="font-semibold">
            Por operador
          </h2>
          <div className="overflow-x-auto rounded-lg border-2 border-border bg-card">
            <table className="w-full min-w-[60rem] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="px-3 py-2">Operador</th>
                  <th className="px-3 py-2">Agora</th>
                  <th className="px-3 py-2">Missões</th>
                  <th className="px-3 py-2">Itens</th>
                  <th className="px-3 py-2">Unidades</th>
                  <th className="px-3 py-2">Itens/h</th>
                  <th className="px-3 py-2">Unid./h</th>
                  <th className="px-3 py-2">No prazo</th>
                  <th className="px-3 py-2">Precisão</th>
                  <th className="px-3 py-2">Erros</th>
                  <th className="px-3 py-2">Pausas</th>
                  <th className="px-3 py-2">Recusas / expiradas</th>
                </tr>
              </thead>
              <tbody>
                {dados.operadores.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="px-3 py-6 text-center text-muted-foreground">
                      Ninguém com a função Separação de pedidos. Inclua a função no cargo em Pessoas › Cargos.
                    </td>
                  </tr>
                ) : (
                  dados.operadores.map((o) => (
                    <tr key={o.pessoaId} className="border-b border-border last:border-0">
                      <td className="px-3 py-2 font-medium">{o.nome}</td>
                      <td className="px-3 py-2">
                        {o.missaoAtual
                          ? `Missão nº ${o.missaoAtual.numero} (${ROTULO_STATUS_MISSAO[o.missaoAtual.status]})`
                          : o.disponivel
                            ? 'Disponível, aguardando'
                            : 'Indisponível'}
                        {!o.noTurno ? <span className="block text-xs text-muted-foreground">Fora do turno (ponto)</span> : null}
                      </td>
                      <td className="px-3 py-2 tabular-nums">{o.missoes}</td>
                      <td className="px-3 py-2 tabular-nums">{o.itens}</td>
                      <td className="px-3 py-2 tabular-nums">{o.unidades}</td>
                      <td className="px-3 py-2 tabular-nums">{num(o.itensPorHora)}</td>
                      <td className="px-3 py-2 tabular-nums">{num(o.unidadesPorHora)}</td>
                      <td className="px-3 py-2 tabular-nums">{pct(o.noPrazoPct)}</td>
                      <td className="px-3 py-2 tabular-nums">{pct(o.precisaoPct)}</td>
                      <td className="px-3 py-2 tabular-nums">{o.erros}</td>
                      <td className="px-3 py-2 tabular-nums">{formatarDuracao(o.tempoPausaSeg)}</td>
                      <td className="px-3 py-2 tabular-nums">
                        {o.recusas} / {o.expiradas}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {dados?.supervisor ? (
        <section aria-labelledby="titulo-ativas" className="space-y-2">
          <h2 id="titulo-ativas" className="font-semibold">
            Missões em andamento e na fila ({dados.ativas.length})
          </h2>
          <div className="overflow-x-auto rounded-lg border-2 border-border bg-card">
            <table className="w-full min-w-[48rem] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="px-3 py-2">Missão</th>
                  <th className="px-3 py-2">Pedido</th>
                  <th className="px-3 py-2">Situação</th>
                  <th className="px-3 py-2">Operador</th>
                  <th className="px-3 py-2">Itens</th>
                  <th className="px-3 py-2">Tempo / meta</th>
                </tr>
              </thead>
              <tbody>
                {dados.ativas.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                      Nenhuma missão aberta.
                    </td>
                  </tr>
                ) : (
                  dados.ativas.map((m) => {
                    const atrasada = m.tempoLiquidoSeg != null && m.tempoLiquidoSeg > m.metaSeg
                    return (
                      <tr key={m.id} className="border-b border-border last:border-0">
                        <td className="px-3 py-2 font-medium">nº {m.numero}</td>
                        <td className="px-3 py-2">
                          nº {m.pedidoVendaNumero ?? '—'}
                          <span className="block text-xs text-muted-foreground">{m.clienteNome}</span>
                        </td>
                        <td className="px-3 py-2">{ROTULO_STATUS_MISSAO[m.status as StatusMissao]}</td>
                        <td className="px-3 py-2">{m.responsavelNome ?? 'Aguardando alguém disponível'}</td>
                        <td className="px-3 py-2 tabular-nums">
                          {m.itensCompletos} de {m.totalItens}
                        </td>
                        <td className={cn('px-3 py-2 tabular-nums', atrasada && 'font-semibold text-destructive')}>
                          {formatarDuracao(m.tempoLiquidoSeg)} / {formatarDuracao(m.metaSeg)}
                          {atrasada ? ' — acima da meta' : ''}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {dados?.supervisor && metas ? (
        <section aria-labelledby="titulo-metas" className="space-y-2 rounded-lg border-2 border-border bg-card p-4">
          <h2 id="titulo-metas" className="font-semibold">
            Metas de tempo
          </h2>
          <p className="text-sm text-muted-foreground">
            Meta da missão = base + (itens × tempo por item) + (unidades × tempo por unidade). Exemplo com 3 itens e 10 unidades:{' '}
            {formatarDuracao(
              Number(metas.tempoBaseSeg) + 3 * Number(metas.tempoPorItemSeg) + 10 * Number(metas.tempoPorUnidadeSeg)
            )}
            .
          </p>
          <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => void salvarMetas(e)}>
            {CAMPOS_METAS.map(({ campo, rotulo }) => (
              <div key={campo} className="space-y-1">
                <label htmlFor={`meta-${campo}`} className="text-sm font-medium">
                  {rotulo}
                </label>
                <input
                  id={`meta-${campo}`}
                  name={`meta-${campo}`}
                  inputMode="numeric"
                  className={classesCampo}
                  value={metas[campo]}
                  onChange={(e) => setMetas((m) => (m ? { ...m, [campo]: e.target.value } : m))}
                />
              </div>
            ))}
            <div className="sm:col-span-2 lg:col-span-4">
              <Button type="submit" disabled={salvando}>
                Salvar metas
              </Button>
            </div>
          </form>
          {avisoMetas ? (
            <p role={avisoMetas.tipo === 'erro' ? 'alert' : 'status'} className={cn('text-sm', avisoMetas.tipo === 'erro' ? 'text-destructive' : 'text-emerald-700')}>
              {avisoMetas.texto}
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  )
}

export default function PaginaIndicadoresSeparacao() {
  return (
    <ProtegerRota chaveDaPagina="indicadores-separacao" chavesDaPagina={['separacao']}>
      <ConteudoIndicadores />
    </ProtegerRota>
  )
}
