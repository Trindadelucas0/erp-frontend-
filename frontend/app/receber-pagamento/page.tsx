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

  const troco = useMemo(() => {
    if (!detalhe || forma !== 'dinheiro') return 0
    const recebido = Number(valorRecebido.replace(',', '.'))
    if (!Number.isFinite(recebido)) return 0
    return Math.max(0, recebido - totalAReceber)
  }, [detalhe, forma, valorRecebido, totalAReceber])

  const podeReceber = useMemo(() => {
    if (!detalhe || !podeCriar || recusaForma) return false
    if (forma === 'dinheiro') {
      const recebido = Number(valorRecebido.replace(',', '.'))
      return Number.isFinite(recebido) && recebido + 0.0001 >= totalAReceber
    }
    return true
  }, [detalhe, forma, podeCriar, valorRecebido, totalAReceber, recusaForma])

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
      setForma(
        cond === 'dinheiro' || cond === 'a_vista'
          ? 'dinheiro'
          : formaPadraoDoOrcamento(cond)
      )
      setValorRecebido(String(data.orcamento.totaisPagamento?.geral ?? data.orcamento.total))
      setParcelas(data.orcamento.parcelasEscolhidas ?? null)
      setObservacao('')
      setAlterarForma(false)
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
        formaPagamento: FormaPagamentoUi
        origem: 'caixa'
        valorRecebido?: number
        observacao?: string
        numeroParcelas?: number
      } = {
        formaPagamento: forma,
        origem: 'caixa',
      }
      if (parcelasDoCredito) corpo.numeroParcelas = parcelasDoCredito
      if (forma === 'dinheiro') {
        corpo.valorRecebido = Number(valorRecebido.replace(',', '.'))
      }
      if (observacao.trim()) corpo.observacao = observacao.trim()

      const { data } = await clienteHttp.post<{
        venda: { separacoes: number[]; numero?: number; nota?: NotaFiscal | null; avisoNota?: string | null }
      }>(`/receber-pagamento/orcamentos/${detalhe.id}`, corpo)
      setUltimaFormaPaga(forma)
      const v = data.venda
      // Entrega no ato: a nota sai no pagamento e é impressa aqui. Senão, sai na saída do estoque.
      setAviso(
        [
          v.numero ? `Pagamento recebido. Pedido de venda nº ${v.numero} criado.` : 'Pagamento recebido.',
          v.nota ? `Nota fiscal nº ${v.nota.numero} emitida.` : v.avisoNota ?? '',
          fraseSeparacoes(v.separacoes ?? []),
        ]
          .filter(Boolean)
          .join(' ')
      )
      carregar()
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
                  Total: {formatarMoeda(totalAReceber)}
                </p>
                {detalhe.formasPagamento?.length ? (
                  <p className="text-sm text-muted-foreground">
                    Condição: {detalhe.condicaoPagamentoNome || rotuloFormas(detalhe.formasPagamento)} · Formas aceitas:{' '}
                    {rotuloFormas(detalhe.formasPagamento)}
                  </p>
                ) : null}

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
