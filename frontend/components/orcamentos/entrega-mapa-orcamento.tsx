'use client'

/**
 * Orçamento › Endereço de entrega: o vendedor marca no mapa o local exato da entrega
 * (fica salvo para o motorista) e calcula o frete pela rota a partir do ponto de saída,
 * com o veículo e os ajudantes da entrega.
 */
import { useEffect, useMemo, useState } from 'react'
import { MapPinned, Route } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SeletorLocalMapa } from '@/components/mapa/seletor-local-mapa'
import { TabelaFrete } from '@/components/configuracoes/painel-frete'
import { Aviso, SelectNativo } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarMoeda } from '@/lib/rh/folha'
import {
  CONFIG_FRETE_PADRAO,
  calcularFrete,
  pendenciaVeiculo,
  pontoValido,
  validarConfigFrete,
  type CalculoFreteSalvo,
  type ConfigFrete,
  type PontoMapa,
  type VeiculoFrete,
} from '@/lib/frete'
import type { EnderecoOrcamento } from '@/lib/orcamento-api'

type Veiculo = VeiculoFrete & { id: string; ativo?: boolean }
type Rota = { distanciaKm: number; tempoMin: number; fonte: 'rota' | 'linha_reta'; tracado: [number, number][] }

function enderecoEmTexto(e: EnderecoOrcamento) {
  return [e.logradouro && `${e.logradouro}${e.numero ? `, ${e.numero}` : ''}`, e.bairro, e.cidade, e.uf].filter(Boolean).join(', ')
}

export function EntregaMapaOrcamento({
  endereco,
  aoMudarEndereco,
  calculo,
  aoMudarCalculo,
  valorFreteAtual,
  aoUsarValorFrete,
  bloqueado,
}: {
  endereco: EnderecoOrcamento
  aoMudarEndereco: (e: EnderecoOrcamento) => void
  calculo: CalculoFreteSalvo | null | undefined
  aoMudarCalculo: (c: CalculoFreteSalvo | null) => void
  valorFreteAtual: number
  aoUsarValorFrete: (valor: number) => void
  bloqueado: boolean
}) {
  const [config, setConfig] = useState<ConfigFrete>(CONFIG_FRETE_PADRAO)
  const [veiculos, setVeiculos] = useState<Veiculo[]>([])
  const [veiculoId, setVeiculoId] = useState(calculo?.tipoVeiculoId ?? '')
  const [ajudantes, setAjudantes] = useState(String(calculo?.ajudantes ?? 1))
  const [pedagio, setPedagio] = useState('')
  const [rota, setRota] = useState<Rota | null>(
    calculo ? { distanciaKm: calculo.distanciaKm, tempoMin: calculo.tempoViagemMin, fonte: calculo.fonteRota, tracado: [] } : null
  )
  const [calculando, setCalculando] = useState(false)
  const [erro, setErro] = useState('')

  useEffect(() => {
    Promise.all([
      clienteHttp.get<{ config: ConfigFrete }>('/configuracoes/frete'),
      clienteHttp.get<{ tiposVeiculo?: Veiculo[] }>('/tipos-veiculo'),
    ])
      .then(([c, v]) => {
        setConfig(c.data.config)
        const ativos = (v.data.tiposVeiculo ?? []).filter((x) => x.ativo !== false)
        setVeiculos(ativos)
        setVeiculoId((atual) => atual || ativos[0]?.id || '')
      })
      .catch(() => undefined)
  }, [])

  const destino: PontoMapa | null =
    endereco.latitude != null && endereco.longitude != null ? { latitude: endereco.latitude, longitude: endereco.longitude } : null
  const veiculo = veiculos.find((v) => v.id === veiculoId)
  const faltaConfig = Object.keys(validarConfigFrete(config)).length
    ? 'Preencha os custos em Configurações › Logística › Frete.'
    : !config.origem
      ? 'Marque o ponto de saída dos veículos em Configurações › Logística › Frete.'
      : ''
  const faltaVeiculo = pendenciaVeiculo(veiculo)

  const resultado = useMemo(() => {
    if (!rota || !veiculo || faltaVeiculo || faltaConfig) return null
    return calcularFrete(config, veiculo, {
      distanciaKm: rota.distanciaKm,
      tempoViagemMin: rota.tempoMin,
      ajudantes: Number(ajudantes) || 0,
      pedagio: Number(pedagio.replace(',', '.')) || 0,
    })
  }, [rota, veiculo, faltaVeiculo, faltaConfig, config, ajudantes, pedagio])

  function marcar(p: (PontoMapa & { descricao?: string }) | null) {
    aoMudarEndereco({ ...endereco, latitude: p?.latitude ?? null, longitude: p?.longitude ?? null })
    setRota(null)
    aoMudarCalculo(null)
  }

  async function calcular() {
    if (!destino || !pontoValido(destino)) return setErro('Marque no mapa o local da entrega.')
    if (faltaConfig) return setErro(faltaConfig)
    if (faltaVeiculo) return setErro(faltaVeiculo)
    setErro('')
    setCalculando(true)
    try {
      const { data } = await clienteHttp.post<Rota>('/frete/rota', { destino })
      setRota(data)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível calcular a rota.'))
    } finally {
      setCalculando(false)
    }
  }

  function usarValor() {
    if (!resultado || !rota || !veiculo) return
    aoUsarValorFrete(resultado.preco)
    aoMudarCalculo({
      tipoVeiculoId: veiculo.id,
      tipoVeiculoNome: veiculo.nome,
      ajudantes: Number(ajudantes) || 0,
      distanciaKm: rota.distanciaKm,
      tempoViagemMin: rota.tempoMin,
      fonteRota: rota.fonte,
      valorCalculado: resultado.preco,
      calculadoEm: new Date().toISOString(),
    })
  }

  const enderecoTexto = enderecoEmTexto(endereco)

  return (
    <div className="space-y-4 rounded-lg border border-border p-3">
      <div className="flex items-center gap-2">
        <MapPinned className="size-4 text-primary" aria-hidden />
        <p className="text-sm font-semibold">Local da entrega no mapa</p>
      </div>
      <p className="text-xs text-muted-foreground">
        Marque o ponto exato (portão, doca). Ele vai junto para o pedido e aparece para o motorista com rota no Google Maps e Waze.
      </p>
      <SeletorLocalMapa
        nome="entrega"
        rotulo="Local da entrega"
        ponto={destino}
        origem={config.origem}
        tracado={rota?.tracado}
        enderecoSugerido={enderecoTexto}
        aoMudar={marcar}
        desabilitado={bloqueado}
      />
      <InputPadrao
        rotulo="Ponto de referência para o motorista"
        name="entrega-referencia"
        placeholder="Ex.: portão azul, ao lado da padaria; entrar pela rua de trás"
        value={endereco.referencia ?? ''}
        disabled={bloqueado}
        onChange={(e) => aoMudarEndereco({ ...endereco, referencia: e.target.value })}
      />

      <div className="space-y-3 border-t border-border pt-3">
        <div className="flex items-center gap-2">
          <Route className="size-4 text-primary" aria-hidden />
          <p className="text-sm font-semibold">Frete pela rota</p>
        </div>
        {faltaConfig && <Aviso tipo="alerta">{faltaConfig}</Aviso>}
        <div className="grid gap-3 sm:grid-cols-3">
          <SelectNativo
            rotulo="Veículo"
            name="entrega-veiculo"
            valor={veiculoId}
            disabled={bloqueado}
            aoMudar={(v) => setVeiculoId(v)}
            opcoes={veiculos.map((v) => ({ valor: v.id, rotulo: v.nome }))}
            placeholder={veiculos.length ? 'Selecione...' : 'Cadastre em Tipos de Veículos'}
          />
          <InputPadrao rotulo="Ajudantes" name="entrega-ajudantes" type="number" min={0} max={5} disabled={bloqueado} value={ajudantes} onChange={(e) => setAjudantes(e.target.value)} />
          <InputPadrao rotulo="Pedágio (R$)" name="entrega-pedagio" inputMode="decimal" disabled={bloqueado} value={pedagio} onChange={(e) => setPedagio(e.target.value)} />
        </div>
        {veiculo && faltaVeiculo && <Aviso tipo="alerta">{faltaVeiculo}</Aviso>}
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        <Button type="button" variant="outline" onClick={() => void calcular()} disabled={bloqueado || calculando || !destino}>
          <Route className="size-4" />
          {calculando ? 'Calculando rota...' : rota ? 'Recalcular rota' : 'Calcular frete pela rota'}
        </Button>
        {!destino && <p className="text-xs text-muted-foreground">Marque o local da entrega no mapa para calcular.</p>}

        {rota && (
          <p className="text-sm">
            Rota até o cliente: <strong>{rota.distanciaKm.toLocaleString('pt-BR')} km</strong> · cerca de <strong>{rota.tempoMin} min</strong>
            {rota.fonte === 'linha_reta' && (
              <span className="block text-xs text-amber-700">
                O serviço de rotas não respondeu — distância estimada em linha reta + 30%. Confira antes de fechar.
              </span>
            )}
          </p>
        )}
        {resultado && (
          <div className="space-y-3">
            <TabelaFrete resultado={resultado} config={config} />
            <div className="flex flex-wrap items-center gap-3">
              <BotaoPrimario type="button" onClick={usarValor} disabled={bloqueado}>
                Usar {formatarMoeda(resultado.preco)} como frete do orçamento
              </BotaoPrimario>
              {calculo && Math.abs(valorFreteAtual - calculo.valorCalculado) < 0.005 && (
                <span className="text-xs text-emerald-700">✓ Frete do orçamento = valor calculado ({calculo.tipoVeiculoNome})</span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
