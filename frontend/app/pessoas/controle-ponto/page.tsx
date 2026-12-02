'use client'

/**
 * Pessoas › Controle de ponto — gestão do ponto (não é onde se bate o ponto: o colaborador
 * marca no terminal com leitor de digital).
 * No fim da tela, o painel da Portaria 671 (REP-P): AFD, AEJ, integridade e digitais.
 *
 * O gestor acompanha o mês, trata as pendências (marcação faltando, falta, alertas
 * da CLT), ajusta marcações com motivo e abona faltas justificadas. As marcações
 * originais nunca se apagam (Portaria 671/2021): o ajuste inclui ou desconsidera.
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
import {
  TIPOS_ABONO,
  apurarMes,
  ordenarBatidas,
  validarBatida,
  type ApuracaoDia,
  type RegistroPonto,
  type TipoAbono,
} from '@/lib/rh/ponto'
import type { Funcionario } from '@/lib/funcionarios'
import { PainelPortaria671 } from '@/components/pessoas/painel-portaria-671'
import { useFeriados } from '@/components/pessoas/use-feriados'

type Variante = 'ativo' | 'inativo' | 'pendente' | 'reprovado' | 'sucesso' | 'info'

function rotuloDia(data: string) {
  const chave = diaDaSemana(data)
  return DIAS_SEMANA.find((d) => d.chave === chave)?.rotulo ?? ''
}

function situacaoDoDia(d: ApuracaoDia, hoje: string, tolerancia: number): { rotulo: string; variante: Variante } {
  if (d.foraDoContrato) return { rotulo: 'Fora do contrato', variante: 'inativo' }
  if (d.futuro) return { rotulo: '—', variante: 'inativo' }
  if (d.data === hoje && (d.incompleto || !d.batidas.length)) return { rotulo: 'Hoje — em andamento', variante: 'info' }
  if (d.abonado) return { rotulo: 'Abonado', variante: 'sucesso' }
  if (d.falta) return { rotulo: 'Falta', variante: 'reprovado' }
  if (d.incompleto) return { rotulo: 'Marcação faltando', variante: 'pendente' }
  if (d.previsto === 0 && !d.batidas.length) return { rotulo: d.feriado ? 'Feriado (folga)' : 'Folga', variante: 'inativo' }
  if (d.trabalhoEmFolga) return { rotulo: `Trabalho ${d.feriado ? 'no feriado' : 'na folga'} (100%) ${formatarMinutos(d.saldo)}`, variante: 'info' }
  if (d.atraso > 0) return { rotulo: `Atraso ${d.atraso} min`, variante: 'pendente' }
  if (d.saldo < -tolerancia) return { rotulo: `Faltaram ${formatarMinutos(-d.saldo)}`, variante: 'pendente' }
  if (d.saldo > tolerancia) return { rotulo: `Extra ${formatarMinutos(d.saldo)}`, variante: 'info' }
  return { rotulo: 'OK', variante: 'sucesso' }
}

/** O dia precisa de ação do gestor? */
function diaPendente(d: ApuracaoDia, hoje: string) {
  if (d.foraDoContrato || d.futuro || d.data === hoje) return false
  return d.falta || d.incompleto || d.alertas.length > 0
}

function Indicador({ rotulo, valor, destaque }: { rotulo: string; valor: string; destaque?: 'bom' | 'ruim' }) {
  return (
    <div className="rounded-md border border-border p-3">
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className={cn('text-lg font-semibold', destaque === 'ruim' && 'text-destructive', destaque === 'bom' && 'text-emerald-600')}>{valor}</p>
    </div>
  )
}

type Pendencia = { funcionario: Funcionario; dia: ApuracaoDia; motivo: string }

function ConteudoPonto() {
  const funcionarios = useColecao<Funcionario>('/funcionarios', 'funcionarios')
  const jornadas = useColecao<Jornada>('/jornadas', 'jornadas')
  const registros = useColecao<RegistroPonto>('/registros-ponto', 'registros')
  const [competencia, setCompetencia] = useState(competenciaAtual())
  const [funcionarioId, setFuncionarioId] = useState('')
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const [edicao, setEdicao] = useState<{ funcionario: Funcionario; data: string } | null>(null)
  const [batidasForm, setBatidasForm] = useState<string[]>([])
  const [abono, setAbono] = useState<TipoAbono | ''>('')
  const [motivo, setMotivo] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erroEdicao, setErroEdicao] = useState('')

  const hoje = hojeIsoLocal()
  const feriadosDoMes = useFeriados(competencia)
  const ativos = useMemo(
    () =>
      funcionarios.itens
        .filter((f) => !f.externo && (!f.dataDesligamento || f.dataDesligamento >= `${competencia}-01`))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    [funcionarios.itens, competencia]
  )

  const apuracoes = useMemo(() => {
    const mesAnterior = (() => {
      const [a, m] = competencia.split('-').map(Number)
      const d = new Date(Date.UTC(a, m - 1, 0))
      return d.toISOString().slice(0, 10)
    })()
    return new Map(
      ativos.map((f) => {
        const jornada = jornadas.itens.find((j) => j.id === f.jornadaId) ?? null
        const doMes = registros.itens.filter((r) => r.funcionarioId === f.id && r.data.startsWith(competencia))
        const ultimoDiaAnterior = registros.itens.find((r) => r.funcionarioId === f.id && r.data === mesAnterior)
        const anteriores = ordenarBatidas(ultimoDiaAnterior?.batidas ?? [])
        const apuracao = apurarMes(competencia, doMes, jornada, {
          hoje,
          admissao: f.dataAdmissao,
          desligamento: f.dataDesligamento,
          ultimaSaidaMesAnterior: anteriores.length % 2 === 0 ? anteriores[anteriores.length - 1] ?? null : null,
          feriadosFolga: feriadosDoMes.folgaNoMes,
        })
        return [f.id, { jornada, apuracao, registrosDoMes: doMes }] as const
      })
    )
  }, [ativos, jornadas.itens, registros.itens, competencia, hoje, feriadosDoMes.folgaNoMes])

  const pendencias: Pendencia[] = useMemo(() => {
    const lista: Pendencia[] = []
    for (const f of ativos) {
      const a = apuracoes.get(f.id)
      if (!a) continue
      for (const d of a.apuracao.dias) {
        if (!diaPendente(d, hoje)) continue
        const motivo = d.falta ? 'Falta sem justificativa' : d.incompleto ? 'Marcação faltando' : d.alertas.join(' ')
        lista.push({ funcionario: f, dia: d, motivo })
      }
    }
    return lista.sort((a, b) => a.dia.data.localeCompare(b.dia.data))
  }, [ativos, apuracoes, hoje])

  const selecionado = ativos.find((f) => f.id === funcionarioId)
  const detalhe = selecionado ? apuracoes.get(selecionado.id) : undefined
  const carregando = funcionarios.carregando || jornadas.carregando || registros.carregando
  const registroEdicao = edicao ? registros.itens.find((r) => r.funcionarioId === edicao.funcionario.id && r.data === edicao.data) : undefined

  function abrirDia(funcionario: Funcionario, data: string) {
    const r = registros.itens.find((x) => x.funcionarioId === funcionario.id && x.data === data)
    setEdicao({ funcionario, data })
    setBatidasForm(r?.batidas?.length ? [...r.batidas] : [''])
    setAbono((r?.abono?.tipo as TipoAbono) ?? '')
    setMotivo('')
    setErroEdicao('')
  }

  async function salvarDia(e: FormEvent) {
    e.preventDefault()
    if (!edicao) return
    const preenchidas = batidasForm.map((b) => b.trim()).filter(Boolean)
    const invalida = preenchidas.find((b) => validarBatida(b))
    if (invalida) return setErroEdicao(`${invalida}: ${validarBatida(invalida)}`)
    if (new Set(preenchidas).size !== preenchidas.length) return setErroEdicao('Há marcações repetidas.')
    if (!motivo.trim()) return setErroEdicao('Informe o motivo do ajuste. Ele fica no histórico do ponto.')
    setSalvando(true)
    try {
      await clienteHttp.post('/registros-ponto/ajustar', {
        funcionarioId: edicao.funcionario.id,
        data: edicao.data,
        batidas: ordenarBatidas(preenchidas),
        abono: abono ? { tipo: abono } : null,
        motivo: motivo.trim(),
      })
      setMensagem({ tipo: 'sucesso', texto: `Ponto de ${edicao.funcionario.nome} em ${dataBr(edicao.data)} ajustado.` })
      setEdicao(null)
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

      <Aviso className="print:hidden">
        Esta tela é a gestão do ponto. O colaborador marca no <strong>Terminal de ponto</strong> (leitor de digital), sempre com a
        hora do servidor e comprovante. As marcações originais não se apagam: o ajuste inclui ou desconsidera, sempre com motivo.
      </Aviso>

      <CardPadrao
        titulo={`Gestão do ponto — ${nomeCompetencia(competencia)}`}
        descricao="Resumo do mês por funcionário. Abra um funcionário para ver o espelho do ponto e ajustar."
        acoes={
          <div className="flex flex-wrap items-end gap-3 print:hidden">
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
          <div className="space-y-4">
            <section aria-labelledby="titulo-pendencias" className="space-y-2">
              <h3 id="titulo-pendencias" className="text-sm font-semibold">
                Pendências para tratar ({pendencias.length})
              </h3>
              {!carregando && !pendencias.length && <p className="text-sm text-muted-foreground">Nenhuma pendência no mês.</p>}
              {pendencias.length > 0 && (
                <div className="max-h-72 overflow-auto rounded-md border border-border">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/50">
                        <Th>Dia</Th>
                        <Th>Funcionário</Th>
                        <Th>Marcações</Th>
                        <Th>Pendência</Th>
                        <Th className="sr-only">Ação</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {pendencias.map((p) => (
                        <tr key={`${p.funcionario.id}-${p.dia.data}`} className="border-b border-border last:border-0">
                          <td className="whitespace-nowrap px-2 py-2">{dataBr(p.dia.data)} <span className="text-muted-foreground">{rotuloDia(p.dia.data)}</span></td>
                          <td className="px-2 py-2 font-medium">{p.funcionario.nome}</td>
                          <td className="px-2 py-2 font-mono text-xs">{p.dia.batidas.join('  ') || '—'}</td>
                          <td className="px-2 py-2">{p.motivo}</td>
                          <td className="px-2 py-2 text-right">
                            <Button type="button" variant="outline" size="sm" onClick={() => abrirDia(p.funcionario, p.dia.data)} aria-label={`Tratar pendência de ${p.funcionario.nome} em ${dataBr(p.dia.data)}`}>
                              Tratar
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[1040px] text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <Th>Funcionário</Th>
                    <Th>Jornada</Th>
                    <Th>Dias trab.</Th>
                    <Th>Faltas</Th>
                    <Th>Abonos</Th>
                    <Th>Atrasos</Th>
                    <Th>Marc. faltando</Th>
                    <Th>Alertas CLT</Th>
                    <Th>Extras 50% / banco</Th>
                    <Th>Extras 100%</Th>
                    <Th>Noturno</Th>
                    <Th>Saldo</Th>
                  </tr>
                </thead>
                <tbody>
                  {carregando && <LinhasCarregando colunas={12} />}
                  {!carregando && !ativos.length && <LinhaVazia colunas={12}>Nenhum funcionário cadastrado.</LinhaVazia>}
                  {!carregando &&
                    ativos.map((f) => {
                      const a = apuracoes.get(f.id)
                      if (!a) return null
                      const { jornada, apuracao } = a
                      return (
                        <LinhaTabelaClicavel key={f.id} aoClicar={() => setFuncionarioId(f.id)} ariaLabel={`Ver espelho do ponto de ${f.nome}`}>
                          <td className="px-2 py-2 font-medium">{f.nome}</td>
                          <td className="px-2 py-2 text-muted-foreground">{jornada?.nome ?? <span className="text-amber-700">Sem jornada</span>}</td>
                          <td className="px-2 py-2">{apuracao.diasTrabalhados}</td>
                          <td className={cn('px-2 py-2', apuracao.faltas && 'font-semibold text-destructive')}>{apuracao.faltas}</td>
                          <td className="px-2 py-2">{apuracao.abonos}</td>
                          <td className="px-2 py-2">{apuracao.diasComAtraso}</td>
                          <td className={cn('px-2 py-2', apuracao.incompletos && 'text-amber-700')}>{apuracao.incompletos}</td>
                          <td className={cn('px-2 py-2', apuracao.diasComAlerta && 'font-semibold text-amber-700')}>{apuracao.diasComAlerta}</td>
                          <td className="whitespace-nowrap px-2 py-2">
                            {apuracao.compensacao === 'banco_horas' ? (
                              <span title="Jornada com banco de horas: vai para o banco, não é paga">
                                Banco {apuracao.bancoHoras > 0 ? '+' : ''}
                                {formatarMinutos(apuracao.bancoHoras)}
                              </span>
                            ) : (
                              formatarMinutos(apuracao.extras)
                            )}
                          </td>
                          <td className="whitespace-nowrap px-2 py-2">{formatarMinutos(apuracao.extras100)}</td>
                          <td className="whitespace-nowrap px-2 py-2">{formatarMinutos(apuracao.noturno)}</td>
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
          </div>
        )}

        {selecionado && detalhe && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold">Espelho do ponto — {selecionado.nome} — {nomeCompetencia(competencia)}</p>
                <p className="text-sm text-muted-foreground">
                  {detalhe.jornada ? `${detalhe.jornada.nome}: ${resumoJornada(detalhe.jornada)}` : 'Sem jornada definida — escolha uma no cadastro do funcionário.'}
                </p>
              </div>
              <div className="flex gap-2 print:hidden">
                <Button type="button" variant="outline" onClick={() => window.print()}>Imprimir espelho</Button>
                <Button type="button" variant="outline" onClick={() => setFuncionarioId('')}>← Voltar ao resumo</Button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
              <Indicador rotulo="Trabalhado" valor={formatarMinutos(detalhe.apuracao.trabalhado)} />
              <Indicador rotulo="Previsto até hoje" valor={formatarMinutos(detalhe.apuracao.previsto)} />
              <Indicador rotulo="Saldo" valor={`${detalhe.apuracao.saldo > 0 ? '+' : ''}${formatarMinutos(detalhe.apuracao.saldo)}`} destaque={detalhe.apuracao.saldo < 0 ? 'ruim' : 'bom'} />
              {detalhe.apuracao.compensacao === 'banco_horas' ? (
                <Indicador
                  rotulo="Banco de horas no mês"
                  valor={`${detalhe.apuracao.bancoHoras > 0 ? '+' : ''}${formatarMinutos(detalhe.apuracao.bancoHoras)}`}
                  destaque={detalhe.apuracao.bancoHoras < 0 ? 'ruim' : 'bom'}
                />
              ) : (
                <Indicador rotulo="Extras 50%" valor={formatarMinutos(detalhe.apuracao.extras)} />
              )}
              <Indicador rotulo="Extras 100% (folga)" valor={formatarMinutos(detalhe.apuracao.extras100)} />
              <Indicador rotulo="Noturno (22h–5h)" valor={formatarMinutos(detalhe.apuracao.noturno)} />
              <Indicador rotulo="Faltas" valor={String(detalhe.apuracao.faltas)} destaque={detalhe.apuracao.faltas ? 'ruim' : undefined} />
              <Indicador rotulo="Abonos" valor={String(detalhe.apuracao.abonos)} />
            </div>
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[900px] text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <Th>Dia</Th>
                    <Th>Marcações</Th>
                    <Th>Previsto</Th>
                    <Th>Trabalhado</Th>
                    <Th>Saldo</Th>
                    <Th>Situação</Th>
                    <Th className="print:hidden">Ação</Th>
                  </tr>
                </thead>
                <tbody>
                  {detalhe.apuracao.dias.map((d) => {
                    const s = situacaoDoDia(d, hoje, detalhe.jornada?.toleranciaMinutos ?? 0)
                    const editavel = !d.foraDoContrato && d.data <= hoje
                    const registro = detalhe.registrosDoMes.find((r) => r.data === d.data)
                    const ajustado = (registro?.ajustes?.length ?? 0) > 0
                    return (
                      <tr key={d.data} className={cn('border-b border-border align-top last:border-0', !editavel && 'text-muted-foreground')}>
                        <td className="whitespace-nowrap px-2 py-2">
                          {dataBr(d.data)} <span className="text-muted-foreground">{rotuloDia(d.data)}</span>
                        </td>
                        <td className="px-2 py-2 font-mono text-xs">
                          {d.batidas.length ? d.batidas.join('  ') : '—'}
                          {ajustado && <span className="ml-2 font-sans text-amber-700">(ajustado)</span>}
                        </td>
                        <td className="px-2 py-2">{d.previsto ? formatarMinutos(d.previsto) : '—'}</td>
                        <td className="px-2 py-2">{d.trabalhado ? formatarMinutos(d.trabalhado) : '—'}</td>
                        <td className={cn('px-2 py-2', d.saldo < 0 && 'text-destructive', d.saldo > 0 && 'text-emerald-600')}>
                          {d.saldo ? `${d.saldo > 0 ? '+' : ''}${formatarMinutos(d.saldo)}` : '—'}
                        </td>
                        <td className="px-2 py-2">
                          <BadgeStatus variante={s.variante}>{s.rotulo}</BadgeStatus>
                          {d.noturno > 0 && <p className="mt-1 text-xs text-muted-foreground">Noturno: {formatarMinutos(d.noturno)}</p>}
                          {d.alertas.map((alerta) => (
                            <p key={alerta} className="mt-1 text-xs text-amber-700">⚠ {alerta}</p>
                          ))}
                        </td>
                        <td className="px-2 py-2 print:hidden">
                          {editavel && (
                            <Button type="button" variant="outline" size="sm" onClick={() => abrirDia(selecionado, d.data)} aria-label={`Ajustar ponto de ${dataBr(d.data)}`}>
                              Ajustar
                            </Button>
                          )}
                        </td>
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
        aberto={!!edicao}
        aoFechar={() => !salvando && setEdicao(null)}
        titulo={edicao ? `Ajustar ponto — ${edicao.funcionario.nome} — ${dataBr(edicao.data)}` : ''}
        descricao="Inclua as marcações que faltam ou desconsidere as erradas. As originais continuam guardadas."
        largura="2xl"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => setEdicao(null)} disabled={salvando}>Cancelar</Button>
            <BotaoPrimario type="submit" form="form-ajuste-ponto" disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar ajuste'}</BotaoPrimario>
          </>
        }
      >
        <form id="form-ajuste-ponto" onSubmit={salvarDia} noValidate className="space-y-4">
          {erroEdicao && <Aviso tipo="erro">{erroEdicao}</Aviso>}
          <div className="rounded-md border border-border p-3 text-sm">
            <p className="font-medium">Marcações originais (registrador)</p>
            <p className="mt-1 font-mono text-xs">
              {(registroEdicao?.originais ?? registroEdicao?.batidas ?? []).length
                ? (registroEdicao?.originais ?? registroEdicao?.batidas ?? [])
                    .map((h) => (registroEdicao?.nsr?.[h] ? `${h} (NSR ${registroEdicao.nsr[h]})` : h))
                    .join('  ·  ')
                : 'Nenhuma marcação no registrador.'}
            </p>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Marcações que valem</legend>
            <p className="text-xs text-muted-foreground">Ordem: entrada, saída para intervalo, volta, saída. Remover uma marcação original a desconsidera (não apaga).</p>
            {batidasForm.map((b, i) => (
              <div key={i} className="flex items-end gap-2">
                <div className="space-y-1.5">
                  <label htmlFor={`batida-${i}`} className="text-sm font-medium">{i % 2 === 0 ? 'Entrada' : 'Saída'} {Math.floor(i / 2) + 1}</label>
                  <input id={`batida-${i}`} name={`batida-${i}`} type="time" value={b} onChange={(e) => setBatidasForm((l) => l.map((x, idx) => (idx === i ? e.target.value : x)))} className={cn(classesCampo, 'w-36')} />
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={() => setBatidasForm((l) => l.filter((_, idx) => idx !== i))} aria-label={`Remover marcação ${i + 1}`}>
                  Remover
                </Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={() => setBatidasForm((l) => [...l, ''])}>+ Marcação</Button>
          </fieldset>
          <SelectNativo
            rotulo="Abono do dia (falta ou atraso justificado)"
            name="abono"
            valor={abono}
            aoMudar={(v) => setAbono(v as TipoAbono | '')}
            opcoes={TIPOS_ABONO.map((t) => ({ valor: t.valor, rotulo: t.rotulo }))}
            placeholder="Sem abono"
            dica="Dia abonado não desconta salário nem o descanso semanal (DSR)."
          />
          <AreaTexto rotulo="Motivo do ajuste (obrigatório)" name="motivo" valor={motivo} aoMudar={setMotivo} placeholder="Ex.: esqueceu de marcar a saída; atestado médico de 1 dia" />
          {(registroEdicao?.ajustes?.length ?? 0) > 0 && (
            <div className="rounded-md border border-border p-3 text-xs">
              <p className="mb-1 text-sm font-medium">Histórico de ajustes</p>
              <ul className="space-y-1">
                {registroEdicao!.ajustes!.map((a, i) => (
                  <li key={i}>
                    {new Date(a.em).toLocaleString('pt-BR')} — {a.por}: {a.tipo === 'inclusao' ? 'incluiu' : 'desconsiderou'} {a.hora} · {a.motivo}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {registroEdicao?.abono && (
            <p className="text-xs text-muted-foreground">
              Abono atual: {TIPOS_ABONO.find((t) => t.valor === registroEdicao.abono?.tipo)?.rotulo} — {registroEdicao.abono.motivo} ({registroEdicao.abono.por})
            </p>
          )}
        </form>
      </Modal>

      <PainelPortaria671 funcionarios={ativos} competencia={competencia} />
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
