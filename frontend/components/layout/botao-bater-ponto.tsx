'use client'

/**
 * Botão do próprio colaborador para bater o ponto (barra lateral, acima de "Sair").
 * A hora é a do servidor; cada marcação gera um comprovante com o NSR (Portaria 671/2021).
 * Pede confirmação antes de registrar, porque a marcação não se apaga depois.
 */
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { Clock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'

type MeuPonto = {
  funcionario: { id: string; nome: string } | null
  batidas?: string[]
  proxima?: 'Entrada' | 'Saída'
  jornada?: string | null
  /** Falso quando a empresa exige o terminal com leitor de digital. */
  botaoLiberado?: boolean
}

type Comprovante = { nsr: number; nome: string; data: string; hora: string; duplicada?: boolean }

/** aoNavegar: fecha o menu no celular ao abrir os comprovantes. */
export function BotaoBaterPonto({ aoNavegar }: { aoNavegar?: () => void } = {}) {
  const [dados, setDados] = useState<MeuPonto | null>(null)
  const [confirmando, setConfirmando] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [comprovante, setComprovante] = useState<Comprovante | null>(null)
  const [erro, setErro] = useState('')

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<MeuPonto>('/meu-ponto')
      setDados(data)
    } catch {
      setDados(null)
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  async function registrar() {
    setEnviando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<{ comprovante: Comprovante; batidas: string[]; proxima: 'Entrada' | 'Saída' }>('/meu-ponto')
      setComprovante(data.comprovante)
      setDados((d) => (d ? { ...d, batidas: data.batidas, proxima: data.proxima } : d))
      setConfirmando(false)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível registrar o ponto.'))
      setConfirmando(false)
    } finally {
      setEnviando(false)
    }
  }

  if (!dados?.funcionario) return null
  const batidas = dados.batidas ?? []
  const proxima = dados.proxima ?? 'Entrada'

  return (
    <section aria-labelledby="titulo-meu-ponto" className="space-y-2 rounded-md border border-border p-3">
      <h3 id="titulo-meu-ponto" className="flex items-center gap-1.5 text-xs font-semibold">
        <Clock className="size-3.5" aria-hidden="true" />
        Meu ponto hoje
      </h3>
      <p className="text-xs text-muted-foreground">
        {batidas.length ? `Marcações: ${batidas.join(' · ')}` : 'Nenhuma marcação hoje.'}
      </p>
      {dados.botaoLiberado === false ? (
        <p className="text-xs">Registre o ponto no terminal com leitor de digital.</p>
      ) : !confirmando ? (
        <Button
          type="button"
          size="sm"
          className="w-full"
          name="bater-ponto"
          onClick={() => {
            setComprovante(null)
            setErro('')
            setConfirmando(true)
          }}
        >
          Bater ponto ({proxima})
        </Button>
      ) : (
        <div className="space-y-2">
          <p className="text-xs font-medium">Registrar {proxima.toLowerCase()} agora? A marcação não pode ser apagada.</p>
          <div className="flex gap-2">
            <Button type="button" size="sm" className="flex-1" name="confirmar-ponto" onClick={() => void registrar()} disabled={enviando}>
              {enviando ? 'Registrando...' : 'Confirmar'}
            </Button>
            <Button type="button" size="sm" variant="outline" className="flex-1" name="cancelar-ponto" onClick={() => setConfirmando(false)} disabled={enviando}>
              Cancelar
            </Button>
          </div>
        </div>
      )}
      {comprovante && (
        <div role="status" className="space-y-1 rounded border border-emerald-500/30 bg-emerald-500/5 px-2 py-1 text-xs text-emerald-800 dark:text-emerald-300">
          <p>
            Ponto registrado às {comprovante.hora} de {comprovante.data.split('-').reverse().join('/')} · NSR {String(comprovante.nsr).padStart(9, '0')}
            {comprovante.duplicada ? ' (repetida no mesmo minuto: não conta duas vezes)' : ''}
          </p>
          <Link href={`/comprovante-ponto?nsr=${comprovante.nsr}`} className="font-medium underline" onClick={aoNavegar}>
            Ver comprovante
          </Link>
        </div>
      )}
      <Link href="/comprovante-ponto" className="block text-xs text-muted-foreground underline" onClick={aoNavegar}>
        Meus comprovantes de ponto
      </Link>
      {erro && (
        <p role="alert" className="rounded border border-destructive/40 bg-destructive/5 px-2 py-1 text-xs text-destructive">
          {erro}
        </p>
      )}
    </section>
  )
}
