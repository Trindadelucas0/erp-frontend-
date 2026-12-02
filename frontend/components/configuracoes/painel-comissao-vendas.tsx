'use client'

/**
 * Configurações › Vendas › Comissão de Vendas — regra de comissionamento dos vendedores:
 * regra geral (percentual ou faixas), exceções por vendedor, quando a venda entra na base,
 * produtos que geram comissão, devoluções e redução por desconto alto. Tem simulador.
 * O relatório Relatórios › Comissão calcula o valor de cada vendedor com esta regra.
 */
import { FormEvent, useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import {
  calcularComissaoVendedor,
  descreverRegra,
  validarConfigComissao,
  type ConfigComissaoVendas,
  type RegraComissaoVenda,
} from '@/lib/vendas/comissao'

type Funcionario = { id: string; nome: string; cargo?: string; externo?: boolean; dataDesligamento?: string | null }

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

export function PainelComissaoVendas() {
  const [config, setConfig] = useState<ConfigComissaoVendas | null>(null)
  const [vendedores, setVendedores] = useState<Funcionario[]>([])
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [simVendedor, setSimVendedor] = useState('')
  const [simValor, setSimValor] = useState('80000')

  useEffect(() => {
    Promise.all([
      clienteHttp.get<{ config: ConfigComissaoVendas }>('/configuracoes/comissao-vendas'),
      clienteHttp.get<{ funcionarios: Funcionario[] }>('/funcionarios'),
    ])
      .then(([c, f]) => {
        setConfig(c.data.config)
        setVendedores(f.data.funcionarios.filter((x) => !x.externo && !x.dataDesligamento).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')))
      })
      .catch((e) => setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível carregar a regra de comissão.') }))
  }, [])

  const erroValidacao = useMemo(() => (config ? validarConfigComissao(config) : ''), [config])
  const simulacao = useMemo(() => {
    if (!config || erroValidacao) return null
    const valor = numero(simValor)
    return calcularComissaoVendedor(config, simVendedor, [{ valor, percentualDesconto: 0, geraComissao: true }], 0)
  }, [config, erroValidacao, simValor, simVendedor])

  if (!config) {
    return <CardPadrao titulo="Comissão de Vendas">{mensagem ? <Aviso tipo="erro">{mensagem.texto}</Aviso> : <p className="text-sm text-muted-foreground">Carregando...</p>}</CardPadrao>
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
      const { data } = await clienteHttp.put<{ config: ConfigComissaoVendas }>('/configuracoes/comissao-vendas', config)
      setConfig(data.config)
      setMensagem({ tipo: 'sucesso', texto: 'Regra de comissão salva. O relatório Relatórios › Comissão já usa a regra nova.' })
    } catch (err) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(err, 'Não foi possível salvar.') })
    } finally {
      setSalvando(false)
    }
  }

  const nomeVendedor = (id: string) => vendedores.find((v) => v.id === id)?.nome ?? 'Vendedor'
  const semExcecao = vendedores.filter((v) => !config.excecoes.some((e) => e.vendedorId === v.id))

  return (
    <CardPadrao titulo="Comissão de Vendas" descricao="Como a comissão dos vendedores é calculada. O valor de cada um sai em Relatórios › Comissão.">
      <form className="space-y-6" onSubmit={(e) => void salvar(e)} noValidate>
        {mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}

        <div className="flex items-start gap-2">
          <input id="comissao-ativa" name="comissao-ativa" type="checkbox" className="mt-1 size-4" checked={config.ativo} onChange={(e) => alterar('ativo', e.target.checked)} />
          <label htmlFor="comissao-ativa" className="text-sm">
            Pagar comissão de vendas
            <span className="block text-xs text-muted-foreground">Desmarcado: o relatório mostra as vendas, mas com comissão zero.</span>
          </label>
        </div>

        <section aria-labelledby="titulo-regra-geral" className="space-y-3 rounded-md border border-border p-4">
          <h3 id="titulo-regra-geral" className="text-sm font-semibold">
            Regra geral (vale para todos os vendedores)
          </h3>
          <EditorRegra prefixo="regra-geral" regra={config.regraGeral} aoMudar={(r) => alterar('regraGeral', r)} />
        </section>

        <section aria-labelledby="titulo-excecoes" className="space-y-3 rounded-md border border-border p-4">
          <h3 id="titulo-excecoes" className="text-sm font-semibold">
            Exceções por vendedor
          </h3>
          <p className="text-xs text-muted-foreground">Use quando um vendedor tem regra própria (ex.: gerente de loja ou vendedor externo).</p>
          {config.excecoes.map((ex, i) => (
            <div key={ex.vendedorId || i} className="space-y-3 rounded-md border border-border p-3">
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-56 space-y-1">
                  <label htmlFor={`excecao-${i}-vendedor`} className="text-sm font-medium">
                    Vendedor
                  </label>
                  <select
                    id={`excecao-${i}-vendedor`}
                    name={`excecao-${i}-vendedor`}
                    className={classesCampo}
                    value={ex.vendedorId}
                    onChange={(e) => alterar('excecoes', config.excecoes.map((x, j) => (j === i ? { ...x, vendedorId: e.target.value } : x)))}
                  >
                    <option value="">Escolha o vendedor</option>
                    {vendedores.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.nome}
                        {v.cargo ? ` (${v.cargo})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <Button type="button" variant="outline" size="sm" name={`remover-excecao-${i}`} onClick={() => alterar('excecoes', config.excecoes.filter((_, j) => j !== i))}>
                  Remover exceção
                </Button>
              </div>
              <EditorRegra prefixo={`excecao-${i}`} regra={ex} aoMudar={(r) => alterar('excecoes', config.excecoes.map((x, j) => (j === i ? { ...r, vendedorId: x.vendedorId } : x)))} />
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            name="adicionar-excecao"
            disabled={!semExcecao.length}
            onClick={() => alterar('excecoes', [...config.excecoes, { vendedorId: semExcecao[0]?.id ?? '', tipo: 'percentual', percentual: config.regraGeral.percentual, faixas: [] }])}
          >
            + Adicionar exceção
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
          <div className="flex items-start gap-2">
            <input id="somente-flag" name="somente-flag" type="checkbox" className="mt-1 size-4" checked={config.somenteProdutosComFlag} onChange={(e) => alterar('somenteProdutosComFlag', e.target.checked)} />
            <label htmlFor="somente-flag" className="text-sm">
              Só produtos marcados “Gera comissão” no cadastro de produtos
            </label>
          </div>
          <div className="flex items-start gap-2">
            <input id="descontar-devolucoes" name="descontar-devolucoes" type="checkbox" className="mt-1 size-4" checked={config.descontarDevolucoes} onChange={(e) => alterar('descontarDevolucoes', e.target.checked)} />
            <label htmlFor="descontar-devolucoes" className="text-sm">
              Descontar as devoluções do período
            </label>
          </div>
          <p className="text-xs text-muted-foreground">O frete não entra na base: só o valor dos produtos, já com desconto.</p>
        </section>

        <section aria-labelledby="titulo-desconto-alto" className="space-y-3 rounded-md border border-border p-4">
          <h3 id="titulo-desconto-alto" className="text-sm font-semibold">
            Desconto alto reduz a comissão (opcional)
          </h3>
          <div className="flex flex-wrap gap-3">
            <div className="space-y-1">
              <label htmlFor="desconto-limite" className="text-sm font-medium">
                Item com desconto acima de (%)
              </label>
              <input id="desconto-limite" name="desconto-limite" inputMode="decimal" className={classesCampo} value={config.descontoLimite == null ? '' : String(config.descontoLimite)} onChange={(e) => alterar('descontoLimite', numeroOuNulo(e.target.value))} placeholder="Ex.: 10" />
            </div>
            <div className="space-y-1">
              <label htmlFor="comissao-reduzida" className="text-sm font-medium">
                paga comissão de (%)
              </label>
              <input id="comissao-reduzida" name="comissao-reduzida" inputMode="decimal" className={classesCampo} value={config.percentualComDescontoAlto == null ? '' : String(config.percentualComDescontoAlto)} onChange={(e) => alterar('percentualComDescontoAlto', numeroOuNulo(e.target.value))} placeholder="Ex.: 0,5" />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Deixe os dois em branco para não reduzir.</p>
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
                <option value="">Regra geral</option>
                {config.excecoes.filter((x) => x.vendedorId).map((x) => (
                  <option key={x.vendedorId} value={x.vendedorId}>
                    {nomeVendedor(x.vendedorId)} (exceção)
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
            {erroValidacao ? `Corrija a regra para simular: ${erroValidacao}` : `Comissão: R$ ${(simulacao?.comissao ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`}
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
    </CardPadrao>
  )
}
