'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Printer, Plus } from 'lucide-react'
import { ComprovanteRecebimento } from '@/components/receber-pagamento/comprovante-recebimento'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { Modal } from '@/components/ui/modal'
import { DetalheNota } from '@/components/notas-fiscais/detalhe-nota'
import type { NotaFiscal } from '@/lib/notas-fiscais'
import { usePermissao } from '@/hooks/use-permissao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import {
  CHAVE_AVISO,
  FORMAS_PAGAMENTO_UI,
  FORMA_CREDITO_CLIENTE,
  fraseSeparacoes,
  rotuloFormaPagamento,
  type FormaPagamentoUi,
} from '@/lib/receber-pagamento-desenvolvimento'
import {
  formaPadraoDoOrcamento,
  formatarMoeda,
  itensNaForma,
  percentualNaForma,
  rotuloCondicaoPagamento,
  totalLinhaOrcamento,
  totalNaForma,
  type OrcamentoListaReceber,
  type OrcamentoRecebimento,
} from '@/lib/receber-pagamento-orcamento'
import { recusaFormaNaoAceita, rotuloFormas } from '@/lib/financeiro/condicoes-pagamento'
import { classesCampo } from '@/components/ui/classes-campo'
import { nomeDoVendedor } from '@/lib/orcamento-layout'
import { useVendedores } from '@/hooks/use-vendedores'
import { clienteHttp } from '@/services/api'
import { TurnoCaixaCard, type TurnoCaixa } from '@/components/receber-pagamento/turno-caixa'
import {
  PagamentoDividido,
  cartaoDaParte,
  conferirPartesNaTela,
  lerReais,
  parteVazia,
  type ParteTela,
} from '@/components/receber-pagamento/pagamento-dividido'
import {
  calcularRecebiveisCartao,
  rotuloCartao,
  tipoCartaoDaForma,
  type ConfigCartao,
  type RecebiveisCartao,
} from '@/lib/financeiro/recebimento-cartao'

type FinanceiroDaVenda = {
  turnoCaixa: { numero: number } | null
  cartoes: (RecebiveisCartao & { nome: string })[]
  boletos: { codigo: string; vencimento: string; valor: number; linhaDigitavel: string }[]
}

function dataBr(iso: string) {
  const [a, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${a}`
}

function hojeIsoLocal() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Texto do que o recebimento gerou no financeiro (turno, recebíveis do cartão, boletos). */
function fraseFinanceiro(f: FinanceiroDaVenda | undefined): string {
  if (!f) return ''
  const partes: string[] = []
  if (f.turnoCaixa) partes.push(`Dinheiro lançado no turno do caixa nº ${f.turnoCaixa.numero}.`)
  for (const cartao of f.cartoes ?? []) {
    const datas = cartao.parcelas.map((p) => `${dataBr(p.vencimento)} ${formatarMoeda(p.valorLiquido)}`).join('; ')
    partes.push(
      `Cartão ${cartao.nome} (${formatarMoeda(cartao.totalBruto)}): ${cartao.parcelas.length} conta(s) a receber da adquirente, retenção ${formatarMoeda(cartao.totalRetido)}, líquido ${formatarMoeda(cartao.totalLiquido)} (${datas}).`
    )
  }
  if (f.boletos.length) {
    const lista = f.boletos.map((b) => `${b.codigo} vence ${dataBr(b.vencimento)} ${formatarMoeda(b.valor)}, linha ${b.linhaDigitavel}`).join('; ')
    partes.push(`Boleto(s) de teste gerado(s): ${lista}.`)
  }
  return partes.join(' ')
}
import { useRouterComTransicao as useRouter } from '@/components/compartilhado/provedor-transicao-telas'

type VendaPaga = {
  id: string
  numero: number
  clienteNome: string
  status: string
  formaPagamento: string | null
  separacoes: number[]
  notaFiscal?: { id: string; numero: number } | null
}

function ConteudoDaPagina() {
  const roteador = useRouter()
  const vendedores = useVendedores()
  const { perfil } = useSessaoDoUsuario()
  const podeCriar = usePermissao('vendas:create')
  const [lista, setLista] = useState<OrcamentoListaReceber[]>([])
  const [vendas, setVendas] = useState<VendaPaga[]>([])
  const [filtro, setFiltro] = useState('')
  const [selecionadoId, setSelecionadoId] = useState<string | null>(null)
  const [detalhe, setDetalhe] = useState<OrcamentoRecebimento | null>(null)
  const [forma, setForma] = useState<FormaPagamentoUi>('dinheiro')
  const [valorRecebido, setValorRecebido] = useState('')
  const [observacao, setObservacao] = useState('')
  const [alterarForma, setAlterarForma] = useState(false)
  const [erro, setErro] = useState('')
  const [erroReceber, setErroReceber] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false)
  const [gravando, setGravando] = useState(false)
  const [aviso, setAviso] = useState('')
  const [ultimaFormaPaga, setUltimaFormaPaga] = useState<string | null>(null)
  const [notaEmitida, setNotaEmitida] = useState<NotaFiscal | null>(null)
  const [turnoAberto, setTurnoAberto] = useState<TurnoCaixa | null>(null)
  const [versaoTurno, setVersaoTurno] = useState(0)
  const [cartoes, setCartoes] = useState<ConfigCartao[]>([])
  const [cartaoId, setCartaoId] = useState('')
  const [dividir, setDividir] = useState(false)
  const [partes, setPartes] = useState<ParteTela[]>([])

  useEffect(() => {
    clienteHttp
      .get<{ cartoes: ConfigCartao[] }>('/cartoes-pagamento')
      .then(({ data }) => setCartoes(data.cartoes ?? []))
      .catch(() => setCartoes([]))
  }, [])

  const empresaNome = useMemo(() => {
    const empresaId = typeof window !== 'undefined' ? localStorage.getItem('empresaAtivaId') : null
    const empresas = perfil?.empresas ?? []
    const ativa = empresas.find((e) => e.company.id === empresaId) ?? empresas[0]
    return ativa?.company.name ?? 'Empresa'
  }, [perfil])

  const carregar = useCallback(() => {
    setCarregando(true)
    setErro('')
    Promise.all([
      clienteHttp.get<{ orcamentos: OrcamentoListaReceber[] }>('/receber-pagamento/a-receber'),
      clienteHttp.get<{ vendas: VendaPaga[] }>('/receber-pagamento'),
    ])
      .then(([aReceber, pagas]) => {
        setLista(aReceber.data.orcamentos ?? [])
        setVendas(pagas.data.vendas ?? [])
      })
      .catch((falha: unknown) => {
        setErro(extrairMensagemApi(falha, 'Não foi possível carregar os orçamentos.'))
      })
      .finally(() => setCarregando(false))
  }, [])

  useEffect(() => {
    const texto = sessionStorage.getItem(CHAVE_AVISO)
    if (texto) {
      sessionStorage.removeItem(CHAVE_AVISO)
      setAviso(texto)
    }
    carregar()
  }, [carregar])

  const filtrados = useMemo(() => {
    const termo = filtro.trim().toLowerCase()
    if (!termo) return lista
    return lista.filter(
      (item) =>
        item.numero.toLowerCase().includes(termo) ||
        item.clienteNome.toLowerCase().includes(termo)
    )
  }, [filtro, lista])

  const selecionado = filtrados.find((item) => item.id === selecionadoId) ?? null

  // Crédito com condição cadastrada: parcelas de 1x ao máximo, cada uma com seu acréscimo.
  const [parcelas, setParcelas] = useState<number | null>(null)
  const totaisCredito = detalhe?.totaisPagamento?.credito ?? []
  const parcelasDoCredito = forma === 'cartao_credito' && totaisCredito.length ? parcelas ?? 1 : null
  const totalAReceber = detalhe ? totalNaForma(detalhe, forma, parcelasDoCredito) : 0
  const percentualDaForma = detalhe ? percentualNaForma(detalhe, forma, parcelasDoCredito) : 0
  const recusaForma = detalhe ? recusaFormaNaoAceita(detalhe.formasPagamento, forma) : ''

  // Cartão: qual configuração (bandeira/adquirente) e quanto fica retido.
  const tipoCartao = tipoCartaoDaForma(forma)
  const cartoesDoTipo = useMemo(() => cartoes.filter((c) => c.tipo === tipoCartao && c.ativo !== false), [cartoes, tipoCartao])
  const cartaoEscolhido = cartoesDoTipo.find((c) => c.id === cartaoId) ?? cartoesDoTipo[0] ?? null
  const previaCartao =
    tipoCartao && cartaoEscolhido && totalAReceber > 0
      ? calcularRecebiveisCartao(cartaoEscolhido, totalAReceber, parcelasDoCredito ?? 1, hojeIsoLocal())
      : null
  const recusaCartao = !tipoCartao
    ? ''
    : !cartaoEscolhido
      ? `Nenhum cartão de ${tipoCartao === 'debito' ? 'débito' : 'crédito'} ativo. Cadastre em Configurações › Financeiro › Cartões de pagamento.`
      : previaCartao && 'erro' in previaCartao
        ? previaCartao.erro
        : ''
  const recusaDinheiro = forma === 'dinheiro' && !turnoAberto ? 'Abra o turno do caixa (no alto da tela) para receber em dinheiro.' : ''

  const troco = useMemo(() => {
    if (!detalhe || forma !== 'dinheiro') return 0
    const recebido = Number(valorRecebido.replace(',', '.'))
    if (!Number.isFinite(recebido)) return 0
    return Math.max(0, recebido - totalAReceber)
  }, [detalhe, forma, valorRecebido, totalAReceber])

  // Pagamento dividido (até 3 formas) sobre o total geral do orçamento.
  const totalDividido = detalhe ? detalhe.totaisPagamento?.geral ?? detalhe.total : 0
  const creditoDisponivel = detalhe?.creditoDisponivel ?? 0
  const problemasDividido = useMemo(() => {
    if (!dividir || !detalhe) return []
    // Crédito do cliente vale em qualquer condição.
    const recusas = partes
      .map((p) => (p.forma === FORMA_CREDITO_CLIENTE ? '' : recusaFormaNaoAceita(detalhe.formasPagamento, p.forma)))
      .filter(Boolean)
    const { problemas } = conferirPartesNaTela(partes, totalDividido, cartoes, !!turnoAberto, hojeIsoLocal(), creditoDisponivel)
    return [...new Set([...recusas, ...problemas])]
  }, [dividir, detalhe, partes, totalDividido, cartoes, turnoAberto, creditoDisponivel])

  function alternarDividir(ligar: boolean) {
    setDividir(ligar)
    setErroReceber('')
    if (ligar) setPartes([{ ...parteVazia(forma), valor: '' }, parteVazia(forma === 'dinheiro' ? 'cartao_credito' : 'dinheiro')])
  }

  /** Crédito do cliente como primeira parte; o resto (se houver) na forma escolhida. */
  function usarCreditoDoCliente(orc: OrcamentoRecebimento, formaDoResto: FormaPagamentoUi, valorPedido?: number) {
    const total = orc.totaisPagamento?.geral ?? orc.total
    const disponivel = orc.creditoDisponivel ?? 0
    const valor = Math.round(Math.min(valorPedido ?? disponivel, disponivel, total) * 100) / 100
    if (!(valor > 0)) return
    const resto = Math.round((total - valor) * 100) / 100
    setDividir(true)
    setErroReceber('')
    setPartes([
      { ...parteVazia(FORMA_CREDITO_CLIENTE), valor: valor.toFixed(2).replace('.', ',') },
      ...(resto > 0 ? [{ ...parteVazia(formaDoResto), valor: resto.toFixed(2).replace('.', ',') }] : []),
    ])
  }

  const podeReceber = useMemo(() => {
    if (dividir) return !!detalhe && podeCriar && problemasDividido.length === 0
    if (!detalhe || !podeCriar || recusaForma || recusaCartao || recusaDinheiro) return false
    if (forma === 'dinheiro') {
      const recebido = Number(valorRecebido.replace(',', '.'))
      return Number.isFinite(recebido) && recebido + 0.0001 >= totalAReceber
    }
    return true
  }, [detalhe, forma, podeCriar, valorRecebido, totalAReceber, recusaForma, recusaCartao, recusaDinheiro, dividir, problemasDividido])

  async function carregarDetalhe(id: string, condicao: string) {
    setCarregandoDetalhe(true)
    setErroReceber('')
    setSelecionadoId(id)
    setUltimaFormaPaga(null)
    try {
      const { data } = await clienteHttp.get<{ orcamento: OrcamentoRecebimento }>(
        `/receber-pagamento/orcamentos/${id}`
      )
      setDetalhe(data.orcamento)
      const cond = condicao || data.orcamento.condicaoPagamento
      const formaPadrao = formaPadraoDoOrcamento(cond, data.orcamento.formasPagamento ?? [])
      setForma(formaPadrao)
      setValorRecebido(String(data.orcamento.totaisPagamento?.geral ?? data.orcamento.total))
      setParcelas(data.orcamento.parcelasEscolhidas ?? null)
      setObservacao('')
      setAlterarForma(false)
      setDividir(false)
      setPartes([])
      // O vendedor marcou "Usar crédito do cliente" no orçamento: já vem dividido com o crédito.
      if ((data.orcamento.creditoUsado ?? 0) > 0 && (data.orcamento.creditoDisponivel ?? 0) > 0) {
        usarCreditoDoCliente(data.orcamento, formaPadrao, data.orcamento.creditoUsado)
      }
    } catch (falha: unknown) {
      setDetalhe(null)
      setErroReceber(extrairMensagemApi(falha, 'Não foi possível abrir o orçamento.'))
    } finally {
      setCarregandoDetalhe(false)
    }
  }

  async function receberPagamento() {
    if (!detalhe || !podeReceber) return
    setGravando(true)
    setErroReceber('')
    try {
      const corpo: {
        formaPagamento?: FormaPagamentoUi
        origem: 'caixa'
        valorRecebido?: number
        observacao?: string
        numeroParcelas?: number
        cartaoId?: string
        pagamentos?: { forma: string; valor: number; cartaoId?: string; numeroParcelas?: number; valorRecebido?: number }[]
      } = dividir
        ? {
            origem: 'caixa',
            pagamentos: partes.map((p) => {
              const valor = lerReais(p.valor)
              const cartao = cartaoDaParte(p, cartoes)
              return {
                forma: p.forma,
                valor,
                ...(cartao ? { cartaoId: cartao.id } : {}),
                ...(p.forma === 'cartao_credito' ? { numeroParcelas: p.numeroParcelas } : {}),
                ...(p.forma === 'dinheiro' && p.valorRecebido.trim() ? { valorRecebido: lerReais(p.valorRecebido) } : {}),
              }
            }),
          }
        : {
            formaPagamento: forma,
            origem: 'caixa',
          }
      const formaPaga = dividir ? partes.map((p) => p.forma).join('+') : forma
      if (!dividir && parcelasDoCredito) corpo.numeroParcelas = parcelasDoCredito
      if (!dividir && tipoCartao && cartaoEscolhido) corpo.cartaoId = cartaoEscolhido.id
      if (!dividir && forma === 'dinheiro') {
        corpo.valorRecebido = Number(valorRecebido.replace(',', '.'))
      }
      if (observacao.trim()) corpo.observacao = observacao.trim()

      const { data } = await clienteHttp.post<{
        venda: { separacoes: number[]; numero?: number; nota?: NotaFiscal | null; avisoNota?: string | null; financeiro?: FinanceiroDaVenda }
      }>(`/receber-pagamento/orcamentos/${detalhe.id}`, corpo)
      setUltimaFormaPaga(formaPaga)
      const v = data.venda
      // Entrega no ato: a nota sai no pagamento e é impressa aqui. Senão, sai na saída do estoque.
      setAviso(
        [
          v.numero ? `Pagamento recebido. Pedido de venda nº ${v.numero} criado.` : 'Pagamento recebido.',
          v.nota ? `Nota fiscal nº ${v.nota.numero} emitida.` : v.avisoNota ?? '',
          fraseFinanceiro(v.financeiro),
          fraseSeparacoes(v.separacoes ?? []),
        ]
          .filter(Boolean)
          .join(' ')
      )
      carregar()
      if (formaPaga.split('+').includes('dinheiro')) setVersaoTurno((n) => n + 1)
      if (v.nota) {
        setNotaEmitida(v.nota)
        window.setTimeout(() => window.print(), 400)
      } else {
        window.setTimeout(() => window.print(), 300)
      }
    } catch (falha: unknown) {
      setErroReceber(extrairMensagemApi(falha, 'Não foi possível receber o pagamento.'))
    } finally {
      setGravando(false)
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina
        caminho="Vendas > Receber pagamento"
        subtitulo="Receba orçamentos enviados. Dinheiro e chamados do totem ficam aqui."
      >
        Receber pagamento
      </TituloPagina>

      {aviso ? (
        <p className="text-sm text-foreground" role="status">
          {aviso}
        </p>
      ) : null}

      <TurnoCaixaCard podeOperar={podeCriar} aoMudar={setTurnoAberto} versao={versaoTurno} />

      <div className="grid gap-6 xl:grid-cols-[1fr_1.1fr]">
        <CardPadrao
          titulo="A receber"
          acoes={
            podeCriar ? (
              <Button type="button" variant="outline" onClick={() => roteador.push('/receber-pagamento/totem')}>
                <Plus className="mr-1 size-4 inline" />
                Abrir totem
              </Button>
            ) : null
          }
        >
          <InputPadrao
            rotulo="Buscar"
            value={filtro}
            onChange={(evento) => setFiltro(evento.target.value)}
            placeholder="Número, cliente…"
            className="mb-4 print:hidden"
          />
          {erro ? (
            <div className="space-y-2">
              <p className="text-sm text-destructive" role="alert">
                {erro}
              </p>
              <Button type="button" variant="outline" onClick={carregar}>
                Tentar de novo
              </Button>
            </div>
          ) : carregando ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : filtrados.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum orçamento a receber.</p>
          ) : (
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <caption className="sr-only">Orçamentos a receber</caption>
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="px-2 py-2 font-medium">Nº</th>
                    <th className="px-2 py-2 font-medium">Data</th>
                    <th className="px-2 py-2 font-medium">Cliente</th>
                    <th className="px-2 py-2 font-medium">Total</th>
                    <th className="px-2 py-2 font-medium">Forma</th>
                  </tr>
                </thead>
                <tbody>
                  {filtrados.map((item) => (
                    <tr
                      key={item.id}
                      className={`cursor-pointer border-b border-border/70 ${selecionadoId === item.id ? 'bg-primary/10' : ''}`}
                      onClick={() => void carregarDetalhe(item.id, item.condicaoPagamento)}
                    >
                      <td className="px-2 py-3 font-medium">{item.numero}</td>
                      <td className="px-2 py-3">{item.data}</td>
                      <td className="px-2 py-3">{item.clienteNome}</td>
                      <td className="px-2 py-3">{formatarMoeda(item.total)}</td>
                      <td className="px-2 py-3">
                        {item.chamadoAtendente ? (
                          <BadgeStatus variante="pendente">Chamado</BadgeStatus>
                        ) : (
                          item.condicaoPagamentoNome || rotuloCondicaoPagamento(item.condicaoPagamento)
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardPadrao>

        <CardPadrao titulo={detalhe ? `Orçamento ${detalhe.numero}` : 'Detalhe do pagamento'}>
          {carregandoDetalhe ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : !detalhe ? (
            <p className="text-sm text-muted-foreground">Selecione um orçamento na lista.</p>
          ) : (
            <>
              <div className="print:hidden">
                <p className="font-medium">{detalhe.clienteNome}</p>
                <p className="text-sm text-muted-foreground">
                  {detalhe.data} · {nomeDoVendedor(detalhe.vendedorId, vendedores)}
                </p>
                <ul className="mt-4 space-y-2 text-sm">
                  {itensNaForma(detalhe, forma, parcelasDoCredito).map((item, i) => (
                    <li key={item.id ?? i} className="flex justify-between gap-2 border-b border-border/60 pb-1">
                      <span>
                        {item.descricao || item.codigo} · {item.quantidade} × {formatarMoeda(item.precoUnitario)}
                      </span>
                      <span>{formatarMoeda(totalLinhaOrcamento(item))}</span>
                    </li>
                  ))}
                </ul>
                {percentualDaForma ? (
                  <p role="status" className="mt-2 text-sm text-muted-foreground">
                    Preços com {percentualDaForma > 0 ? 'acréscimo' : 'desconto'} de{' '}
                    {Math.abs(percentualDaForma).toLocaleString('pt-BR')}%{' '}
                    {forma === 'cartao_credito' && parcelasDoCredito ? `do crédito em ${parcelasDoCredito}x` : 'da condição de pagamento'}.
                  </p>
                ) : null}
                <p className="mt-4 text-lg font-bold text-primary">
                  Total: {formatarMoeda(dividir ? totalDividido : totalAReceber)}
                </p>
                {detalhe.formasPagamento?.length ? (
                  <p className="text-sm text-muted-foreground">
                    Condição: {detalhe.condicaoPagamentoNome || rotuloFormas(detalhe.formasPagamento)} · Formas aceitas:{' '}
                    {rotuloFormas(detalhe.formasPagamento)}
                  </p>
                ) : null}

                {creditoDisponivel > 0 ? (
                  <div className="mt-4 flex flex-wrap items-center gap-3 rounded-md border border-emerald-600/40 bg-emerald-50 p-3 dark:bg-emerald-950/30">
                    <p className="text-sm" role="status">
                      O cliente tem <strong>{formatarMoeda(creditoDisponivel)}</strong> de crédito (devolução).
                    </p>
                    {partes.some((p) => p.forma === FORMA_CREDITO_CLIENTE) && dividir ? (
                      <span className="text-sm font-medium">Crédito na parte 1 do pagamento.</span>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        name="receber-usar-credito-cliente"
                        onClick={() => usarCreditoDoCliente(detalhe, forma)}
                      >
                        Usar crédito do cliente
                      </Button>
                    )}
                  </div>
                ) : null}

                <div className="mt-4 flex items-center gap-2">
                  <input
                    id="receber-dividir"
                    name="receber-dividir"
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={dividir}
                    onChange={(e) => alternarDividir(e.target.checked)}
                  />
                  <label htmlFor="receber-dividir" className="text-sm font-medium">
                    Dividir o pagamento em até 3 formas (ex.: dinheiro e cartão, ou dois cartões)
                  </label>
                </div>

                {dividir ? (
                  <>
                    <p className="mt-2 text-sm text-muted-foreground">
                      Pagamento dividido usa o total de {formatarMoeda(totalDividido)}, sem o acréscimo de parcelas do crédito.
                    </p>
                    <PagamentoDividido
                      partes={partes}
                      aoMudar={setPartes}
                      total={totalDividido}
                      cartoes={cartoes}
                      parcelasMaximas={totaisCredito.length}
                      hoje={hojeIsoLocal()}
                      creditoDisponivel={creditoDisponivel}
                    />
                    {partes.some((p) => p.forma === 'boleto') ? (
                      <p className="mt-2 text-sm text-muted-foreground">
                        A parte em boleto sai pelo parâmetro padrão de Configurações › Integrações › Boleto (só homologação).
                      </p>
                    ) : null}
                    {problemasDividido.length ? (
                      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-destructive" role="alert">
                        {problemasDividido.map((t) => (
                          <li key={t}>{t}</li>
                        ))}
                      </ul>
                    ) : null}
                  </>
                ) : (
                  <>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <span className="text-sm text-muted-foreground">
                    Forma: {rotuloFormaPagamento(forma)}
                  </span>
                  <Button type="button" size="sm" variant="outline" onClick={() => setAlterarForma((v) => !v)}>
                    Alterar
                  </Button>
                </div>
                {alterarForma ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {FORMAS_PAGAMENTO_UI.map((opcao) => (
                      <Button
                        key={opcao.valor}
                        type="button"
                        size="sm"
                        variant={forma === opcao.valor ? 'default' : 'outline'}
                        onClick={() => setForma(opcao.valor)}
                      >
                        {opcao.rotulo}
                      </Button>
                    ))}
                  </div>
                ) : null}

                {recusaForma ? (
                  <p className="mt-3 text-sm text-destructive" role="alert">
                    {recusaForma}
                  </p>
                ) : null}

                {forma === 'cartao_credito' && totaisCredito.length ? (
                  <div className="mt-3 max-w-xs space-y-1">
                    <label htmlFor="receber-parcelas-credito" className="text-sm font-medium">
                      Parcelas no crédito
                    </label>
                    <select
                      id="receber-parcelas-credito"
                      name="receber-parcelas-credito"
                      className={classesCampo}
                      value={String(parcelasDoCredito ?? 1)}
                      onChange={(e) => setParcelas(Number(e.target.value))}
                    >
                      {totaisCredito.map((total, i) => (
                        <option key={i + 1} value={String(i + 1)}>
                          {i + 1}x de {formatarMoeda(Math.round((total / (i + 1)) * 100) / 100)} (total {formatarMoeda(total)})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                {tipoCartao && cartoesDoTipo.length ? (
                  <div className="mt-3 max-w-md space-y-1">
                    <label htmlFor="receber-cartao" className="text-sm font-medium">
                      Cartão (bandeira e adquirente)
                    </label>
                    <select
                      id="receber-cartao"
                      name="receber-cartao"
                      className={classesCampo}
                      value={cartaoEscolhido?.id ?? ''}
                      onChange={(e) => setCartaoId(e.target.value)}
                    >
                      {cartoesDoTipo.map((c) => (
                        <option key={c.id} value={c.id}>
                          {rotuloCartao(c)}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                {previaCartao && !('erro' in previaCartao) ? (
                  <p className="mt-2 text-sm text-muted-foreground" role="status">
                    Retenção do cartão: {previaCartao.taxa.taxaPercentual.toLocaleString('pt-BR')}%
                    {previaCartao.taxa.valorFixo ? ` + ${formatarMoeda(previaCartao.taxa.valorFixo)}` : ''} ={' '}
                    {formatarMoeda(previaCartao.totalRetido)}. A adquirente paga {formatarMoeda(previaCartao.totalLiquido)}:{' '}
                    {previaCartao.parcelas.map((p) => `${dataBr(p.vencimento)} ${formatarMoeda(p.valorLiquido)}`).join('; ')}.
                  </p>
                ) : null}
                {forma === 'boleto' ? (
                  <p className="mt-2 text-sm text-muted-foreground">
                    Ao receber, o boleto sai pelo parâmetro padrão de Configurações › Integrações › Boleto (só homologação: números de
                    teste, sem registro no banco).
                  </p>
                ) : null}
                {recusaCartao || recusaDinheiro ? (
                  <p className="mt-3 text-sm text-destructive" role="alert">
                    {recusaCartao || recusaDinheiro}
                  </p>
                ) : null}

                <p className="mt-4 text-sm font-medium">Valor a receber: {formatarMoeda(totalAReceber)}</p>

                {forma === 'dinheiro' ? (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <InputPadrao
                      rotulo="Valor recebido"
                      inputMode="decimal"
                      value={valorRecebido}
                      onChange={(evento) => setValorRecebido(evento.target.value)}
                    />
                    <InputPadrao rotulo="Troco" value={formatarMoeda(troco)} readOnly className="bg-muted" />
                  </div>
                ) : null}
                  </>
                )}

                <InputPadrao
                  rotulo="Observações"
                  value={observacao}
                  onChange={(evento) => setObservacao(evento.target.value)}
                  className="mt-3"
                />

                {erroReceber ? (
                  <p className="mt-3 text-sm text-destructive" role="alert">
                    {erroReceber}
                  </p>
                ) : null}

                <div className="mt-4 flex flex-wrap gap-2">
                  <BotaoPrimario type="button" disabled={gravando || !podeReceber} onClick={() => void receberPagamento()}>
                    {gravando ? 'Recebendo…' : 'Receber pagamento'}
                  </BotaoPrimario>
                  <Button type="button" variant="outline" onClick={() => window.print()}>
                    <Printer className="mr-1 size-4" />
                    Imprimir
                  </Button>
                </div>
              </div>

              {ultimaFormaPaga ? (
                <div className="mt-6 border-t pt-4">
                  <ComprovanteRecebimento
                    empresaNome={empresaNome}
                    orcamento={detalhe}
                    formaPagamento={ultimaFormaPaga}
                    numeroParcelas={parcelasDoCredito}
                    valorRecebido={
                      ultimaFormaPaga === 'dinheiro'
                        ? Number(valorRecebido.replace(',', '.'))
                        : null
                    }
                    pago
                  />
                </div>
              ) : (
                <div className="hidden print:block">
                  <ComprovanteRecebimento
                    empresaNome={empresaNome}
                    orcamento={detalhe}
                    formaPagamento={forma}
                    numeroParcelas={parcelasDoCredito}
                    valorRecebido={
                      forma === 'dinheiro' ? Number(valorRecebido.replace(',', '.')) : null
                    }
                    pago={false}
                  />
                </div>
              )}
            </>
          )}
        </CardPadrao>
      </div>

      <CardPadrao titulo="Vendas pagas">
        {carregando ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : vendas.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma venda paga.</p>
        ) : (
          <div className="min-w-0 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">Vendas pagas</caption>
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="px-2 py-2 font-medium">Nº</th>
                  <th className="px-2 py-2 font-medium">Cliente</th>
                  <th className="px-2 py-2 font-medium">Forma</th>
                  <th className="px-2 py-2 font-medium">Nota fiscal</th>
                </tr>
              </thead>
              <tbody>
                {vendas.map((venda) => (
                  <tr key={venda.id} className="border-b border-border/70">
                    <td className="px-2 py-3 font-medium">{venda.numero}</td>
                    <td className="px-2 py-3">{venda.clienteNome}</td>
                    <td className="px-2 py-3">{rotuloFormaPagamento(venda.formaPagamento)}</td>
                    <td className="px-2 py-3">{venda.notaFiscal ? `nº ${venda.notaFiscal.numero}` : 'Sai na saída do estoque'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardPadrao>

      <Modal
        aberto={!!notaEmitida}
        aoFechar={() => setNotaEmitida(null)}
        titulo={notaEmitida ? `Nota fiscal nº ${notaEmitida.numero} emitida` : 'Nota fiscal'}
        descricao="Entrega no ato: a nota sai no pagamento. Imprima e entregue ao cliente."
        largura="5xl"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => window.print()}>
              <Printer className="size-4" />
              Imprimir nota
            </Button>
            <Button type="button" onClick={() => setNotaEmitida(null)}>
              Fechar
            </Button>
          </>
        }
      >
        {notaEmitida && <DetalheNota nota={notaEmitida} />}
      </Modal>
    </div>
  )
}

export default function PaginaReceberPagamento() {
  return (
    <ProtegerRota chaveDaPagina="receber-pagamento">
      <ConteudoDaPagina />
    </ProtegerRota>
  )
}
