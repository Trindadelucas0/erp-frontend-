'use client'

/**
 * Pessoas › Controle de ponto — batidas do dia a dia comparadas com a jornada.
 * Visão do mês para todos e detalhe por funcionário, com ajuste manual das batidas.
 */
import { FormEvent, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Modal } from '@/components/ui/modal'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import {
  AreaTexto,
  Aviso,
  LinhaVazia,
  LinhasCarregando,
  SelectNativo,
  SeletorCompetencia,
  Th,
  competenciaAtual,
  dataBr,
  hojeIsoLocal,
  mensagemDeErroApi,
  nomeCompetencia,
  useColecao,
} from '@/components/pessoas/comum'
import { DIAS_SEMANA, diaDaSemana, formatarMinutos, resumoJornada, type Jornada } from '@/lib/rh/jornadas'
import { apurarMes, ordenarBatidas, validarBatida, type ApuracaoDia, type RegistroPonto } from '@/lib/rh/ponto'
import type { Funcionario } from '@/lib/funcionarios'

function rotuloDia(data: string) {
  const chave = diaDaSemana(data)
  return DIAS_SEMANA.find((d) => d.chave === chave)?.rotulo ?? ''
}

function situacaoDoDia(
  d: ApuracaoDia,
  hoje: string,
  tolerancia: number
): { rotulo: string; variante: 'ativo' | 'inativo' | 'pendente' | 'reprovado' | 'sucesso' | 'info' } {
  if (d.foraDoContrato) return { rotulo: 'Fora do contrato', variante: 'inativo' }
  if (d.futuro) return { rotulo: '—', variante: 'inativo' }
  if (d.data === hoje && (d.incompleto || !d.batidas.length)) return { rotulo: 'Hoje — em andamento', variante: 'info' }
  if (d.falta) return { rotulo: 'Falta', variante: 'reprovado' }
  if (d.incompleto) return { rotulo: 'Batida faltando', variante: 'pendente' }
  if (d.previsto === 0 && !d.batidas.length) return { rotulo: 'Folga', variante: 'inativo' }
  if (d.previsto === 0) return { rotulo: 'Trabalho em folga', variante: 'info' }
  if (d.atraso > 0) return { rotulo: `Atraso ${d.atraso} min`, variante: 'pendente' }
  if (d.saldo < -tolerancia) return { rotulo: `Faltaram ${formatarMinutos(-d.saldo)}`, variante: 'pendente' }
  if (d.saldo > tolerancia) return { rotulo: `Extra ${formatarMinutos(d.saldo)}`, variante: 'info' }
  return { rotulo: 'OK', variante: 'sucesso' }
}

function Indicador({ rotulo, valor, destaque }: { rotulo: string; valor: string; destaque?: 'bom' | 'ruim' }) {
  return (
    <div className="rounded-md border border-border p-3">
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className={cn('text-lg font-semibold', destaque === 'ruim' && 'text-destructive', destaque === 'bom' && 'text-emerald-600')}>{valor}</p>
    </div>
  )
}

function ConteudoPonto() {
  const funcionarios = useColecao<Funcionario>('/funcionarios', 'funcionarios')
  const jornadas = useColecao<Jornada>('/jornadas', 'jornadas')
  const registros = useColecao<RegistroPonto>('/registros-ponto', 'registros')
  const [competencia, setCompetencia] = useState(competenciaAtual())
  const [funcionarioId, setFuncionarioId] = useState('')
  const [quemBate, setQuemBate] = useState('')
  const [batendo, setBatendo] = useState(false)
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const [diaEdicao, setDiaEdicao] = useState<string | null>(null)
  const [batidasForm, setBatidasForm] = useState<string[]>([])
  const [observacao, setObservacao] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erroEdicao, setErroEdicao] = useState('')

  const hoje = hojeIsoLocal()
  const ativos = useMemo(
    () => funcionarios.itens.filter((f) => !f.dataDesligamento || f.dataDesligamento >= `${competencia}-01`).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    [funcionarios.itens, competencia]
  )

  function apuracaoDe(f: Funcionario) {
    const jornada = jornadas.itens.find((j) => j.id === f.jornadaId) ?? null
    const doMes = registros.itens.filter((r) => r.funcionarioId === f.id && r.data.startsWith(competencia))
    return {
      jornada,
      apuracao: apurarMes(competencia, doMes, jornada, { hoje, admissao: f.dataAdmissao, desligamento: f.dataDesligamento }),
      registrosDoMes: doMes,
    }
  }

  const selecionado = ativos.find((f) => f.id === funcionarioId)
  const detalhe = selecionado ? apuracaoDe(selecionado) : null
  const carregando = funcionarios.carregando || jornadas.carregando || registros.carregando

  async function baterPonto() {
    if (!quemBate) return setMensagem({ tipo: 'erro', texto: 'Escolha o funcionário para registrar o ponto.' })
    setBatendo(true)
    try {
      const { data } = await clienteHttp.post<{ hora: string; data: string }>('/registros-ponto/bater', { funcionarioId: quemBate })
      const nome = funcionarios.itens.find((f) => f.id === quemBate)?.nome
      setMensagem({ tipo: 'sucesso', texto: `Ponto registrado: ${nome} às ${data.hora} de ${dataBr(data.data)}.` })
      await registros.recarregar()
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível registrar o ponto.') })
    } finally {
      setBatendo(false)
    }
  }

  function abrirDia(data: string) {
    if (!detalhe) return
    const r = detalhe.registrosDoMes.find((x) => x.data === data)
    setDiaEdicao(data)
    setBatidasForm(r?.batidas?.length ? [...r.batidas] : [''])
    setObservacao(r?.observacao ?? '')
    setErroEdicao('')
  }

  async function salvarDia(e: FormEvent) {
    e.preventDefault()
    if (!diaEdicao || !selecionado) return
    const preenchidas = batidasForm.map((b) => b.trim()).filter(Boolean)
    const invalida = preenchidas.find((b) => validarBatida(b))
    if (invalida) return setErroEdicao(`${invalida}: ${validarBatida(invalida)}`)
    if (new Set(preenchidas).size !== preenchidas.length) return setErroEdicao('Há batidas repetidas.')
    if (preenchidas.length && !observacao.trim()) return setErroEdicao('Informe o motivo do ajuste (ex.: esqueceu de bater).')
    setSalvando(true)
    try {
      const existente = registros.itens.find((r) => r.funcionarioId === selecionado.id && r.data === diaEdicao)
      const corpo = { funcionarioId: selecionado.id, data: diaEdicao, batidas: ordenarBatidas(preenchidas), observacao: observacao.trim() || null }
      if (existente && !preenchidas.length) await clienteHttp.delete(`/registros-ponto/${existente.id}`)
      else if (existente) await clienteHttp.put(`/registros-ponto/${existente.id}`, corpo)
      else if (preenchidas.length) await clienteHttp.post('/registros-ponto', corpo)
      setDiaEdicao(null)
      setMensagem({ tipo: 'sucesso', texto: `Ponto de ${dataBr(diaEdicao)} ajustado.` })
      await registros.recarregar()
    } catch (err) {
      setErroEdicao(mensagemDeErroApi(err, 'Não foi possível salvar o ajuste.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="space-y-4">
      {mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}

      <CardPadrao titulo="Registrar ponto agora" descricao="Registra a batida com o horário atual do computador.">
        <div className="flex flex-wrap items-end gap-3">
          <SelectNativo
            className="min-w-64"
            rotulo="Funcionário"
            name="funcionarioBatida"
            valor={quemBate}
            aoMudar={setQuemBate}
            opcoes={ativos.filter((f) => !f.dataDesligamento).map((f) => ({ valor: f.id, rotulo: f.nome }))}
            placeholder={ativos.length ? 'Selecione...' : 'Nenhum funcionário'}
          />
          <BotaoPrimario type="button" onClick={baterPonto} disabled={batendo || !quemBate}>
            {batendo ? 'Registrando...' : 'Bater ponto agora'}
          </BotaoPrimario>
        </div>
      </CardPadrao>

      <CardPadrao
        titulo={`Ponto de ${nomeCompetencia(competencia)}`}
        descricao="Clique num funcionário para ver o dia a dia e ajustar batidas."
        acoes={
          <div className="flex flex-wrap items-end gap-3">
            <SeletorCompetencia valor={competencia} aoMudar={setCompetencia} />
            <SelectNativo
              className="min-w-56"
              rotulo="Funcionário"
              name="funcionarioDetalhe"
              valor={funcionarioId}
              aoMudar={setFuncionarioId}
              opcoes={ativos.map((f) => ({ valor: f.id, rotulo: f.nome }))}
              placeholder="Todos (resumo)"
            />
          </div>
        }
      >
        {registros.erro && <Aviso tipo="erro" className="mb-3">{registros.erro}</Aviso>}

        {!selecionado && (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <Th>Funcionário</Th>
                  <Th>Jornada</Th>
                  <Th>Dias trabalhados</Th>
                  <Th>Faltas</Th>
                  <Th>Atrasos</Th>
                  <Th>Batidas faltando</Th>
                  <Th>Trabalhado / previsto</Th>
                  <Th>Saldo</Th>
                </tr>
              </thead>
              <tbody>
                {carregando && <LinhasCarregando colunas={8} />}
                {!carregando && !ativos.length && <LinhaVazia colunas={8}>Nenhum funcionário cadastrado.</LinhaVazia>}
                {!carregando &&
                  ativos.map((f) => {
                    const { jornada, apuracao } = apuracaoDe(f)
                    return (
                      <LinhaTabelaClicavel key={f.id} aoClicar={() => setFuncionarioId(f.id)} ariaLabel={`Ver ponto de ${f.nome}`}>
                        <td className="px-2 py-2 font-medium">{f.nome}</td>
                        <td className="px-2 py-2 text-muted-foreground">{jornada?.nome ?? <span className="text-amber-700">Sem jornada</span>}</td>
                        <td className="px-2 py-2">{apuracao.diasTrabalhados}</td>
                        <td className={cn('px-2 py-2', apuracao.faltas && 'font-semibold text-destructive')}>{apuracao.faltas}</td>
                        <td className="px-2 py-2">{apuracao.diasComAtraso}</td>
                        <td className={cn('px-2 py-2', apuracao.incompletos && 'text-amber-700')}>{apuracao.incompletos}</td>
                        <td className="whitespace-nowrap px-2 py-2">
                          {formatarMinutos(apuracao.trabalhado)} / {formatarMinutos(apuracao.previsto)}
                        </td>
                        <td className={cn('whitespace-nowrap px-2 py-2 font-medium', apuracao.saldo < 0 ? 'text-destructive' : 'text-emerald-600')}>
                          {apuracao.saldo > 0 ? '+' : ''}
                          {formatarMinutos(apuracao.saldo)}
                        </td>
                      </LinhaTabelaClicavel>
                    )
                  })}
              </tbody>
            </table>
          </div>
        )}

        {selecionado && detalhe && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold">{selecionado.nome}</p>
                <p className="text-sm text-muted-foreground">
                  {detalhe.jornada ? `${detalhe.jornada.nome}: ${resumoJornada(detalhe.jornada)}` : 'Sem jornada definida — escolha uma no cadastro do funcionário.'}
                </p>
              </div>
              <Button type="button" variant="outline" onClick={() => setFuncionarioId('')}>
                ← Voltar ao resumo
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <Indicador rotulo="Trabalhado" valor={formatarMinutos(detalhe.apuracao.trabalhado)} />
              <Indicador rotulo="Previsto até hoje" valor={formatarMinutos(detalhe.apuracao.previsto)} />
              <Indicador rotulo="Saldo" valor={`${detalhe.apuracao.saldo > 0 ? '+' : ''}${formatarMinutos(detalhe.apuracao.saldo)}`} destaque={detalhe.apuracao.saldo < 0 ? 'ruim' : 'bom'} />
              <Indicador rotulo="Faltas" valor={String(detalhe.apuracao.faltas)} destaque={detalhe.apuracao.faltas ? 'ruim' : undefined} />
              <Indicador rotulo="Dias com atraso" valor={String(detalhe.apuracao.diasComAtraso)} />
            </div>
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <Th>Dia</Th>
                    <Th>Batidas</Th>
                    <Th>Previsto</Th>
                    <Th>Trabalhado</Th>
                    <Th>Saldo</Th>
                    <Th>Situação</Th>
                  </tr>
                </thead>
                <tbody>
                  {detalhe.apuracao.dias.map((d) => {
                    const s = situacaoDoDia(d, hoje, detalhe.jornada?.toleranciaMinutos ?? 0)
                    const editavel = !d.foraDoContrato && d.data <= hoje
                    const linha = (
                      <>
                        <td className="whitespace-nowrap px-2 py-2">
                          {dataBr(d.data)} <span className="text-muted-foreground">{rotuloDia(d.data)}</span>
                        </td>
                        <td className="px-2 py-2 font-mono text-xs">{d.batidas.length ? d.batidas.join('  ') : '—'}</td>
                        <td className="px-2 py-2">{d.previsto ? formatarMinutos(d.previsto) : '—'}</td>
                        <td className="px-2 py-2">{d.trabalhado ? formatarMinutos(d.trabalhado) : '—'}</td>
                        <td className={cn('px-2 py-2', d.saldo < 0 && 'text-destructive', d.saldo > 0 && 'text-emerald-600')}>
                          {d.saldo ? `${d.saldo > 0 ? '+' : ''}${formatarMinutos(d.saldo)}` : '—'}
                        </td>
                        <td className="px-2 py-2">
                          <BadgeStatus variante={s.variante}>{s.rotulo}</BadgeStatus>
                        </td>
                      </>
                    )
                    return editavel ? (
                      <LinhaTabelaClicavel key={d.data} aoClicar={() => abrirDia(d.data)} ariaLabel={`Ajustar ponto de ${dataBr(d.data)}`}>
                        {linha}
                      </LinhaTabelaClicavel>
                    ) : (
                      <tr key={d.data} className="border-b border-border text-muted-foreground last:border-0">
                        {linha}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardPadrao>

      <Modal
        aberto={!!diaEdicao}
        aoFechar={() => !salvando && setDiaEdicao(null)}
        titulo={diaEdicao ? `Ajustar ponto — ${selecionado?.nome} — ${dataBr(diaEdicao)}` : ''}
        descricao="Corrija ou inclua batidas. Todo ajuste precisa de um motivo."
        largura="lg"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => setDiaEdicao(null)} disabled={salvando}>Cancelar</Button>
            <BotaoPrimario type="submit" form="form-ajuste-ponto" disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar ajuste'}</BotaoPrimario>
          </>
        }
      >
        <form id="form-ajuste-ponto" onSubmit={salvarDia} noValidate className="space-y-3">
          {erroEdicao && <Aviso tipo="erro">{erroEdicao}</Aviso>}
          <p className="text-xs text-muted-foreground">Ordem: entrada, saída para intervalo, volta, saída.</p>
          {batidasForm.map((b, i) => (
            <div key={i} className="flex items-end gap-2">
              <div className="space-y-1.5">
                <label htmlFor={`batida-${i}`} className="text-sm font-medium">{i % 2 === 0 ? 'Entrada' : 'Saída'} {Math.floor(i / 2) + 1}</label>
                <input id={`batida-${i}`} name={`batida-${i}`} type="time" value={b} onChange={(e) => setBatidasForm((l) => l.map((x, idx) => (idx === i ? e.target.value : x)))} className={cn(classesCampo, 'w-36')} />
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={() => setBatidasForm((l) => l.filter((_, idx) => idx !== i))}>Remover</Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={() => setBatidasForm((l) => [...l, ''])}>+ Batida</Button>
          <AreaTexto rotulo="Motivo do ajuste" name="observacao" valor={observacao} aoMudar={setObservacao} placeholder="Ex.: esqueceu de bater a saída" />
        </form>
      </Modal>
    </div>
  )
}

export default function PaginaControlePonto() {
  return (
    <ProtegerRota chaveDaPagina="controle-ponto">
      <ConteudoPonto />
    </ProtegerRota>
  )
}
