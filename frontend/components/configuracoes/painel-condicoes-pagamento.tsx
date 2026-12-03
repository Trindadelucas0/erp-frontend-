'use client'

/**
 * Configurações › Financeiro › Condições de Pagamento — cadastro das condições que o orçamento
 * oferece: nome, forma (dinheiro, Pix, boleto, débito, crédito), prazos do boleto ou parcelas do
 * cartão, acréscimo/desconto em % e ativa/inativa.
 */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Modal } from '@/components/ui/modal'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, LinhaVazia, LinhasCarregando, Th, mensagemDeErroApi } from '@/components/pessoas/comum'
import { usePermissao } from '@/hooks/use-permissao'
import { clienteHttp } from '@/services/api'
import {
  FORMAS_PAGAMENTO,
  descreverCondicao,
  lerPrazos,
  limparCondicao,
  parcelasSemAcrescimo,
  rotuloFormas,
  validarCondicao,
  type CondicaoPagamento,
  type FormaPagamento,
} from '@/lib/financeiro/condicoes-pagamento'

type TipoAjuste = 'nenhum' | 'acrescimo' | 'desconto'
type Form = {
  nome: string
  formas: FormaPagamento[]
  prazos: string
  parcelasMax: string
  /** "Sem acréscimo até" (nº de parcelas). */
  semAcrescimoAte: string
  /** Acréscimo de cada parcela, em texto (posição 0 = 1x); guarda as 24 para não perder ao mudar o máximo. */
  acrescimos: string[]
  tipoAjuste: TipoAjuste
  ajuste: string
  ativa: boolean
}

const MAX_PARCELAS = 24
const FORM_VAZIO: Form = {
  nome: '',
  formas: [],
  prazos: '',
  parcelasMax: '',
  semAcrescimoAte: '',
  acrescimos: Array(MAX_PARCELAS).fill(''),
  tipoAjuste: 'nenhum',
  ajuste: '',
  ativa: true,
}

const textoPercentual = (v: number) => (v ? String(v).replace('.', ',') : '')
const lerPercentual = (t: string) => Number(t.trim().replace(',', '.')) || 0

type CartaoCredito = { id: string; nomeExibicao: string; tipo: string; ativo: boolean; taxas: Array<{ numeroParcelas: number; taxaPercentual: number }> }

function paraForm(c: CondicaoPagamento): Form {
  return {
    nome: c.nome,
    formas: [...c.formas],
    prazos: c.prazos.join('/'),
    parcelasMax: c.parcelasMax ? String(c.parcelasMax) : '',
    semAcrescimoAte: c.acrescimoParcelas.length ? String(parcelasSemAcrescimo(c.acrescimoParcelas)) : '',
    acrescimos: Array.from({ length: MAX_PARCELAS }, (_, i) => textoPercentual(c.acrescimoParcelas[i] ?? 0)),
    tipoAjuste: c.ajustePercentual > 0 ? 'acrescimo' : c.ajustePercentual < 0 ? 'desconto' : 'nenhum',
    ajuste: c.ajustePercentual ? String(Math.abs(c.ajustePercentual)).replace('.', ',') : '',
    ativa: c.ativa,
  }
}

/** Coluna "Prazos": boleto em dias e crédito em até N parcelas; sem os dois, à vista. */
function textoPrazos(c: CondicaoPagamento): string {
  const partes: string[] = []
  if (c.formas.includes('boleto') && c.prazos.length) partes.push(`Boleto ${c.prazos.join('/')} dias`)
  if (c.formas.includes('cartao_credito') && c.parcelasMax) {
    const sem = parcelasSemAcrescimo(c.acrescimoParcelas)
    partes.push(
      `Crédito até ${c.parcelasMax}x` +
        (sem >= c.acrescimoParcelas.length ? ' sem acréscimo' : sem ? ` (sem acréscimo até ${sem}x)` : ' com acréscimo')
    )
  }
  return partes.join(' · ') || 'À vista'
}

function deForm(f: Form, id: string): { condicao: CondicaoPagamento; erroPrazos: boolean } {
  const prazos = lerPrazos(f.prazos)
  const valor = Number(f.ajuste.replace(',', '.')) || 0
  const semAte = Math.floor(Number(f.semAcrescimoAte)) || 0
  const condicao = limparCondicao(
    {
      nome: f.nome,
      formas: f.formas,
      prazos: prazos ?? [],
      parcelasMax: Number(f.parcelasMax),
      acrescimoParcelas: f.acrescimos.map((t, i) => (i < semAte ? 0 : lerPercentual(t))),
      ajustePercentual: f.tipoAjuste === 'acrescimo' ? valor : f.tipoAjuste === 'desconto' ? -valor : 0,
      ativa: f.ativa,
    },
    id
  )
  return { condicao, erroPrazos: f.formas.includes('boleto') && prazos === null }
}

export function PainelCondicoesPagamento() {
  const podeEditar = usePermissao('configuracoes:edit')
  const [lista, setLista] = useState<CondicaoPagamento[] | null>(null)
  const [erroLista, setErroLista] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [aberta, setAberta] = useState<CondicaoPagamento | 'nova' | null>(null)
  const [form, setForm] = useState<Form>(FORM_VAZIO)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [confirmarExclusao, setConfirmarExclusao] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<{ condicoes: CondicaoPagamento[] }>('/condicoes-pagamento')
      setLista(data.condicoes ?? [])
      setErroLista('')
    } catch (e) {
      setErroLista(mensagemDeErroApi(e, 'Não foi possível carregar as condições de pagamento.'))
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  // Cartões de crédito ativos, para "Copiar taxas do cartão" (repassar ao cliente o que a maquininha cobra).
  const [cartoes, setCartoes] = useState<CartaoCredito[]>([])
  const [cartaoCopiar, setCartaoCopiar] = useState('')
  useEffect(() => {
    clienteHttp
      .get<{ cartoes: CartaoCredito[] }>('/cartoes-pagamento')
      .then(({ data }) => {
        const credito = (data.cartoes ?? []).filter((c) => c.tipo === 'credito' && c.ativo !== false && c.taxas?.length)
        setCartoes(credito)
        setCartaoCopiar((atual) => atual || credito[0]?.id || '')
      })
      .catch(() => setCartoes([]))
  }, [])

  function copiarTaxasDoCartao() {
    const cartao = cartoes.find((c) => c.id === cartaoCopiar)
    if (!cartao) return
    const acrescimos = form.acrescimos.map((atual, i) => {
      const taxa = cartao.taxas.find((t) => t.numeroParcelas === i + 1)
      return taxa ? textoPercentual(Math.round(taxa.taxaPercentual * 100) / 100) : atual
    })
    const max = Math.max(...cartao.taxas.map((t) => t.numeroParcelas))
    setForm({
      ...form,
      acrescimos,
      semAcrescimoAte: '',
      parcelasMax: form.parcelasMax || String(Math.min(MAX_PARCELAS, max)),
    })
  }

  function abrir(c?: CondicaoPagamento) {
    setAberta(c ?? 'nova')
    setForm(c ? paraForm(c) : FORM_VAZIO)
    setErro('')
    setConfirmarExclusao(false)
  }

  const editando = aberta && aberta !== 'nova' ? aberta : null
  const previa = deForm(form, editando?.id ?? 'nova')
  const parcelasMaxForm = Math.min(MAX_PARCELAS, Math.max(0, Math.floor(Number(form.parcelasMax)) || 0))
  const semAteForm = Math.max(0, Math.floor(Number(form.semAcrescimoAte)) || 0)
  const soCreditoForm = form.formas.length === 1 && form.formas[0] === 'cartao_credito'

  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (previa.erroPrazos) return setErro('Prazos inválidos: use números separados por barra (ex.: 30/60/90).')
    const msg = validarCondicao(previa.condicao, lista ?? [])
    if (msg) return setErro(msg)
    setSalvando(true)
    setErro('')
    try {
      if (editando) await clienteHttp.put(`/condicoes-pagamento/${editando.id}`, previa.condicao)
      else await clienteHttp.post('/condicoes-pagamento', previa.condicao)
      setAberta(null)
      setMensagem(`Condição “${previa.condicao.nome}” salva.`)
      await carregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível salvar a condição.'))
    } finally {
      setSalvando(false)
    }
  }

  async function excluir() {
    if (!editando) return
    if (!confirmarExclusao) return setConfirmarExclusao(true)
    setSalvando(true)
    setErro('')
    try {
      await clienteHttp.delete(`/condicoes-pagamento/${editando.id}`)
      setAberta(null)
      setMensagem(`Condição “${editando.nome}” excluída.`)
      await carregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível excluir a condição.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <CardPadrao
      titulo="Condições de pagamento"
      descricao="As condições que o vendedor escolhe no orçamento. Os prazos do boleto, as parcelas do cartão e o acréscimo/desconto já vêm da condição."
      acoes={
        podeEditar ? (
          <BotaoPrimario type="button" name="nova-condicao-pagamento" onClick={() => abrir()}>
            + Nova condição
          </BotaoPrimario>
        ) : undefined
      }
    >
      <div className="space-y-3">
        {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
        {erroLista && <Aviso tipo="erro">{erroLista}</Aviso>}
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[640px] text-sm">
            <caption className="sr-only">Condições de pagamento</caption>
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <Th>Condição</Th>
                <Th>Formas aceitas</Th>
                <Th>Prazos</Th>
                <Th>Acréscimo / desconto</Th>
                <Th>Situação</Th>
              </tr>
            </thead>
            <tbody>
              {lista === null && !erroLista && <LinhasCarregando colunas={5} />}
              {lista && !lista.length && <LinhaVazia colunas={5}>Nenhuma condição. Clique em “+ Nova condição”.</LinhaVazia>}
              {lista?.map((c) => (
                <LinhaTabelaClicavel key={c.id} aoClicar={() => abrir(c)} ariaLabel={`Abrir condição ${c.nome}`} desabilitada={!podeEditar}>
                  <td className="px-2 py-2 font-medium">{c.nome}</td>
                  <td className="px-2 py-2">{rotuloFormas(c.formas) || '—'}</td>
                  <td className="px-2 py-2 text-muted-foreground">{textoPrazos(c)}</td>
                  <td className="px-2 py-2 text-muted-foreground">
                    {c.ajustePercentual > 0
                      ? `Acréscimo de ${c.ajustePercentual.toLocaleString('pt-BR')}%`
                      : c.ajustePercentual < 0
                        ? `Desconto de ${Math.abs(c.ajustePercentual).toLocaleString('pt-BR')}%`
                        : '—'}
                  </td>
                  <td className="px-2 py-2">{c.ativa ? 'Ativa' : <span className="text-muted-foreground">Inativa</span>}</td>
                </LinhaTabelaClicavel>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">Condição inativa não aparece para escolher no orçamento, mas os orçamentos antigos continuam com ela.</p>
      </div>

      <Modal
        aberto={!!aberta}
        aoFechar={() => !salvando && setAberta(null)}
        titulo={editando ? `Editar condição — ${editando.nome}` : 'Nova condição de pagamento'}
        largura="lg"
        rodape={
          <>
            {editando && (
              <Button type="button" variant="outline" name="excluir-condicao-pagamento" className="mr-auto text-destructive" onClick={() => void excluir()} disabled={salvando}>
                {confirmarExclusao ? 'Confirmar exclusão' : 'Excluir condição'}
              </Button>
            )}
            <Button type="button" variant="outline" name="cancelar-condicao-pagamento" onClick={() => setAberta(null)} disabled={salvando}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" form="form-condicao-pagamento" name="salvar-condicao-pagamento" disabled={salvando}>
              {salvando ? 'Salvando...' : 'Salvar condição'}
            </BotaoPrimario>
          </>
        }
      >
        <form id="form-condicao-pagamento" onSubmit={(e) => void salvar(e)} noValidate className="space-y-4">
          {erro && <Aviso tipo="erro">{erro}</Aviso>}
          {confirmarExclusao && (
            <Aviso tipo="erro">Clique em “Confirmar exclusão” para apagar esta condição. Se algum orçamento usa ela, desmarque “Ativa” em vez de excluir.</Aviso>
          )}
          <div className="space-y-1">
            <label htmlFor="condicao-nome" className="text-sm font-medium">
              Nome<span className="text-destructive"> *</span>
            </label>
            <input
              id="condicao-nome"
              name="condicao-nome"
              className={classesCampo}
              maxLength={60}
              placeholder="Ex.: Boleto 30/60/90, Pix à vista com 5% de desconto"
              value={form.nome}
              onChange={(e) => setForm({ ...form, nome: e.target.value })}
            />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              Formas de pagamento aceitas<span className="text-destructive"> *</span>
            </legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {FORMAS_PAGAMENTO.map((f) => (
                <div key={f.valor} className="flex items-center gap-2">
                  <input
                    id={`condicao-forma-${f.valor}`}
                    name={`condicao-forma-${f.valor}`}
                    type="checkbox"
                    className="size-4"
                    checked={form.formas.includes(f.valor)}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        formas: e.target.checked ? [...form.formas, f.valor] : form.formas.filter((x) => x !== f.valor),
                      })
                    }
                  />
                  <label htmlFor={`condicao-forma-${f.valor}`} className="text-sm">
                    {f.rotulo}
                  </label>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Marque uma ou mais. No recebimento, só as formas marcadas são aceitas.</p>
          </fieldset>
          {(form.formas.includes('boleto') || form.formas.includes('cartao_credito')) && (
            <div className="grid items-start gap-3 sm:grid-cols-2">
              {form.formas.includes('boleto') && (
                <div className="space-y-1">
                  <label htmlFor="condicao-prazos" className="text-sm font-medium">
                    Prazos do boleto em dias<span className="text-destructive"> *</span>
                  </label>
                  <input id="condicao-prazos" name="condicao-prazos" className={classesCampo} placeholder="Ex.: 30/60/90" value={form.prazos} onChange={(e) => setForm({ ...form, prazos: e.target.value })} />
                </div>
              )}
              {form.formas.includes('cartao_credito') && (
                <div className="space-y-1">
                  <label htmlFor="condicao-parcelas-max" className="text-sm font-medium">
                    Prazo para Cartão de Crédito<span className="text-destructive"> *</span>
                  </label>
                  <input
                    id="condicao-parcelas-max"
                    name="condicao-parcelas-max"
                    type="number"
                    min={1}
                    max={24}
                    className={classesCampo}
                    placeholder="Ex.: 10"
                    value={form.parcelasMax}
                    onChange={(e) => setForm({ ...form, parcelasMax: e.target.value })}
                  />
                  <p className="text-xs text-muted-foreground">Número máximo de parcelas aceito (de 1 a 24).</p>
                </div>
              )}
            </div>
          )}
          {form.formas.includes('cartao_credito') && parcelasMaxForm >= 1 && (
            <fieldset className="space-y-3 rounded-md border border-border p-3">
              <legend className="px-1 text-sm font-medium">Acréscimo por parcela no crédito</legend>
              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <label htmlFor="condicao-sem-acrescimo-ate" className="text-sm font-medium">
                    Sem acréscimo até
                  </label>
                  <select
                    id="condicao-sem-acrescimo-ate"
                    name="condicao-sem-acrescimo-ate"
                    className={`${classesCampo} w-44`}
                    value={String(Math.min(semAteForm, parcelasMaxForm))}
                    onChange={(e) => setForm({ ...form, semAcrescimoAte: e.target.value })}
                  >
                    <option value="0">Todas com acréscimo</option>
                    {Array.from({ length: parcelasMaxForm }, (_, i) => (
                      <option key={i + 1} value={String(i + 1)}>
                        {i + 1}x
                      </option>
                    ))}
                  </select>
                </div>
                {cartoes.length ? (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="space-y-1">
                      <label htmlFor="condicao-cartao-copiar" className="text-sm font-medium">
                        Copiar taxas do cartão
                      </label>
                      <select
                        id="condicao-cartao-copiar"
                        name="condicao-cartao-copiar"
                        className={`${classesCampo} w-52`}
                        value={cartaoCopiar}
                        onChange={(e) => setCartaoCopiar(e.target.value)}
                      >
                        {cartoes.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.nomeExibicao}
                          </option>
                        ))}
                      </select>
                    </div>
                    <Button type="button" variant="outline" name="copiar-taxas-cartao" onClick={copiarTaxasDoCartao}>
                      Copiar taxas
                    </Button>
                  </div>
                ) : (
                  <p className="pb-2 text-xs text-muted-foreground">
                    Para copiar taxas, cadastre um cartão de crédito em Configurações › Financeiro › Cartões de Pagamento.
                  </p>
                )}
              </div>
              {semAteForm >= parcelasMaxForm ? (
                <p className="text-sm text-muted-foreground" role="status">
                  Todas as parcelas (1x a {parcelasMaxForm}x) sem acréscimo.
                </p>
              ) : (
                <>
                  {semAteForm > 0 && (
                    <p className="text-sm text-muted-foreground" role="status">
                      {semAteForm === 1 ? '1x' : `1x a ${semAteForm}x`}: sem acréscimo.
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
                    {Array.from({ length: parcelasMaxForm - semAteForm }, (_, k) => {
                      const i = semAteForm + k
                      return (
                        <div key={i} className="flex items-center gap-2">
                          <label htmlFor={`condicao-acrescimo-${i + 1}x`} className="w-10 shrink-0 text-right text-sm font-medium">
                            {i + 1}x
                          </label>
                          <input
                            id={`condicao-acrescimo-${i + 1}x`}
                            name={`condicao-acrescimo-${i + 1}x`}
                            inputMode="decimal"
                            aria-label={`Acréscimo em ${i + 1}x (%)`}
                            className={`${classesCampo} w-24`}
                            placeholder="0"
                            value={form.acrescimos[i]}
                            onChange={(e) => {
                              const acrescimos = [...form.acrescimos]
                              acrescimos[i] = e.target.value
                              setForm({ ...form, acrescimos })
                            }}
                          />
                          <span className="text-sm text-muted-foreground">%</span>
                        </div>
                      )
                    })}
                  </div>
                </>
              )}
              <p className="text-xs text-muted-foreground">
                O acréscimo é sobre o valor dos produtos e vale quando o cliente paga no crédito naquela quantidade de parcelas.
              </p>
            </fieldset>
          )}
          {!soCreditoForm && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              {form.formas.includes('cartao_credito') ? 'Acréscimo ou desconto nas outras formas' : 'Acréscimo ou desconto no total'}
            </legend>
            <div className="flex flex-wrap gap-4">
              {([
                ['nenhum', 'Nenhum'],
                ['acrescimo', 'Acréscimo'],
                ['desconto', 'Desconto'],
              ] as const).map(([valor, rotulo]) => (
                <div key={valor} className="flex items-center gap-2">
                  <input
                    id={`condicao-ajuste-${valor}`}
                    name="condicao-tipo-ajuste"
                    type="radio"
                    className="size-4"
                    checked={form.tipoAjuste === valor}
                    onChange={() => setForm({ ...form, tipoAjuste: valor, ajuste: valor === 'nenhum' ? '' : form.ajuste })}
                  />
                  <label htmlFor={`condicao-ajuste-${valor}`} className="text-sm">
                    {rotulo}
                  </label>
                </div>
              ))}
            </div>
            {form.tipoAjuste !== 'nenhum' && (
              <div className="space-y-1 sm:w-48">
                <label htmlFor="condicao-ajuste" className="text-sm font-medium">
                  {form.tipoAjuste === 'acrescimo' ? 'Acréscimo (%)' : 'Desconto (%)'}
                </label>
                <input id="condicao-ajuste" name="condicao-ajuste" inputMode="decimal" className={classesCampo} placeholder="Ex.: 5" value={form.ajuste} onChange={(e) => setForm({ ...form, ajuste: e.target.value })} />
              </div>
            )}
            <p className="text-xs text-muted-foreground">Aplicado sobre o valor dos produtos do orçamento (já com os descontos dos itens).</p>
          </fieldset>
          )}
          <div className="flex items-start gap-2">
            <input id="condicao-ativa" name="condicao-ativa" type="checkbox" className="mt-0.5 size-4" checked={form.ativa} onChange={(e) => setForm({ ...form, ativa: e.target.checked })} />
            <label htmlFor="condicao-ativa" className="text-sm">
              Ativa
              <span className="block text-xs text-muted-foreground">Desmarcada: não aparece para escolher no orçamento.</span>
            </label>
          </div>
          <p className="text-sm" role="status">
            <strong>Resumo:</strong> {descreverCondicao(previa.condicao)}
          </p>
        </form>
      </Modal>
    </CardPadrao>
  )
}
