'use client'

/**
 * Cartão "Meu ponto hoje" da barra lateral (acima de "Sair").
 * Só mostra as marcações do dia e o link dos comprovantes: o ponto é registrado
 * no terminal de ponto com leitor de digital (Portaria 671/2021), não por aqui.
 */
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Clock } from 'lucide-react'
import { clienteHttp } from '@/services/api'

type MeuPonto = {
  funcionario: { id: string; nome: string } | null
  batidas?: string[]
}

/** aoNavegar: fecha o menu no celular ao abrir os comprovantes. */
export function CartaoMeuPonto({ aoNavegar }: { aoNavegar?: () => void } = {}) {
  const [dados, setDados] = useState<MeuPonto | null>(null)

  useEffect(() => {
    clienteHttp
      .get<MeuPonto>('/meu-ponto')
      .then(({ data }) => setDados(data))
      .catch(() => setDados(null))
  }, [])

  if (!dados?.funcionario) return null
  const batidas = dados.batidas ?? []

  return (
    <section aria-labelledby="titulo-meu-ponto" className="space-y-2 rounded-md border border-border p-3">
      <h3 id="titulo-meu-ponto" className="flex items-center gap-1.5 text-xs font-semibold">
        <Clock className="size-3.5" aria-hidden="true" />
        Meu ponto hoje
      </h3>
      <p className="text-xs text-muted-foreground">
        {batidas.length ? `Marcações: ${batidas.join(' · ')}` : 'Nenhuma marcação hoje.'}
      </p>
      <Link href="/comprovante-ponto" className="block text-xs text-muted-foreground underline" onClick={aoNavegar}>
        Meus comprovantes de ponto
      </Link>
    </section>
  )
}
