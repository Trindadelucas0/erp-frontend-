'use client'

/**
 * Botão "Aprovações pendentes" na barra lateral (junto do "Meu ponto hoje"), só para o
 * Administrador. Mostra quantos contratados aguardam a liberação do acesso.
 */
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { UserCheck } from 'lucide-react'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'

/** Disparado pela tela Aprovações pendentes quando uma decisão é registrada. */
export const EVENTO_APROVACOES = 'erp:aprovacoes-atualizadas'

/** aoNavegar: fecha o menu no celular ao abrir a tela (como os outros itens do menu). */
export function BotaoAprovacoesPendentes({ aoNavegar }: { aoNavegar?: () => void }) {
  const caminho = usePathname()
  const [total, setTotal] = useState<number | null>(null)

  useEffect(() => {
    let ativo = true
    const carregar = () =>
      clienteHttp
        .get<{ total: number }>('/aprovacoes-pendentes/resumo')
        .then(({ data }) => ativo && setTotal(data.total))
        .catch(() => ativo && setTotal(null))
    void carregar()
    window.addEventListener(EVENTO_APROVACOES, carregar)
    return () => {
      ativo = false
      window.removeEventListener(EVENTO_APROVACOES, carregar)
    }
  }, [caminho])

  const ativo = caminho === '/aprovacoes-pendentes'
  return (
    <Link
      href="/aprovacoes-pendentes"
      aria-current={ativo ? 'page' : undefined}
      onClick={aoNavegar}
      className={cn(
        'flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs font-semibold',
        total ? 'border-amber-500/60 bg-amber-500/10' : 'border-border',
        ativo && 'ring-2 ring-primary'
      )}
    >
      <span className="flex items-center gap-1.5">
        <UserCheck className="size-3.5" aria-hidden="true" />
        Aprovações pendentes
      </span>
      <span>{total === null ? '' : total === 0 ? 'nenhuma' : `${total} aguardando`}</span>
    </Link>
  )
}
