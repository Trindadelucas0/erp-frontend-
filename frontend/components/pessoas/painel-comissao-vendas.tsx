'use client'

/**
 * Pessoas › Salários › aba "Comissão de vendas" — regras de comissionamento dos vendedores:
 * várias regras (para todos ou alguns vendedores; percentual ou faixas), com produtos que
 * pagam um percentual próprio, quando a venda entra na base e devoluções. Só produtos
 * marcados "Gera comissão" pagam comissão, sempre. Tem simulador.
 * O relatório Relatórios › Comissão calcula o valor de cada vendedor com esta regra.
 */
import { FormEvent, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import {
  calcularComissaoVendedor,
  descreverRegra,
  percentualEspecial,
  validarConfigComissao,
  type ConfigComissaoVendas,
  type ProdutoComissaoEspecial,
  type RegraComissaoNomeada,
  type RegraComissaoVenda,
} from '@/lib/vendas/comissao'
import { Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'

type Funcionario = { id: string; nome: string; cargo?: string; externo?: boolean; dataDesligamento?: string | null }
type Produto = { id: string; sku: string; nomeVenda: string; flagComissao?: boolean }

const numeroOuNulo = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')))
const numero = (v: string) => Number(v.replace(',', '.')) || 0

function EditorRegra({ prefixo, regra, aoMudar }: { prefixo: string; regra: RegraComissaoVenda; aoMudar: (r: RegraComissaoVenda) => void }) {
  return (
    <div className="space-y-3">
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-1 text-sm font-medium">Tipo de cálculo</legend>
        {(
          [
            ['percentual', 'Percentual fixo sobre as vendas'],
            ['faixas', 'Faixas progressivas (quanto mais vende, maior o percentual)'],
          ] as const
        ).map(([valor, rotulo]) => (
          <div key={valor} className="flex items-center gap-2">
            <input
              id={`${prefixo}-tipo-${valor}`}
              name={`${prefixo}-tipo`}
              type="radio"
              className="size-4"
              checked={regra.tipo === valor}
              onChange={() => aoMudar({ ...regra, tipo: valor, faixas: valor === 'faixas' && !regra.faixas.length ? [{ ate: 50000, percentual: 1 }, { ate: null, percentual: 2 }] : regra.faixas })}
            />
            <label htmlFor={`${prefixo}-tipo-${valor}`} className="text-sm">
              {rotulo}
            </label>
          </div>
        ))}
      </fieldset>
      {regra.tipo === 'percentual' ? (
        <div className="max-w-xs space-y-1">
          <label htmlFor={`${prefixo}-percentual`} className="text-sm font-medium">
            Percentual de comissão (%)
          </label>
          <input id={`${prefixo}-percentual`} name={`${prefixo}-percentual`} inputMode="decimal" className={classesCampo} value={String(regra.percentual)} onChange={(e) => aoMudar({ ...regra, percentual: numero(e.target.value) })} />
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Cada parte do valor vendido paga o percentual da sua faixa. A última faixa vale para tudo o que passar do limite anterior.</p>
          {regra.faixas.map((f, i) => {
            const ultima = i === regra.faixas.length - 1
            return (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <div className="space-y-1">
                  <label htmlFor={`${prefixo}-faixa-${i}-ate`} className="text-xs font-medium">
                    {ultima ? 'Acima do limite anterior' : `Faixa ${i + 1}: vendas até (R$)`}
                  </label>
                  <input
                    id={`${prefixo}-faixa-${i}-ate`}
                    name={`${prefixo}-faixa-${i}-ate`}
                    inputMode="decimal"
                    className={classesCampo}
                    disabled={ultima}
                    value={ultima ? 'sem limite' : String(f.ate ?? '')}
                    onChange={(e) => aoMudar({ ...regra, faixas: regra.faixas.map((x, j) => (j === i ? { ...x, ate: numeroOuNulo(e.target.value) } : x)) })}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor={`${prefixo}-faixa-${i}-percentual`} className="text-xs font-medium">
                    Percentual (%)
                  </label>
                  <input
                    id={`${prefixo}-faixa-${i}-percentual`}
                    name={`${prefixo}-faixa-${i}-percentual`}
                    inputMode="decimal"
                    className={classesCampo}
                    value={String(f.percentual)}
                    onChange={(e) => aoMudar({ ...regra, faixas: regra.faixas.map((x, j) => (j === i ? { ...x, percentual: numero(e.target.value) } : x)) })}
                  />
                </div>
                {regra.faixas.length > 1 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    name={`${prefixo}-remover-faixa-${i}`}
                    onClick={() => {
                      const faixas = regra.faixas.filter((_, j) => j !== i)
                      faixas[faixas.length - 1] = { ...faixas[faixas.length - 1], ate: null }
                      aoMudar({ ...regra, faixas })
                    }}
                  >
                    Remover faixa
                  </Button>
                )}
              </div>
            )
          })}
          <Button
            type="button"
            variant="outline"
            size="sm"
            name={`${prefixo}-adicionar-faixa`}
            onClick={() => {
              const faixas = [...regra.faixas]
              const anterior = faixas.length > 1 ? Number(faixas[faixas.length - 2].ate ?? 0) : 0
              faixas.splice(faixas.length - 1, 0, { ate: anterior + 50000, percentual: faixas[faixas.length - 1]?.percentual ?? 1 })
              aoMudar({ ...regra, faixas })
            }}
          >
            + Adicionar faixa
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Resumo: {descreverRegra(regra)}</p>
    </div>
  )
}

/** Escolha de vendedores da regra: todos ou alguns. */
function EscolhaVendedores({ prefixo, regra, vendedores, aoMudar }: { prefixo: string; regra: RegraComissaoNomeada; vendedores: Funcionario[]; aoMudar: (ids: string[]) => void }) {
  const todos = !regra.vendedorIds.length
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Vendedores</legend>
      <div className="flex flex-wrap gap-4">
        <div className="flex items-center gap-2">
          <input id={`${prefixo}-vendedores-todos`} name={`${prefixo}-vendedores-modo`} type="radio" className="size-4" checked={todos} onChange={() => aoMudar([])} />
          <label htmlFor={`${prefixo}-vendedores-todos`} className="text-sm">Todos os vendedores</label>
        </div>
        <div className="flex items-center gap-2">
          <input
            id={`${prefixo}-vendedores-alguns`}
            name={`${prefixo}-vendedores-modo`}
            type="radio"
            className="size-4"
            checked={!todos}
            onChange={() => !regra.vendedorIds.length && vendedores[0] && aoMudar([vendedores[0].id])}
          />
          <label htmlFor={`${prefixo}-vendedores-alguns`} className="text-sm">Só alguns vendedores</label>
        </div>
      </div>
      {!todos && (
        <div className="flex flex-wrap gap-2">
          {vendedores.map((v) => {
            const marcado = regra.vendedorIds.includes(v.id)
            return (
              <label key={v.id} htmlFor={`${prefixo}-vendedor-${v.id}`} className={cn('flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm', marcado ? 'border-primary bg-primary/5' : 'border-border')}>
                <input
                  id={`${prefixo}-vendedor-${v.id}`}
                  name={`${prefixo}-vendedores`}
                  value={v.id}
                  type="checkbox"
                  className="size-4"
                  checked={marcado}
                  onChange={() => aoMudar(marcado ? regra.vendedorIds.filter((x) => x !== v.id) : [...regra.vendedorIds, v.id])}
                />
                {v.nome}
                {v.cargo ? <span className="text-xs text-muted-foreground">({v.cargo})</span> : null}
              </label>
            )
          })}
        </div>
      )}
    </fieldset>
  )
}

/**
 * Produtos com comissão diferente da regra (maior ou menor). O resto dos produtos segue o
 * percentual/faixas da regra.
 */
function ProdutosEspeciais({
  prefixo,
  regra,
  produtos,
  aoMudar,
}: {
  prefixo: string
  regra: RegraComissaoNomeada
  produtos: Produto[]
  aoMudar: (lista: ProdutoComissaoEspecial[]) => void
}) {
  const [busca, setBusca] = useState('')
  const termo = busca.trim().toLowerCase()
  const escolhidos = new Set(regra.produtosEspeciais.map((p) => p.produtoId))
  const encontrados = termo ? produtos.filter((p) => !escolhidos.has(p.id) && `${p.sku} ${p.nomeVenda}`.toLowerCase().includes(termo)).slice(0, 8) : []
  const padrao = regra.tipo === 'percentual' ? regra.percentual : 0
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Produtos com comissão diferente (opcional)</legend>
      <p className="text-xs text-muted-foreground">
        Todos os produtos seguem o percentual da regra. Aqui você escolhe alguns para pagar um percentual próprio, maior ou menor.
      </p>
      {regra.produtosEspeciais.length > 0 && (
        <ul className="max-w-2xl divide-y divide-border rounded-md border border-border" aria-label="Produtos com comissão diferente">
          {regra.produtosEspeciais.map((esp, i) => {
            const p = produtos.find((x) => x.id === esp.produtoId)
            const idCampo = `${prefixo}-especial-${esp.produtoId}`
            return (
              <li key={esp.produtoId} className="grid grid-cols-[1fr_8rem_auto] items-center gap-2 px-3 py-2 text-sm">
                <label htmlFor={idCampo}>
                  {p ? `${p.sku} – ${p.nomeVenda}` : 'Produto removido do cadastro'}
                  {p && !p.flagComissao && <span className="block text-xs text-destructive">Sem “Gera comissão” no cadastro: não paga comissão.</span>}
                </label>
                <div className="flex items-center gap-1">
                  <input
                    id={idCampo}
                    name={idCampo}
                    inputMode="decimal"
                    aria-label={`Comissão (%) de ${p?.nomeVenda ?? 'produto'}`}
                    className={cn(classesCampo, 'text-right')}
                    value={String(esp.percentual)}
                    onChange={(e) => aoMudar(regra.produtosEspeciais.map((x, j) => (j === i ? { ...x, percentual: numero(e.target.value) } : x)))}
                  />
                  <span className="text-muted-foreground">%</span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-destructive"
                  name={`${prefixo}-remover-especial-${esp.produtoId}`}
                  aria-label={`Tirar ${p?.nomeVenda ?? 'produto'} da lista (volta para o % da regra)`}
                  title="Tirar da lista (volta para o % da regra)"
                  onClick={() => aoMudar(regra.produtosEspeciais.filter((x) => x.produtoId !== esp.produtoId))}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      <div className="max-w-md space-y-1">
        <label htmlFor={`${prefixo}-busca-produto`} className="text-sm">
          Adicionar produto com comissão diferente (código ou nome)
        </label>
        <input id={`${prefixo}-busca-produto`} name={`${prefixo}-busca-produto`} className={classesCampo} value={busca} placeholder="Ex.: furadeira" onChange={(e) => setBusca(e.target.value)} />
      </div>
      {encontrados.length > 0 && (
        <ul className="max-w-md divide-y divide-border rounded-md border border-border">
          {encontrados.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                name={`${prefixo}-adicionar-produto-${p.id}`}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
                onClick={() => {
                  aoMudar([...regra.produtosEspeciais, { produtoId: p.id, percentual: padrao }])
                  setBusca('')
                }}
              >
                <span>
                  {p.sku} – {p.nomeVenda}
                </span>
                {!p.flagComissao && <span className="text-xs text-destructive">sem “Gera comissão”</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {termo && !encontrados.length && <p className="text-xs text-muted-foreground">Nenhum produto encontrado.</p>}
    </fieldset>
  )
}

const DESCRICAO_PAINEL = 'Como a comissão dos vendedores é calculada. O valor de cada um sai em Relatórios › Comissão e no contracheque.'

/** Com `embutido`, o painel aparece dentro de outra caixa (aba de Pessoas › Salários), sem cartão próprio. */
function Moldura({ embutido, children }: { embutido?: boolean; children: ReactNode }) {
  if (!embutido) return <CardPadrao titulo="Comissão de vendas" descricao={DESCRICAO_PAINEL}>{children}</CardPadrao>
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{DESCRICAO_PAINEL}</p>
      {children}
    </div>
  )
}

export function PainelComissaoVendas({ aoSalvar, embutido }: { aoSalvar?: () => void; embutido?: boolean } = {}) {
  const [config, setConfig] = useState<ConfigComissaoVendas | null>(null)
  const [vendedores, setVendedores] = useState<Funcionario[]>([])
  const [produtos, setProdutos] = useState<Produto[]>([])
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [simVendedor, setSimVendedor] = useState('')
  const [simProduto, setSimProduto] = useState('')
  const [simValor, setSimValor] = useState('80000')

  useEffect(() => {
    Promise.all([
      clienteHttp.get<{ config: ConfigComissaoVendas }>('/comissao-vendas'),
      clienteHttp.get<{ funcionarios: Funcionario[] }>('/funcionarios'),
      clienteHttp.get<{ produtos: Produto[] }>('/produtos'),
    ])
      .then(([c, f, p]) => {
        setConfig(c.data.config)
        setVendedores(f.data.funcionarios.filter((x) => !x.externo && !x.dataDesligamento).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')))
        setProdutos((p.data.produtos ?? []).sort((a, b) => String(a.nomeVenda).localeCompare(String(b.nomeVenda), 'pt-BR')))
      })
      .catch((e) => setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível carregar a regra de comissão.') }))
  }, [])

  const erroValidacao = useMemo(() => (config ? validarConfigComissao(config) : ''), [config])
  const simulacao = useMemo(() => {
    if (!config || erroValidacao) return null
    const valor = numero(simValor)
    const produto = produtos.find((p) => p.id === simProduto)
    const r = calcularComissaoVendedor(config, simVendedor, [{ valor, geraComissao: produto ? !!produto.flagComissao : true, produtoId: simProduto || null }], 0)
    const proprio = r.regra ? percentualEspecial(r.regra, simProduto || null) : null
    return { ...r, proprio, semFlag: !!produto && !produto.flagComissao }
  }, [config, erroValidacao, simValor, simVendedor, simProduto, produtos])

  if (!config) {
    return <Moldura embutido={embutido}>{mensagem ? <Aviso tipo="erro">{mensagem.texto}</Aviso> : <p className="text-sm text-muted-foreground">Carregando...</p>}</Moldura>
  }

  function alterar<K extends keyof ConfigComissaoVendas>(chave: K, valor: ConfigComissaoVendas[K]) {
    setConfig((c) => (c ? { ...c, [chave]: valor } : c))
  }

  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (erroValidacao) return setMensagem({ tipo: 'erro', texto: erroValidacao })
    setSalvando(true)
    setMensagem(null)
    try {
      const { data } = await clienteHttp.put<{ config: ConfigComissaoVendas }>('/comissao-vendas', config)
      setConfig(data.config)
      setMensagem({ tipo: 'sucesso', texto: 'Regras de comissão salvas. O relatório de comissão e os contracheques já usam as regras novas.' })
      aoSalvar?.()
    } catch (err) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(err, 'Não foi possível salvar.') })
    } finally {
      setSalvando(false)
    }
  }

  function mudarRegra(i: number, nova: RegraComissaoNomeada) {
    alterar('regras', config!.regras.map((x, j) => (j === i ? nova : x)))
  }

  return (
    <Moldura embutido={embutido}>
      <form className="space-y-6" onSubmit={(e) => void salvar(e)} noValidate>
        {mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}

        <div className="flex items-start gap-2">
          <input id="comissao-ativa" name="comissao-ativa" type="checkbox" className="mt-1 size-4" checked={config.ativo} onChange={(e) => alterar('ativo', e.target.checked)} />
          <label htmlFor="comissao-ativa" className="text-sm">
            Pagar comissão de vendas
            <span className="block text-xs text-muted-foreground">Desmarcado: o relatório mostra as vendas, mas com comissão zero.</span>
          </label>
        </div>

        <section aria-labelledby="titulo-regras" className="space-y-3">
          <div>
            <h3 id="titulo-regras" className="text-sm font-semibold">
              Regras de comissão ({config.regras.length})
            </h3>
            <p className="text-xs text-muted-foreground">
              Quem manda é a regra de salário do cargo (aba “Regras de salário”, campo “Comissão de vendas”): o vendedor usa a regra escolhida lá, ou nenhuma se
              lá estiver “Sem comissão”. Só se o cargo não tiver regra de salário vale a escolha de vendedores abaixo (a regra dele, ou a de todos). Na regra,
              todos os produtos seguem o percentual dela, menos os da lista “comissão diferente”. Produto sem “Gera comissão” no cadastro nunca paga comissão.
            </p>
          </div>
          {config.regras.map((r, i) => (
            <section key={r.id} aria-labelledby={`regra-${i}-titulo`} className="space-y-4 rounded-md border border-border p-4">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div className="min-w-64 flex-1 space-y-1">
                  <label id={`regra-${i}-titulo`} htmlFor={`regra-${i}-nome`} className="text-sm font-medium">
                    Nome da regra {i + 1}
                  </label>
                  <input id={`regra-${i}-nome`} name={`regra-${i}-nome`} className={classesCampo} value={r.nome} placeholder="Ex.: Ferramentas elétricas" onChange={(e) => mudarRegra(i, { ...r, nome: e.target.value })} />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  name={`remover-regra-${i}`}
                  aria-label={`Remover a regra ${r.nome || i + 1}`}
                  title={`Remover a regra ${r.nome || i + 1}`}
                  className="text-muted-foreground hover:text-destructive"
                  disabled={config.regras.length === 1}
                  onClick={() => alterar('regras', config.regras.filter((_, j) => j !== i))}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              </div>
              <EscolhaVendedores prefixo={`regra-${i}`} regra={r} vendedores={vendedores} aoMudar={(ids) => mudarRegra(i, { ...r, vendedorIds: ids })} />
              <EditorRegra prefixo={`regra-${i}`} regra={r} aoMudar={(nova) => mudarRegra(i, { ...r, ...nova })} />
              <ProdutosEspeciais prefixo={`regra-${i}`} regra={r} produtos={produtos} aoMudar={(lista) => mudarRegra(i, { ...r, produtosEspeciais: lista })} />
            </section>
          ))}
          <Button
            type="button"
            variant="outline"
            name="adicionar-regra"
            onClick={() =>
              alterar('regras', [
                ...config.regras,
                { id: `regra-${Date.now()}`, nome: '', vendedorIds: [], produtosEspeciais: [], tipo: 'percentual', percentual: 0, faixas: [] },
              ])
            }
          >
            + Nova regra de comissão
          </Button>
        </section>

        <section aria-labelledby="titulo-base" className="space-y-3 rounded-md border border-border p-4">
          <h3 id="titulo-base" className="text-sm font-semibold">
            O que entra na base
          </h3>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">A venda conta para a comissão quando</legend>
            {(
              [
                ['pago', 'O cliente paga o pedido (recomendado: não paga comissão de venda não recebida)'],
                ['fechado', 'O pedido é fechado (mesmo antes de o cliente pagar)'],
              ] as const
            ).map(([valor, rotulo]) => (
              <div key={valor} className="flex items-center gap-2">
                <input id={`momento-${valor}`} name="momento" type="radio" className="size-4" checked={config.momento === valor} onChange={() => alterar('momento', valor)} />
                <label htmlFor={`momento-${valor}`} className="text-sm">
                  {rotulo}
                </label>
              </div>
            ))}
          </fieldset>
          <p className="text-sm">
            Só entram os produtos marcados <strong>“Gera comissão”</strong> no cadastro de produtos (sempre). Vendas para cliente marcado{' '}
            <strong>“Calcula comissão sobre este cliente?”: não</strong> (aprovação de clientes) também ficam de fora, com as devoluções dele.
          </p>
          <div className="flex items-start gap-2">
            <input id="descontar-devolucoes" name="descontar-devolucoes" type="checkbox" className="mt-1 size-4" checked={config.descontarDevolucoes} onChange={(e) => alterar('descontarDevolucoes', e.target.checked)} />
            <label htmlFor="descontar-devolucoes" className="text-sm">
              Descontar as devoluções do período
            </label>
          </div>
          <p className="text-xs text-muted-foreground">O frete não entra na base: só o valor dos produtos, já com desconto.</p>
        </section>

        <div className="space-y-1">
          <label htmlFor="comissao-observacoes" className="text-sm font-medium">
            Observações (aparece para quem confere a comissão)
          </label>
          <textarea id="comissao-observacoes" name="comissao-observacoes" rows={2} className={classesCampo + ' h-auto'} value={config.observacoes} onChange={(e) => alterar('observacoes', e.target.value)} />
        </div>

        <section aria-labelledby="titulo-simulador" className="space-y-3 rounded-md border border-dashed border-border p-4">
          <h3 id="titulo-simulador" className="text-sm font-semibold">
            Simular
          </h3>
          <div className="flex flex-wrap gap-3">
            <div className="space-y-1">
              <label htmlFor="simular-vendedor" className="text-sm font-medium">
                Vendedor
              </label>
              <select id="simular-vendedor" name="simular-vendedor" className={classesCampo} value={simVendedor} onChange={(e) => setSimVendedor(e.target.value)}>
                <option value="">Qualquer vendedor</option>
                {vendedores.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.nome}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="simular-produto" className="text-sm font-medium">
                Produto
              </label>
              <select id="simular-produto" name="simular-produto" className={classesCampo} value={simProduto} onChange={(e) => setSimProduto(e.target.value)}>
                <option value="">Qualquer produto</option>
                {produtos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} – {p.nomeVenda}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="simular-valor" className="text-sm font-medium">
                Vendas no mês (R$)
              </label>
              <input id="simular-valor" name="simular-valor" inputMode="decimal" className={classesCampo} value={simValor} onChange={(e) => setSimValor(e.target.value)} />
            </div>
          </div>
          <p className="text-sm" role="status">
            {erroValidacao
              ? `Corrija a regra para simular: ${erroValidacao}`
              : simulacao?.semFlag
                ? 'Comissão: R$ 0,00 — este produto não está marcado “Gera comissão” no cadastro.'
                : `Comissão: R$ ${(simulacao?.comissao ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}${
                    simulacao?.regra
                      ? ` (regra “${simulacao.regra.nome}”${simulacao.proprio != null ? `, produto com ${simulacao.proprio}% próprio` : ''})`
                      : ' (nenhuma regra para este vendedor)'
                  }`}
          </p>
        </section>

        {erroValidacao && <Aviso tipo="alerta">{erroValidacao}</Aviso>}
        <div className="flex items-center gap-3">
          <BotaoPrimario type="submit" name="salvar-comissao" disabled={salvando}>
            {salvando ? 'Salvando...' : 'Salvar regra de comissão'}
          </BotaoPrimario>
          {config.atualizadoEm && (
            <span className="text-xs text-muted-foreground">
              Última alteração: {new Date(config.atualizadoEm).toLocaleString('pt-BR')} por {config.atualizadoPor}
            </span>
          )}
        </div>
      </form>
    </Moldura>
  )
}
