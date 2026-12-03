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
  rotuloForma,
  validarCondicao,
  type CondicaoPagamento,
  type FormaPagamento,
} from '@/lib/financeiro/condicoes-pagamento'

type TipoAjuste = 'nenhum' | 'acrescimo' | 'desconto'
type Form = { nome: string; forma: FormaPagamento; prazos: string; parcelas: string; tipoAjuste: TipoAjuste; ajuste: string; ativa: boolean }

const FORM_VAZIO: Form = { nome: '', forma: 'pix', prazos: '', parcelas: '1', tipoAjuste: 'nenhum', ajuste: '', ativa: true }

function paraForm(c: CondicaoPagamento): Form {
  return {
    nome: c.nome,
    forma: c.forma,
    prazos: c.prazos.join('/'),
    parcelas: c.parcelas ? String(c.parcelas) : '1',
    tipoAjuste: c.ajustePercentual > 0 ? 'acrescimo' : c.ajustePercentual < 0 ? 'desconto' : 'nenhum',
    ajuste: c.ajustePercentual ? String(Math.abs(c.ajustePercentual)).replace('.', ',') : '',
    ativa: c.ativa,
  }
}

function deForm(f: Form, id: string): { condicao: CondicaoPagamento; erroPrazos: boolean } {
  const prazos = lerPrazos(f.prazos)
  const valor = Number(f.ajuste.replace(',', '.')) || 0
  const condicao = limparCondicao(
    {
      nome: f.nome,
      forma: f.forma,
      prazos: prazos ?? [],
      parcelas: Number(f.parcelas),
      ajustePercentual: f.tipoAjuste === 'acrescimo' ? valor : f.tipoAjuste === 'desconto' ? -valor : 0,
      ativa: f.ativa,
    },
    id
  )
  return { condicao, erroPrazos: f.forma === 'boleto' && prazos === null }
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

  function abrir(c?: CondicaoPagamento) {
    setAberta(c ?? 'nova')
    setForm(c ? paraForm(c) : FORM_VAZIO)
    setErro('')
    setConfirmarExclusao(false)
  }

  const editando = aberta && aberta !== 'nova' ? aberta : null
  const previa = deForm(form, editando?.id ?? 'nova')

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
                <Th>Forma</Th>
                <Th>Prazos / parcelas</Th>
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
                  <td className="px-2 py-2">{rotuloForma(c.forma)}</td>
                  <td className="px-2 py-2 text-muted-foreground">
                    {c.forma === 'boleto' ? `${c.prazos.join('/')} dias` : c.forma === 'cartao_credito' ? `${c.parcelas}x` : 'À vista'}
                  </td>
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
          <div className="grid items-end gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="condicao-forma" className="text-sm font-medium">
                Forma de pagamento
              </label>
              <select id="condicao-forma" name="condicao-forma" className={classesCampo} value={form.forma} onChange={(e) => setForm({ ...form, forma: e.target.value as FormaPagamento })}>
                {FORMAS_PAGAMENTO.map((f) => (
                  <option key={f.valor} value={f.valor}>
                    {f.rotulo}
                  </option>
                ))}
              </select>
            </div>
            {form.forma === 'boleto' && (
              <div className="space-y-1">
                <label htmlFor="condicao-prazos" className="text-sm font-medium">
                  Prazos em dias<span className="text-destructive"> *</span>
                </label>
                <input id="condicao-prazos" name="condicao-prazos" className={classesCampo} placeholder="Ex.: 30/60/90" value={form.prazos} onChange={(e) => setForm({ ...form, prazos: e.target.value })} />
              </div>
            )}
            {form.forma === 'cartao_credito' && (
              <div className="space-y-1">
                <label htmlFor="condicao-parcelas" className="text-sm font-medium">
                  Número de parcelas<span className="text-destructive"> *</span>
                </label>
                <input id="condicao-parcelas" name="condicao-parcelas" type="number" min={1} max={24} className={classesCampo} value={form.parcelas} onChange={(e) => setForm({ ...form, parcelas: e.target.value })} />
              </div>
            )}
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Acréscimo ou desconto no total</legend>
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
