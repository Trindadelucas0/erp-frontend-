/**
 * Serviços de mapa usados pelo frete (só no servidor):
 *  - busca de endereço (Nominatim / OpenStreetMap)
 *  - rota de carro com distância e tempo (OSRM)
 * Os dois são serviços públicos e gratuitos, sem chave. Se a rota não responder,
 * usa a distância em linha reta × fator de estrada, avisando que é estimativa.
 */
import { FATOR_ESTRADA, distanciaLinhaRetaKm, pontoValido, type PontoMapa } from '@/lib/frete'

const AGENTE = 'ERP-Sistema-de-Gestao/1.0 (uso interno)'
const TEMPO_LIMITE_MS = 8000

export class ErroMapa extends Error {
  constructor(
    mensagem: string,
    public status = 400
  ) {
    super(mensagem)
  }
}

async function buscarJson(url: string): Promise<unknown> {
  const controle = new AbortController()
  const timer = setTimeout(() => controle.abort(), TEMPO_LIMITE_MS)
  try {
    const resposta = await fetch(url, {
      headers: { 'User-Agent': AGENTE, 'Accept-Language': 'pt-BR' },
      signal: controle.signal,
      cache: 'no-store',
    })
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`)
    return await resposta.json()
  } finally {
    clearTimeout(timer)
  }
}

export type ResultadoEndereco = PontoMapa & { descricao: string }

export async function buscarEndereco(texto: string): Promise<ResultadoEndereco[]> {
  const termo = texto.trim()
  if (termo.length < 4) throw new ErroMapa('Digite o endereço com rua, número e cidade.')
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=br&addressdetails=0&q=${encodeURIComponent(termo)}`
  let dados: unknown
  try {
    dados = await buscarJson(url)
  } catch {
    throw new ErroMapa('A busca de endereço não respondeu. Marque o ponto direto no mapa.', 502)
  }
  if (!Array.isArray(dados)) return []
  return dados
    .map((d: { lat?: string; lon?: string; display_name?: string }) => ({
      latitude: Number(d.lat),
      longitude: Number(d.lon),
      descricao: String(d.display_name ?? ''),
    }))
    .filter((d) => pontoValido(d))
}

export type ResultadoRota = {
  distanciaKm: number
  tempoMin: number
  fonte: 'rota' | 'linha_reta'
  /** Traçado da rota [lat, lng] para desenhar no mapa (vazio na estimativa). */
  tracado: [number, number][]
}

export async function calcularRota(origem: PontoMapa, destino: PontoMapa, velocidadeMediaKmH: number): Promise<ResultadoRota> {
  if (!pontoValido(origem)) throw new ErroMapa('Defina o ponto de saída em Configurações › Logística › Frete.')
  if (!pontoValido(destino)) throw new ErroMapa('Marque no mapa o local da entrega.')
  const coords = `${origem.longitude},${origem.latitude};${destino.longitude},${destino.latitude}`
  try {
    const dados = (await buscarJson(
      `https://router.project-osrm.org/route/v1/driving/${coords}?overview=simplified&geometries=geojson`
    )) as { code?: string; routes?: { distance: number; duration: number; geometry?: { coordinates?: [number, number][] } }[] }
    const rota = dados.code === 'Ok' ? dados.routes?.[0] : undefined
    if (rota && rota.distance >= 0) {
      return {
        distanciaKm: Math.round((rota.distance / 1000) * 10) / 10,
        tempoMin: Math.max(1, Math.round(rota.duration / 60)),
        fonte: 'rota',
        tracado: (rota.geometry?.coordinates ?? []).map(([lng, lat]) => [lat, lng]),
      }
    }
  } catch {
    /* cai na estimativa abaixo */
  }
  const km = Math.round(distanciaLinhaRetaKm(origem, destino) * FATOR_ESTRADA * 10) / 10
  return {
    distanciaKm: km,
    tempoMin: Math.max(1, Math.round((km / (velocidadeMediaKmH || 40)) * 60)),
    fonte: 'linha_reta',
    tracado: [],
  }
}
