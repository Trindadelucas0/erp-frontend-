'use client'

import { createContext, useCallback, useContext, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { PERFIL_DESIGN_CLIENTE } from '@/lib/perfil-design-cliente'
import type { PerfilDoUsuario } from '@/types/sessao'

type ContextoDaSessao = {
  perfil: PerfilDoUsuario | null
  carregando: boolean
  estaAutenticado: boolean
  recarregarPerfil: () => Promise<PerfilDoUsuario | null>
  encerrarSessao: () => void
}

const SessaoDoUsuarioContext = createContext<ContextoDaSessao | null>(null)

export function ProvedorSessaoDoUsuario({
  children,
}: {
  children: React.ReactNode
}) {
  const roteador = useRouter()

  const recarregarPerfil = useCallback(async (): Promise<PerfilDoUsuario | null> => {
    return PERFIL_DESIGN_CLIENTE
  }, [])

  const encerrarSessao = useCallback(() => {
    roteador.push('/inicio')
  }, [roteador])

  const valor = useMemo(
    () => ({
      perfil: PERFIL_DESIGN_CLIENTE,
      carregando: false,
      estaAutenticado: true,
      recarregarPerfil,
      encerrarSessao,
    }),
    [recarregarPerfil, encerrarSessao]
  )

  return (
    <SessaoDoUsuarioContext.Provider value={valor}>
      {children}
    </SessaoDoUsuarioContext.Provider>
  )
}

export function useSessaoDoUsuario() {
  const contexto = useContext(SessaoDoUsuarioContext)

  if (!contexto) {
    throw new Error(
      'useSessaoDoUsuario deve ser usado dentro de ProvedorSessaoDoUsuario'
    )
  }

  return contexto
}
