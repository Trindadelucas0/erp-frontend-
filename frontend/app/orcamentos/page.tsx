'use client'

/**
 * Vendas › Orçamentos — o CRM do vendedor.
 *
 * O vendedor vê só os orçamentos dele (o servidor filtra; Administrador e demais cargos
 * veem todos, com filtro por vendedor). Funil por etapa (Novo, Em contato, Em negociação),
 * registro de cada contato com o próximo contato agendado, e justificativa obrigatória
 * dos orçamentos que não fecharam (motivo de perda), inclusive os vencidos.
 */
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouterComTransicao as useRouter } from '@/components/compartilhado/provedor-transicao-telas'
import { Plus } from 'lucide-react'
import { ModalConfirmacao } from '@/components/compartilhado/modal-confirmacao'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { CampoBuscaLista } from '@/components/compartilhado/campo-busca-lista'
import { Abas } from '@/components/ui/abas'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Modal } from '@/components/ui/modal'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { classesCampo } from '@/components/ui/classes-campo'
import { usePermissao } from '@/hooks/use-permissao'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { textosContemTodosTermos } from '@/lib/normalizar-busca'
import { formatarDataCivil } from '@/lib/orcamento-layout'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import { clienteHttp } from '@/services/api'
import { ModalLiberacaoDesconto, descontoAcimaDoLimite } from '@/components/orcamentos/campos-liberacao-desconto'
import type { LiberacaoDesconto } from '@/lib/descontos'
import {
  ETAPAS_CRM,
  MOTIVOS_PERDA,
  ROTULO_SITUACAO_CRM,
  contatoAtrasado,
  crmDo,
  rotuloMotivo,
  situacaoCrm,
  type CrmOrcamento,
  type EtapaCrm,
  type SituacaoCrm,
} from '@/lib/vendas/crm'

type Orcamento = {
  id: string
  numero: string
  clienteNome: string
  data: string
  validade?: string | null
  status: string
  total: number
  vendedorId?: string
  crm?: Partial<CrmOrcamento> | null
}
type Usuario = { id: string; name?: string; nome?: string }
type Visao = 'funil' | 'vencidos' | 'ganhos' | 'perdidos' | 'todos'

function hojeIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function diasAte(data: string, hoje: string) {
  return Math.round((Date.parse(`${data.slice(0, 10)}T12:00:00`) - Date.parse(`${hoje}T12:00:00`)) / 86_400_000)
}

const VARIANTE_SITUACAO: Record<SituacaoCrm, 'info' | 'pendente' | 'sucesso' | 'inativo'> = {
  negociacao: 'info',
  vencido: 'pendente',
  ganho: 'sucesso',
  perdido: 'inativo',
}

function Indicador({ rotulo, valor, detalhe, destaque }: { rotulo: string; valor: string; detalhe?: string; destaque?: boolean }) {
  return (
    <div className={`rounded-md border p-3 ${destaque ? 'border-amber-500/60 bg-amber-500/5' : 'border-border'}`}>
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className="text-xl font-semibold tabular-nums">{valor}</p>
      {detalhe && <p className="text-xs text-muted-foreground">{detalhe}</p>}
    </div>
  )
}

function ConteudoDaPagina() {
  const roteador = useRouter()
  const { perfil } = useSessaoDoUsuario()
  const podeAprovar = usePermissao('vendas:approve')
  const [busca, setBusca] = useState('')
  const [orcamentos, setOrcamentos] = useState<Orcamento[]>([])
  const [usuarios, setUsuarios] = useState<Usuario[]>([])
  const [vendedorFiltro, setVendedorFiltro] = useState('')
  const [visao, setVisao] = useState<Visao>('funil')
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [finalizandoId, setFinalizandoId] = useState<string | null>(null)
  const [confirmarFinalizar, setConfirmarFinalizar] = useState<{ id: string; numero: string } | null>(null)
  const [liberacaoPendente, setLiberacaoPendente] = useState<{ id: string; mensagem: string } | null>(null)
  // Modais do CRM
  const [contato, setContato] = useState<Orcamento | null>(null)
  const [perda, setPerda] = useState<Orcamento | null>(null)
  const [reabrir, setReabrir] = useState<Orcamento | null>(null)
  const [historico, setHistorico] = useState<Orcamento | null>(null)
  const [textoContato, setTextoContato] = useState('')
  const [etapaContato, setEtapaContato] = useState<EtapaCrm>('novo')
  const [proximoContato, setProximoContato] = useState('')
  const [motivo, setMotivo] = useState('')
  const [detalhe, setDetalhe] = useState('')
  const [novaValidade, setNovaValidade] = useState('')
  const [erroModal, setErroModal] = useState('')
  const [minhaMeta, setMinhaMeta] = useState<{ meta: number | null; realizado: number; percentual: number | null; faltaPorDia: number | null } | null>(null)
  const [enviando, setEnviando] = useState(false)
  const hoje = hojeIso()

  const carregar = useCallback(() => {
    setCarregando(true)
    setErro('')
    return clienteHttp
      .get<{ orcamentos: Orcamento[] }>('/orcamentos')
      .then(({ data }) => setOrcamentos(data.orcamentos))
      .catch((falha: unknown) => setErro(extrairMensagemApi(falha, 'Não foi possível carregar os orçamentos.')))
      .finally(() => setCarregando(false))
  }, [])

  useEffect(() => {
    void carregar()
    // Meta do mês de quem está logado (Configurações › Vendas › Metas de Vendas).
    clienteHttp
      .get<{ meta: number | null; realizado: number; percentual: number | null; faltaPorDia: number | null }>('/metas-vendas/minha')
      .then(({ data }) => setMinhaMeta(data))
      .catch(() => setMinhaMeta(null))
    clienteHttp
      .get<{ usuarios: Usuario[] }>('/users')
      .then(({ data }) => setUsuarios(data.usuarios ?? []))
      .catch(() => setUsuarios([]))
  }, [carregar])

  const nomeVendedor = useCallback((id?: string) => {
    const u = usuarios.find((x) => x.id === id)
    return u?.nome ?? u?.name ?? '—'
  }, [usuarios])

  const vendedoresNaLista = useMemo(() => [...new Set(orcamentos.map((o) => o.vendedorId).filter(Boolean))] as string[], [orcamentos])
  const variosVendedores = vendedoresNaLista.length > 1 || (!!perfil?.ehAdmin && vendedoresNaLista.length > 0)

  const visiveis = useMemo(
    () =>
      orcamentos.filter(
        (o) => (!vendedorFiltro || o.vendedorId === vendedorFiltro) && textosContemTodosTermos([o.numero, o.clienteNome], busca)
      ),
    [orcamentos, vendedorFiltro, busca]
  )

  const comSituacao = useMemo(() => visiveis.map((o) => ({ o, situacao: situacaoCrm(o, hoje), crm: crmDo(o) })), [visiveis, hoje])

  const indicadores = useMemo(() => {
    const mes = hoje.slice(0, 7)
    const negociacao = comSituacao.filter((x) => x.situacao === 'negociacao')
    const ganhosMes = comSituacao.filter((x) => x.situacao === 'ganho' && String(x.o.data).startsWith(mes))
    const perdidosMes = comSituacao.filter((x) => x.situacao === 'perdido' && (x.crm.perda?.em ?? '').startsWith(mes))
    const encerrados = ganhosMes.length + perdidosMes.length
    return {
      negociacao: negociacao.length,
      valorNegociacao: negociacao.reduce((s, x) => s + Number(x.o.total || 0), 0),
      vencidos: comSituacao.filter((x) => x.situacao === 'vencido').length,
      atrasados: comSituacao.filter((x) => contatoAtrasado(x.o, hoje)).length,
      ganhosMes: ganhosMes.length,
      valorGanhosMes: ganhosMes.reduce((s, x) => s + Number(x.o.total || 0), 0),
      perdidosMes: perdidosMes.length,
      conversao: encerrados ? Math.round((ganhosMes.length / encerrados) * 100) : null,
    }
  }, [comSituacao, hoje])

  const filtrados = useMemo(() => {
    if (visao === 'todos') return comSituacao
    const alvo: Record<Exclude<Visao, 'funil' | 'todos'>, SituacaoCrm> = { vencidos: 'vencido', ganhos: 'ganho', perdidos: 'perdido' }
    if (visao === 'funil') return comSituacao.filter((x) => x.situacao === 'negociacao')
    return comSituacao.filter((x) => x.situacao === alvo[visao])
  }, [comSituacao, visao])

  async function executarFinalizar(id: string, liberacao?: LiberacaoDesconto) {
    setFinalizandoId(id)
    setErro('')
    setAviso('')
    try {
      await clienteHttp.post(`/orcamentos/${id}/finalizar`, liberacao ? { liberacao } : {})
      setLiberacaoPendente(null)
      setAviso('Pedido fechado. O orçamento foi para “Fechados”.')
      await carregar()
    } catch (falha: unknown) {
      if (liberacao) throw falha
      const acima = descontoAcimaDoLimite(falha)
      if (acima) setLiberacaoPendente({ id, mensagem: acima })
      else setErro(extrairMensagemApi(falha, 'Não foi possível fechar o pedido.'))
    } finally {
      setFinalizandoId(null)
      setConfirmarFinalizar(null)
    }
  }

  function abrirContato(o: Orcamento) {
    const crm = crmDo(o)
    setContato(o)
    setTextoContato('')
    setEtapaContato(crm.etapa)
    setProximoContato(crm.proximoContato ?? '')
    setErroModal('')
  }

  function abrirPerda(o: Orcamento) {
    setPerda(o)
    setMotivo('')
    setDetalhe('')
    setErroModal('')
  }

  function abrirReabrir(o: Orcamento) {
    setReabrir(o)
    const d = new Date()
    d.setDate(d.getDate() + 7)
    setNovaValidade(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)
    setErroModal('')
  }

  async function enviarAcao(o: Orcamento, acao: 'crm' | 'perder' | 'reabrir', corpo: Record<string, unknown>, sucesso: string) {
    setEnviando(true)
    setErroModal('')
    try {
      await clienteHttp.post(`/orcamentos/${o.id}/${acao}`, corpo)
      setAviso(sucesso)
      setContato(null)
      setPerda(null)
      setReabrir(null)
      await carregar()
    } catch (falha) {
      setErroModal(extrairMensagemApi(falha, 'Não foi possível registrar.'))
    } finally {
      setEnviando(false)
    }
  }

  function salvarContato(e: FormEvent) {
    e.preventDefault()
    if (!contato) return
    const crm = crmDo(contato)
    if (!textoContato.trim() && etapaContato === crm.etapa && proximoContato === (crm.proximoContato ?? '')) {
      return setErroModal('Escreva o que foi conversado, mude a etapa ou agende o próximo contato.')
    }
    void enviarAcao(contato, 'crm', { texto: textoContato.trim(), etapa: etapaContato, proximoContato: proximoContato || null }, `Contato do orçamento ${contato.numero} registrado.`)
  }

  function salvarPerda(e: FormEvent) {
    e.preventDefault()
    if (!perda) return
    if (!motivo) return setErroModal('Escolha o motivo.')
    if (detalhe.trim().length < 5) return setErroModal('Explique em poucas palavras o que aconteceu.')
    void enviarAcao(perda, 'perder', { motivo, detalhe: detalhe.trim() }, `Orçamento ${perda.numero} marcado como perdido. Justificativa registrada.`)
  }

  function salvarReabrir(e: FormEvent) {
    e.preventDefault()
    if (!reabrir) return
    if (!novaValidade || novaValidade < hoje) return setErroModal('A nova validade precisa ser hoje ou depois.')
    void enviarAcao(reabrir, 'reabrir', { validade: novaValidade }, `Orçamento ${reabrir.numero} de volta à negociação.`)
  }

  function Acoes({ o, situacao }: { o: Orcamento; situacao: SituacaoCrm }) {
    return (
      <div className="flex flex-wrap gap-1.5">
        <Button type="button" variant="outline" size="sm" name={`abrir-orcamento-${o.numero}`} onClick={() => roteador.push(`/orcamentos/${o.id}`)}>
          Abrir
        </Button>
        {situacao === 'negociacao' && (
          <Button type="button" variant="outline" size="sm" name={`contato-orcamento-${o.numero}`} onClick={() => abrirContato(o)}>
            Registrar contato
          </Button>
        )}
        {(situacao === 'negociacao' || situacao === 'vencido') && (
          <Button type="button" variant="outline" size="sm" name={`perder-orcamento-${o.numero}`} onClick={() => abrirPerda(o)}>
            {situacao === 'vencido' ? 'Justificar: não fechou' : 'Não fechou'}
          </Button>
        )}
        {(situacao === 'vencido' || situacao === 'perdido') && (
          <Button type="button" variant="outline" size="sm" name={`reabrir-orcamento-${o.numero}`} onClick={() => abrirReabrir(o)}>
            Reabrir negociação
          </Button>
        )}
        {podeAprovar && situacao === 'negociacao' && (
          <Button type="button" size="sm" name={`fechar-pedido-${o.numero}`} disabled={finalizandoId === o.id} onClick={() => setConfirmarFinalizar({ id: o.id, numero: o.numero })}>
            {finalizandoId === o.id ? 'Fechando…' : 'Fechar pedido'}
          </Button>
        )}
        <Button type="button" variant="ghost" size="sm" name={`historico-orcamento-${o.numero}`} onClick={() => setHistorico(o)}>
          Histórico
        </Button>
      </div>
    )
  }

  function Cartao({ o, crm }: { o: Orcamento; crm: CrmOrcamento }) {
    const atrasado = contatoAtrasado(o, hoje)
    const dias = o.validade ? diasAte(o.validade, hoje) : null
    const ultimo = crm.interacoes[crm.interacoes.length - 1]
    return (
      <article aria-label={`Orçamento ${o.numero} de ${o.clienteNome}`} className="space-y-2 rounded-md border border-border bg-background p-3 text-sm">
        <div className="flex items-start justify-between gap-2">
          <p className="font-medium">
            Nº {o.numero} · {o.clienteNome || 'Sem cliente'}
          </p>
          <p className="font-semibold tabular-nums">{formatarMoeda(o.total)}</p>
        </div>
        <p className="text-xs text-muted-foreground">
          Criado em {formatarDataCivil(o.data)}
          {dias != null && ` · ${dias === 0 ? 'vence hoje' : `vence em ${dias} dia(s)`}`}
          {variosVendedores && ` · ${nomeVendedor(o.vendedorId)}`}
        </p>
        <p className={`text-xs ${atrasado ? 'font-semibold text-destructive' : ''}`}>
          {crm.proximoContato
            ? `${atrasado ? 'Contato atrasado: era ' : 'Próximo contato: '}${formatarDataCivil(crm.proximoContato)}`
            : 'Sem próximo contato agendado'}
        </p>
        {ultimo && <p className="line-clamp-2 text-xs text-muted-foreground">Último: {ultimo.texto}</p>}
        <Acoes o={o} situacao="negociacao" />
      </article>
    )
  }

  const abasVisao = [
    { id: 'funil', rotulo: `Funil (${indicadores.negociacao})` },
    { id: 'vencidos', rotulo: `Vencidos para justificar (${indicadores.vencidos})` },
    { id: 'ganhos', rotulo: 'Fechados' },
    { id: 'perdidos', rotulo: 'Perdidos' },
    { id: 'todos', rotulo: 'Todos' },
  ]

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina caminho="Vendas > Orçamentos">Orçamentos</TituloPagina>

      {minhaMeta?.meta != null && (
        <section aria-label="Minha meta do mês" className="space-y-2 rounded-md border border-border p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold">Minha meta do mês</h2>
            <p className="text-sm tabular-nums">
              {formatarMoeda(minhaMeta.realizado)} de {formatarMoeda(minhaMeta.meta)} · <strong>{(minhaMeta.percentual ?? 0).toLocaleString('pt-BR')}% atingido</strong>
            </p>
          </div>
          <div className="h-2 overflow-hidden rounded bg-muted" aria-hidden="true">
            <div
              className={`h-full ${(minhaMeta.percentual ?? 0) >= 100 ? 'bg-emerald-600' : (minhaMeta.percentual ?? 0) >= 70 ? 'bg-amber-500' : 'bg-destructive'}`}
              style={{ width: `${Math.min(100, minhaMeta.percentual ?? 0)}%` }}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {(minhaMeta.percentual ?? 0) >= 100
              ? 'Meta batida! Tudo o que vender agora passa da meta.'
              : `Para bater a meta, venda em média ${formatarMoeda(minhaMeta.faltaPorDia ?? 0)} por dia até o fim do mês.`}
          </p>
        </section>
      )}

      <section aria-label="Indicadores dos orçamentos" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Indicador rotulo="Em negociação" valor={String(indicadores.negociacao)} detalhe={formatarMoeda(indicadores.valorNegociacao)} />
        <Indicador rotulo="Vencidos para justificar" valor={String(indicadores.vencidos)} destaque={indicadores.vencidos > 0} />
        <Indicador rotulo="Contatos atrasados" valor={String(indicadores.atrasados)} destaque={indicadores.atrasados > 0} />
        <Indicador rotulo="Fechados no mês" valor={String(indicadores.ganhosMes)} detalhe={formatarMoeda(indicadores.valorGanhosMes)} />
        <Indicador rotulo="Perdidos no mês" valor={String(indicadores.perdidosMes)} />
        <Indicador rotulo="Conversão no mês" valor={indicadores.conversao == null ? '—' : `${indicadores.conversao}%`} detalhe="fechados ÷ (fechados + perdidos)" />
      </section>

      <CardPadrao
        titulo={perfil?.ehAdmin ? 'Orçamentos' : 'Meus orçamentos'}
        acoes={
          <BotaoPrimario type="button" name="novo-orcamento" onClick={() => roteador.push('/orcamentos/novo')}>
            <Plus className="mr-1 inline size-4" />
            Novo orçamento
          </BotaoPrimario>
        }
      >
        <div className="mb-3 flex flex-wrap items-end gap-3 print:hidden">
          <CampoBuscaLista
            nomeCampo="busca-lista-orcamentos"
            rotulo="Busca"
            className="sm:max-w-xs"
            placeholder="Nº ou cliente"
            value={busca}
            onChange={(evento) => setBusca(evento.target.value)}
          />
          {variosVendedores && (
            <div className="space-y-1">
              <label htmlFor="filtro-vendedor" className="text-sm font-medium">
                Vendedor
              </label>
              <select id="filtro-vendedor" name="filtro-vendedor" className={classesCampo} value={vendedorFiltro} onChange={(e) => setVendedorFiltro(e.target.value)}>
                <option value="">Todos os vendedores</option>
                {vendedoresNaLista.map((id) => (
                  <option key={id} value={id}>
                    {nomeVendedor(id)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <Abas abas={abasVisao} abaAtiva={visao} aoMudar={(id) => setVisao(id as Visao)} />

        {aviso ? (
          <p className="my-3 text-sm text-primary" role="status">
            {aviso}
          </p>
        ) : null}

        {erro ? (
          <p className="mt-3 text-sm text-destructive" role="alert">
            {erro}
          </p>
        ) : carregando ? (
          <p className="mt-3 text-sm text-muted-foreground">Carregando…</p>
        ) : visao === 'funil' ? (
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            {ETAPAS_CRM.map((etapa) => {
              const daEtapa = filtrados.filter((x) => x.crm.etapa === etapa.valor)
              return (
                <section key={etapa.valor} aria-labelledby={`etapa-${etapa.valor}`} className="space-y-2 rounded-md bg-muted/40 p-2">
                  <h3 id={`etapa-${etapa.valor}`} className="flex justify-between px-1 text-sm font-semibold">
                    <span>{etapa.rotulo}</span>
                    <span className="text-muted-foreground">
                      {daEtapa.length} · {formatarMoeda(daEtapa.reduce((s, x) => s + Number(x.o.total || 0), 0))}
                    </span>
                  </h3>
                  {daEtapa.length === 0 && <p className="px-1 text-xs text-muted-foreground">Nenhum orçamento nesta etapa.</p>}
                  {daEtapa.map((x) => (
                    <Cartao key={x.o.id} o={x.o} crm={x.crm} />
                  ))}
                </section>
              )
            })}
          </div>
        ) : filtrados.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">{visao === 'vencidos' ? 'Nenhum orçamento vencido sem justificativa.' : 'Nenhum orçamento.'}</p>
        ) : (
          <div className="mt-3 min-w-0 overflow-x-auto">
            {visao === 'vencidos' && (
              <p className="mb-2 text-sm">Estes orçamentos passaram da validade sem fechar. Justifique por que não fecharam ou reabra com uma nova validade.</p>
            )}
            <table className="w-full min-w-[820px] text-sm">
              <caption className="sr-only">Lista de orçamentos</caption>
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="px-2 py-2 font-medium">Nº</th>
                  <th className="px-2 py-2 font-medium">Cliente</th>
                  {variosVendedores && <th className="px-2 py-2 font-medium">Vendedor</th>}
                  <th className="px-2 py-2 font-medium">Data</th>
                  <th className="px-2 py-2 font-medium">Validade</th>
                  <th className="px-2 py-2 font-medium">Situação</th>
                  <th className="px-2 py-2 text-right font-medium">Total</th>
                  <th className="px-2 py-2 font-medium">Ações</th>
                </tr>
              </thead>
              <tbody>
                {filtrados.map(({ o, situacao, crm }) => (
                  <tr key={o.id} className="border-b border-border/70 align-top">
                    <td className="px-2 py-3 font-medium">{o.numero}</td>
                    <td className="px-2 py-3">{o.clienteNome}</td>
                    {variosVendedores && <td className="px-2 py-3">{nomeVendedor(o.vendedorId)}</td>}
                    <td className="px-2 py-3">{formatarDataCivil(o.data)}</td>
                    <td className="px-2 py-3">{o.validade ? formatarDataCivil(o.validade) : '—'}</td>
                    <td className="px-2 py-3">
                      <BadgeStatus variante={VARIANTE_SITUACAO[situacao]}>{ROTULO_SITUACAO_CRM[situacao]}</BadgeStatus>
                      {crm.perda && (
                        <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                          {rotuloMotivo(crm.perda.motivo)}: {crm.perda.detalhe}
                        </p>
                      )}
                    </td>
                    <td className="px-2 py-3 text-right tabular-nums">{formatarMoeda(o.total)}</td>
                    <td className="px-2 py-3">
                      <Acoes o={o} situacao={situacao} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardPadrao>

      <Modal
        aberto={!!contato}
        aoFechar={() => !enviando && setContato(null)}
        titulo={contato ? `Registrar contato — orçamento ${contato.numero}` : ''}
        descricao={contato?.clienteNome}
        largura="lg"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => setContato(null)} disabled={enviando}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" form="form-contato" name="salvar-contato" disabled={enviando}>
              {enviando ? 'Salvando...' : 'Salvar contato'}
            </BotaoPrimario>
          </>
        }
      >
        <form id="form-contato" className="space-y-3" onSubmit={salvarContato} noValidate>
          {erroModal && <p role="alert" className="text-sm text-destructive">{erroModal}</p>}
          <div className="space-y-1">
            <label htmlFor="contato-texto" className="text-sm font-medium">
              O que foi conversado
            </label>
            <textarea id="contato-texto" name="contato-texto" rows={3} className={classesCampo + ' h-auto'} value={textoContato} onChange={(e) => setTextoContato(e.target.value)} placeholder="Ex.: cliente pediu desconto à vista; vai decidir na sexta" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="contato-etapa" className="text-sm font-medium">
                Etapa
              </label>
              <select id="contato-etapa" name="contato-etapa" className={classesCampo} value={etapaContato} onChange={(e) => setEtapaContato(e.target.value as EtapaCrm)}>
                {ETAPAS_CRM.map((e) => (
                  <option key={e.valor} value={e.valor}>
                    {e.rotulo}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="contato-proximo" className="text-sm font-medium">
                Próximo contato
              </label>
              <input id="contato-proximo" name="contato-proximo" type="date" className={classesCampo} value={proximoContato} onChange={(e) => setProximoContato(e.target.value)} />
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        aberto={!!perda}
        aoFechar={() => !enviando && setPerda(null)}
        titulo={perda ? `Por que o orçamento ${perda.numero} não fechou?` : ''}
        descricao="A justificativa é obrigatória e fica no histórico. Ajuda a entender por que as vendas se perdem."
        largura="lg"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => setPerda(null)} disabled={enviando}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" form="form-perda" name="confirmar-perda" disabled={enviando}>
              {enviando ? 'Salvando...' : 'Registrar que não fechou'}
            </BotaoPrimario>
          </>
        }
      >
        <form id="form-perda" className="space-y-3" onSubmit={salvarPerda} noValidate>
          {erroModal && <p role="alert" className="text-sm text-destructive">{erroModal}</p>}
          <div className="space-y-1">
            <label htmlFor="perda-motivo" className="text-sm font-medium">
              Motivo (obrigatório)
            </label>
            <select id="perda-motivo" name="perda-motivo" className={classesCampo} value={motivo} onChange={(e) => setMotivo(e.target.value)}>
              <option value="">Escolha o motivo</option>
              {MOTIVOS_PERDA.map((m) => (
                <option key={m.valor} value={m.valor}>
                  {m.rotulo}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="perda-detalhe" className="text-sm font-medium">
              O que aconteceu (obrigatório)
            </label>
            <textarea id="perda-detalhe" name="perda-detalhe" rows={3} className={classesCampo + ' h-auto'} value={detalhe} onChange={(e) => setDetalhe(e.target.value)} placeholder="Ex.: concorrente ofereceu 8% a menos e entrega amanhã" />
          </div>
        </form>
      </Modal>

      <Modal
        aberto={!!reabrir}
        aoFechar={() => !enviando && setReabrir(null)}
        titulo={reabrir ? `Reabrir a negociação do orçamento ${reabrir.numero}` : ''}
        descricao="O orçamento volta para o funil com a nova validade."
        largura="md"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => setReabrir(null)} disabled={enviando}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" form="form-reabrir" name="confirmar-reabrir" disabled={enviando}>
              Reabrir
            </BotaoPrimario>
          </>
        }
      >
        <form id="form-reabrir" className="space-y-3" onSubmit={salvarReabrir} noValidate>
          {erroModal && <p role="alert" className="text-sm text-destructive">{erroModal}</p>}
          <div className="space-y-1">
            <label htmlFor="reabrir-validade" className="text-sm font-medium">
              Nova validade
            </label>
            <input id="reabrir-validade" name="reabrir-validade" type="date" min={hoje} className={classesCampo} value={novaValidade} onChange={(e) => setNovaValidade(e.target.value)} />
          </div>
          <p className="text-xs text-muted-foreground">Confira os preços antes de enviar de novo ao cliente: eles podem ter mudado.</p>
        </form>
      </Modal>

      <Modal
        aberto={!!historico}
        aoFechar={() => setHistorico(null)}
        titulo={historico ? `Histórico do orçamento ${historico.numero}` : ''}
        descricao={historico?.clienteNome}
        largura="lg"
        rodape={
          <Button type="button" variant="outline" onClick={() => setHistorico(null)}>
            Fechar
          </Button>
        }
      >
        {historico && (
          <ol className="space-y-2 text-sm">
            {crmDo(historico).interacoes.length === 0 && <li className="text-muted-foreground">Sem registros ainda.</li>}
            {[...crmDo(historico).interacoes].reverse().map((i, idx) => (
              <li key={idx} className="rounded-md border border-border p-2">
                <p className="text-xs text-muted-foreground">
                  {new Date(i.em).toLocaleString('pt-BR')} · {i.por}
                </p>
                <p>{i.texto}</p>
              </li>
            ))}
          </ol>
        )}
      </Modal>

      <ModalConfirmacao
        aberto={confirmarFinalizar !== null}
        titulo="Fechar pedido?"
        mensagem={confirmarFinalizar ? `O orçamento ${confirmarFinalizar.numero} vira pedido de venda e fica bloqueado para edição.` : ''}
        textoConfirmar="Fechar pedido"
        textoCancelar="Cancelar"
        aoConfirmar={() => {
          if (confirmarFinalizar) void executarFinalizar(confirmarFinalizar.id)
        }}
        aoCancelar={() => setConfirmarFinalizar(null)}
      />
      <ModalLiberacaoDesconto
        mensagem={liberacaoPendente?.mensagem ?? null}
        textoAcao="Liberar e fechar pedido"
        aoLiberar={(liberacao) => (liberacaoPendente ? executarFinalizar(liberacaoPendente.id, liberacao) : Promise.resolve())}
        aoCancelar={() => setLiberacaoPendente(null)}
      />
    </div>
  )
}

export default function PaginaOrcamentos() {
  return (
    <ProtegerRota chaveDaPagina="orcamentos">
      <ConteudoDaPagina />
    </ProtegerRota>
  )
}
