'use client'

/**
 * Configurações › Logística › Frete: custos usados para calcular o frete do cliente
 * pela distância e pelo tempo da viagem, com um simulador para conferir a fórmula.
 */
import { FormEvent, useEffect, useMemo, useState } from 'react'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { formatarMoeda, formatarValor, interpretarValor } from '@/lib/rh/folha'
import {
  CONFIG_FRETE_PADRAO,
  calcularFrete,
  custoHora,
  formatarHoras,
  validarConfigFrete,
  type ConfigFrete,
} from '@/lib/frete'

type CampoMoeda = 'precoDieselLitro' | 'custoMotoristaMensal' | 'custoAjudanteMensal' | 'desgastePorKm' | 'freteMinimo'
type CampoNumero = 'consumoKmPorLitro' | 'horasTrabalhoMes' | 'velocidadeMediaKmH' | 'tempoCargaDescargaMin' | 'margemPercentual'
type Form = Record<CampoMoeda | CampoNumero, string> & { idaEVolta: boolean }

const MOEDA: CampoMoeda[] = ['precoDieselLitro', 'custoMotoristaMensal', 'custoAjudanteMensal', 'desgastePorKm', 'freteMinimo']

function paraForm(c: ConfigFrete): Form {
  const num = (v: number) => (v ? String(v).replace('.', ',') : '')
  return {
    precoDieselLitro: c.precoDieselLitro ? formatarValor(c.precoDieselLitro) : '',
    custoMotoristaMensal: c.custoMotoristaMensal ? formatarValor(c.custoMotoristaMensal) : '',
    custoAjudanteMensal: c.custoAjudanteMensal ? formatarValor(c.custoAjudanteMensal) : '',
    desgastePorKm: c.desgastePorKm ? formatarValor(c.desgastePorKm) : '',
    freteMinimo: c.freteMinimo ? formatarValor(c.freteMinimo) : '',
    consumoKmPorLitro: num(c.consumoKmPorLitro),
    horasTrabalhoMes: num(c.horasTrabalhoMes),
    velocidadeMediaKmH: num(c.velocidadeMediaKmH),
    tempoCargaDescargaMin: num(c.tempoCargaDescargaMin),
    margemPercentual: num(c.margemPercentual),
    idaEVolta: c.idaEVolta,
  }
}

/** "5,5" / "5.5" / "220" → número; vazio → 0; inválido → NaN (a validação aponta). */
function numero(t: string): number {
  if (!t.trim()) return 0
  return interpretarValor(t) ?? NaN
}

function paraConfig(f: Form): ConfigFrete {
  const c = { ...CONFIG_FRETE_PADRAO, idaEVolta: f.idaEVolta } as ConfigFrete
  for (const k of MOEDA) c[k] = f[k].trim() ? interpretarValor(f[k]) ?? NaN : 0
  c.consumoKmPorLitro = numero(f.consumoKmPorLitro)
  c.horasTrabalhoMes = numero(f.horasTrabalhoMes)
  c.velocidadeMediaKmH = numero(f.velocidadeMediaKmH)
  c.tempoCargaDescargaMin = numero(f.tempoCargaDescargaMin)
  c.margemPercentual = numero(f.margemPercentual)
  return c
}

export function PainelFrete({ podeAlterar }: { podeAlterar: boolean }) {
  const [form, setForm] = useState<Form>(paraForm(CONFIG_FRETE_PADRAO))
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [tentou, setTentou] = useState(false)
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const [sim, setSim] = useState({ distancia: '25', tempo: '', ajudantes: '1', pedagio: '' })

  useEffect(() => {
    clienteHttp
      .get<{ config: ConfigFrete }>('/configuracoes/frete')
      .then(({ data }) => setForm(paraForm(data.config)))
      .catch((e) => setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível carregar a configuração do frete.') }))
      .finally(() => setCarregando(false))
  }, [])

  const config = useMemo(() => paraConfig(form), [form])
  const erros = useMemo(() => validarConfigFrete(config), [config])
  const configValida = Object.keys(erros).length === 0
  const resultado = useMemo(
    () =>
      configValida
        ? calcularFrete(config, {
            distanciaKm: numero(sim.distancia),
            tempoViagemMin: sim.tempo.trim() ? numero(sim.tempo) : null,
            ajudantes: numero(sim.ajudantes),
            pedagio: sim.pedagio.trim() ? interpretarValor(sim.pedagio) ?? 0 : 0,
          })
        : null,
    [config, configValida, sim]
  )

  function set<K extends keyof Form>(k: K, v: Form[K]) {
    setForm((f) => ({ ...f, [k]: v }))
    setMensagem(null)
  }

  async function salvar(e: FormEvent) {
    e.preventDefault()
    setTentou(true)
    if (!configValida) return setMensagem({ tipo: 'erro', texto: 'Corrija os campos destacados antes de salvar.' })
    setSalvando(true)
    try {
      const { data } = await clienteHttp.put<{ config: ConfigFrete }>('/configuracoes/frete', config)
      setForm(paraForm(data.config))
      setMensagem({ tipo: 'sucesso', texto: 'Configuração de frete salva.' })
    } catch (err) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(err, 'Não foi possível salvar.') })
    } finally {
      setSalvando(false)
    }
  }

  const erro = (k: keyof ConfigFrete) => (tentou ? erros[k] : undefined)
  const horaMot = custoHora(config.custoMotoristaMensal, config.horasTrabalhoMes)
  const horaAj = custoHora(config.custoAjudanteMensal, config.horasTrabalhoMes)

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_24rem]">
      <CardPadrao titulo="Custos do frete" descricao="Valores usados para calcular o frete pela distância e pelo tempo da entrega.">
        <form onSubmit={salvar} noValidate className="space-y-5">
          {mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}
          <fieldset disabled={!podeAlterar || carregando || salvando} className="space-y-5">
            <div className="space-y-3">
              <p className="text-sm font-semibold">Veículo</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <InputPadrao rotulo="Valor do diesel (R$/litro)" name="precoDieselLitro" obrigatorio inputMode="decimal" placeholder="Ex.: 6,29" value={form.precoDieselLitro} onChange={(e) => set('precoDieselLitro', e.target.value)} mensagemDeErro={erro('precoDieselLitro')} />
                <InputPadrao rotulo="Consumo do veículo (km/litro)" name="consumoKmPorLitro" obrigatorio inputMode="decimal" placeholder="Ex.: 5,5" value={form.consumoKmPorLitro} onChange={(e) => set('consumoKmPorLitro', e.target.value)} mensagemDeErro={erro('consumoKmPorLitro')} />
                <InputPadrao rotulo="Desgaste por km rodado (R$)" name="desgastePorKm" inputMode="decimal" placeholder="Ex.: 0,85" value={form.desgastePorKm} onChange={(e) => set('desgastePorKm', e.target.value)} mensagemDeErro={erro('desgastePorKm')} />
              </div>
              <p className="text-xs text-muted-foreground">
                Desgaste por km = (pneus + manutenção + depreciação do veículo no mês) ÷ km rodados no mês.
                {config.consumoKmPorLitro > 0 && config.precoDieselLitro > 0 && (
                  <> Combustível hoje: <strong>{formatarMoeda(config.precoDieselLitro / config.consumoKmPorLitro)}/km</strong>.</>
                )}
              </p>
            </div>

            <div className="space-y-3">
              <p className="text-sm font-semibold">Equipe</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <InputPadrao rotulo="Custo do motorista (R$/mês)" name="custoMotoristaMensal" inputMode="decimal" placeholder="Salário + encargos + benefícios" value={form.custoMotoristaMensal} onChange={(e) => set('custoMotoristaMensal', e.target.value)} mensagemDeErro={erro('custoMotoristaMensal')} />
                <InputPadrao rotulo="Custo do ajudante (R$/mês)" name="custoAjudanteMensal" inputMode="decimal" placeholder="Salário + encargos + benefícios" value={form.custoAjudanteMensal} onChange={(e) => set('custoAjudanteMensal', e.target.value)} mensagemDeErro={erro('custoAjudanteMensal')} />
                <InputPadrao rotulo="Horas de trabalho no mês" name="horasTrabalhoMes" inputMode="numeric" value={form.horasTrabalhoMes} onChange={(e) => set('horasTrabalhoMes', e.target.value)} mensagemDeErro={erro('horasTrabalhoMes')} />
              </div>
              <p className="text-xs text-muted-foreground">
                Por hora: motorista {formatarMoeda(horaMot)} · ajudante {formatarMoeda(horaAj)}. Use o custo total da empresa (com encargos), não só o salário.
              </p>
            </div>

            <div className="space-y-3">
              <p className="text-sm font-semibold">Viagem e preço</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <InputPadrao rotulo="Velocidade média (km/h)" name="velocidadeMediaKmH" inputMode="numeric" value={form.velocidadeMediaKmH} onChange={(e) => set('velocidadeMediaKmH', e.target.value)} mensagemDeErro={erro('velocidadeMediaKmH')} />
                <InputPadrao rotulo="Tempo de carga e descarga (min)" name="tempoCargaDescargaMin" inputMode="numeric" value={form.tempoCargaDescargaMin} onChange={(e) => set('tempoCargaDescargaMin', e.target.value)} mensagemDeErro={erro('tempoCargaDescargaMin')} />
                <InputPadrao rotulo="Margem sobre o custo (%)" name="margemPercentual" inputMode="decimal" value={form.margemPercentual} onChange={(e) => set('margemPercentual', e.target.value)} mensagemDeErro={erro('margemPercentual')} />
                <InputPadrao rotulo="Frete mínimo (R$)" name="freteMinimo" inputMode="decimal" placeholder="Vazio = sem mínimo" value={form.freteMinimo} onChange={(e) => set('freteMinimo', e.target.value)} mensagemDeErro={erro('freteMinimo')} />
              </div>
              <label htmlFor="frete-ida-volta" className="flex cursor-pointer items-center gap-2 text-sm">
                <input id="frete-ida-volta" name="idaEVolta" type="checkbox" className="size-4" checked={form.idaEVolta} onChange={(e) => set('idaEVolta', e.target.checked)} />
                Cobrar ida e volta (o veículo volta vazio para a loja)
              </label>
            </div>
          </fieldset>
          {podeAlterar && (
            <BotaoPrimario type="submit" disabled={carregando || salvando}>
              {salvando ? 'Salvando...' : 'Salvar custos do frete'}
            </BotaoPrimario>
          )}
        </form>
      </CardPadrao>

      <CardPadrao titulo="Simular frete" descricao="Teste a fórmula com uma entrega.">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <InputPadrao rotulo="Distância até o cliente (km, só ida)" name="simDistancia" inputMode="decimal" value={sim.distancia} onChange={(e) => setSim((s) => ({ ...s, distancia: e.target.value }))} />
            <InputPadrao rotulo="Tempo de viagem (min, só ida)" name="simTempo" inputMode="numeric" placeholder="Vazio = estimar" value={sim.tempo} onChange={(e) => setSim((s) => ({ ...s, tempo: e.target.value }))} />
            <InputPadrao rotulo="Ajudantes" name="simAjudantes" type="number" min={0} max={5} value={sim.ajudantes} onChange={(e) => setSim((s) => ({ ...s, ajudantes: e.target.value }))} />
            <InputPadrao rotulo="Pedágio (R$)" name="simPedagio" inputMode="decimal" value={sim.pedagio} onChange={(e) => setSim((s) => ({ ...s, pedagio: e.target.value }))} />
          </div>
          {!resultado ? (
            <Aviso tipo="alerta">Preencha o valor do diesel e o consumo do veículo para simular.</Aviso>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                {resultado.kmTotal.toLocaleString('pt-BR')} km{form.idaEVolta ? ' (ida e volta)' : ''} · {formatarHoras(resultado.horasTotal)} com carga/descarga
                {resultado.tempoEstimado ? ` (tempo estimado a ${config.velocidadeMediaKmH} km/h)` : ''}
              </p>
              <table className="w-full text-sm">
                <tbody>
                  {resultado.linhas.map((l) => (
                    <tr key={l.chave} className="border-b border-border align-top">
                      <td className="py-1.5 pr-2">
                        {l.descricao}
                        <span className="block text-xs text-muted-foreground">{l.detalhe}</span>
                      </td>
                      <td className="py-1.5 text-right whitespace-nowrap">{formatarMoeda(l.valor)}</td>
                    </tr>
                  ))}
                  <tr className="border-b border-border font-medium">
                    <td className="py-1.5">Custo da entrega</td>
                    <td className="py-1.5 text-right">{formatarMoeda(resultado.custo)}</td>
                  </tr>
                  <tr className="border-b border-border">
                    <td className="py-1.5">Margem ({config.margemPercentual.toLocaleString('pt-BR')}%)</td>
                    <td className="py-1.5 text-right">{formatarMoeda(resultado.margem)}</td>
                  </tr>
                  <tr className="text-base font-bold">
                    <td className="py-2">Frete ao cliente</td>
                    <td className="py-2 text-right">{formatarMoeda(resultado.preco)}</td>
                  </tr>
                </tbody>
              </table>
              {resultado.aplicouMinimo && <p className="text-xs text-amber-700">Aplicado o frete mínimo (o cálculo deu {formatarMoeda(resultado.precoCalculado)}).</p>}
              <p className="text-xs text-muted-foreground">Custo por km rodado: {formatarMoeda(resultado.custoPorKm)}</p>
            </div>
          )}
        </div>
      </CardPadrao>
    </div>
  )
}
