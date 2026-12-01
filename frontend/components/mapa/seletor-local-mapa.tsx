'use client'

/**
 * Marca um local: busca por endereço, clique/arraste no mapa ou coordenadas digitadas.
 * As três formas levam ao mesmo ponto — dá para operar sem precisar clicar no mapa.
 */
import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { cn } from '@/lib/utils'
import { pontoValido, type PontoMapa } from '@/lib/frete'

const MapaEntrega = dynamic(() => import('./mapa-entrega').then((m) => m.MapaEntrega), {
  ssr: false,
  loading: () => <div className="flex h-[320px] items-center justify-center rounded-md border text-sm text-muted-foreground">Carregando mapa…</div>,
})

type Resultado = PontoMapa & { descricao: string }

function textoCoord(v: number | undefined) {
  return v == null || !Number.isFinite(v) ? '' : v.toFixed(6)
}

export function SeletorLocalMapa({
  ponto,
  aoMudar,
  enderecoSugerido,
  origem,
  tracado,
  rotulo = 'Local',
  nome,
  altura,
  desabilitado,
}: {
  ponto: PontoMapa | null
  aoMudar: (p: (PontoMapa & { descricao?: string }) | null) => void
  enderecoSugerido?: string
  origem?: PontoMapa | null
  tracado?: [number, number][]
  rotulo?: string
  nome: string
  altura?: number
  desabilitado?: boolean
}) {
  const [busca, setBusca] = useState(enderecoSugerido ?? '')
  const [buscando, setBuscando] = useState(false)
  const [resultados, setResultados] = useState<Resultado[]>([])
  const [erro, setErro] = useState('')
  const [lat, setLat] = useState(textoCoord(ponto?.latitude))
  const [lng, setLng] = useState(textoCoord(ponto?.longitude))

  useEffect(() => {
    setLat(textoCoord(ponto?.latitude))
    setLng(textoCoord(ponto?.longitude))
  }, [ponto?.latitude, ponto?.longitude])

  useEffect(() => {
    if (enderecoSugerido && !busca) setBusca(enderecoSugerido)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enderecoSugerido])

  async function buscar() {
    setErro('')
    setResultados([])
    setBuscando(true)
    try {
      const { data } = await clienteHttp.post<{ resultados: Resultado[] }>('/frete/buscar-endereco', { texto: busca })
      if (!data.resultados.length) setErro('Endereço não encontrado. Tente sem o número ou marque direto no mapa.')
      else if (data.resultados.length === 1) aoMudar(data.resultados[0])
      else setResultados(data.resultados)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível buscar o endereço.'))
    } finally {
      setBuscando(false)
    }
  }

  function aplicarCoordenadas() {
    const p = { latitude: Number(lat.replace(',', '.')), longitude: Number(lng.replace(',', '.')) }
    if (!pontoValido(p)) return setErro('Coordenadas inválidas. Ex.: -23.550520 e -46.633308')
    setErro('')
    aoMudar(p)
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-64 flex-1 space-y-1.5">
          <label htmlFor={`${nome}-busca`} className="text-sm font-medium">Buscar endereço no mapa</label>
          <input
            id={`${nome}-busca`}
            name={`${nome}-busca`}
            value={busca}
            disabled={desabilitado}
            onChange={(e) => setBusca(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void buscar()
              }
            }}
            placeholder="Rua, número, bairro, cidade"
            className={classesCampo}
          />
        </div>
        <Button type="button" variant="outline" onClick={() => void buscar()} disabled={desabilitado || buscando || busca.trim().length < 4}>
          <Search className="size-4" />
          {buscando ? 'Buscando...' : 'Buscar'}
        </Button>
      </div>
      {resultados.length > 0 && (
        <div className="space-y-1 rounded-md border border-border p-2">
          <p className="text-xs text-muted-foreground">Escolha o endereço certo:</p>
          {resultados.map((r, i) => (
            <button
              key={i}
              type="button"
              className="block w-full rounded px-2 py-1.5 text-left text-sm hover:bg-accent"
              onClick={() => {
                aoMudar(r)
                setResultados([])
              }}
            >
              {r.descricao}
            </button>
          ))}
        </div>
      )}
      {erro && <p className="text-sm text-destructive">{erro}</p>}

      <MapaEntrega
        origem={origem}
        destino={ponto}
        tracado={tracado}
        aoMarcar={desabilitado ? undefined : (p) => aoMudar(p)}
        altura={altura}
        rotuloDestino={rotulo}
      />
      <p className="text-xs text-muted-foreground">
        {desabilitado ? '' : `Clique no mapa para marcar ${rotulo.toLowerCase()}, ou arraste o marcador para ajustar.`}
      </p>

      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1.5">
          <label htmlFor={`${nome}-lat`} className="text-xs font-medium">Latitude</label>
          <input id={`${nome}-lat`} name={`${nome}-lat`} value={lat} disabled={desabilitado} onChange={(e) => setLat(e.target.value)} className={cn(classesCampo, 'w-40')} inputMode="decimal" />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${nome}-lng`} className="text-xs font-medium">Longitude</label>
          <input id={`${nome}-lng`} name={`${nome}-lng`} value={lng} disabled={desabilitado} onChange={(e) => setLng(e.target.value)} className={cn(classesCampo, 'w-40')} inputMode="decimal" />
        </div>
        <Button type="button" variant="outline" size="sm" onClick={aplicarCoordenadas} disabled={desabilitado}>
          Usar coordenadas
        </Button>
        {ponto && !desabilitado && (
          <Button type="button" variant="ghost" size="sm" onClick={() => aoMudar(null)}>
            Limpar ponto
          </Button>
        )}
      </div>
    </div>
  )
}
