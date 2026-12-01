'use client'

/**
 * Escolha de telas e permissões (checkboxes nativos com rótulo).
 * No cargo define o acesso; no funcionário define os acessos EXTRAS — o que já vem
 * do cargo aparece marcado e travado ("pelo cargo").
 */
import { GRUPOS_DO_MENU } from '@/lib/menu-grupos'
import { paginasPermitidas } from '@/lib/perfil-design-cliente'
import { ACOES_PERMISSAO, MODULOS_PERMISSAO, chavePermissao } from '@/lib/acessos'
import { cn } from '@/lib/utils'

const AVULSAS = 'Outras telas'

function gruposDeTelas() {
  const usadas = new Set<string>()
  const grupos = GRUPOS_DO_MENU.map((g) => {
    const telas = g.chaves
      .map((c) => paginasPermitidas.find((p) => p.chave === c))
      .filter((p): p is (typeof paginasPermitidas)[number] => !!p)
    telas.forEach((t) => usadas.add(t.chave))
    return { rotulo: g.rotulo, telas }
  })
  const resto = paginasPermitidas.filter((p) => !usadas.has(p.chave))
  if (resto.length) grupos.push({ rotulo: AVULSAS, telas: resto })
  return grupos.filter((g) => g.telas.length)
}

const GRUPOS = gruposDeTelas()

function alternar(lista: string[], chave: string) {
  return lista.includes(chave) ? lista.filter((x) => x !== chave) : [...lista, chave]
}

export function SeletorAcessos({
  nome,
  paginas,
  permissoes,
  aoMudarPaginas,
  aoMudarPermissoes,
  doCargo,
  desabilitado,
}: {
  nome: string
  paginas: string[]
  permissoes: string[]
  aoMudarPaginas: (v: string[]) => void
  aoMudarPermissoes: (v: string[]) => void
  /** Acesso que já vem do cargo (mostrado marcado e travado). */
  doCargo?: { paginas: string[]; permissoes: string[] }
  desabilitado?: boolean
}) {
  const herdadaPagina = (c: string) => !!doCargo?.paginas.includes(c)
  const herdadaPermissao = (c: string) => !!doCargo?.permissoes.includes(c)

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2" disabled={desabilitado}>
        <legend className="text-sm font-medium">Telas que pode abrir</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {GRUPOS.map((g) => {
            const livres = g.telas.filter((t) => !herdadaPagina(t.chave)).map((t) => t.chave)
            const todasMarcadas = livres.length > 0 && livres.every((c) => paginas.includes(c))
            return (
              <div key={g.rotulo} className="rounded-md border border-border p-2">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase text-muted-foreground">{g.rotulo}</p>
                  {livres.length > 0 && (
                    <button
                      type="button"
                      className="text-xs text-primary underline"
                      onClick={() =>
                        aoMudarPaginas(
                          todasMarcadas ? paginas.filter((p) => !livres.includes(p)) : [...new Set([...paginas, ...livres])]
                        )
                      }
                    >
                      {todasMarcadas ? 'Desmarcar grupo' : 'Marcar grupo'}
                    </button>
                  )}
                </div>
                {g.telas.map((t) => {
                  const herdada = herdadaPagina(t.chave)
                  const id = `${nome}-tela-${t.chave}`
                  return (
                    <label key={t.chave} htmlFor={id} className={cn('flex items-center gap-2 py-0.5 text-sm', herdada && 'text-muted-foreground')}>
                      <input
                        id={id}
                        type="checkbox"
                        name={`${nome}-telas`}
                        value={t.chave}
                        className="size-4"
                        checked={herdada || paginas.includes(t.chave)}
                        disabled={herdada}
                        onChange={() => aoMudarPaginas(alternar(paginas, t.chave))}
                      />
                      {t.rotulo}
                      {herdada && <span className="text-xs">(pelo cargo)</span>}
                    </label>
                  )
                })}
              </div>
            )
          })}
        </div>
      </fieldset>

      <fieldset className="space-y-2" disabled={desabilitado}>
        <legend className="text-sm font-medium">O que pode fazer</legend>
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[620px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50 text-left">
                <th className="px-2 py-2 font-medium">Área</th>
                {ACOES_PERMISSAO.map((a) => (
                  <th key={a.acao} className="px-2 py-2 text-center font-medium">{a.rotulo}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MODULOS_PERMISSAO.map((m) => (
                <tr key={m.modulo} className="border-b border-border last:border-0">
                  <td className="px-2 py-1.5">{m.rotulo}</td>
                  {ACOES_PERMISSAO.map((a) => {
                    if (!m.acoes.includes(a.acao)) return <td key={a.acao} className="px-2 py-1.5 text-center text-muted-foreground">—</td>
                    const chave = chavePermissao(m.modulo, a.acao)
                    const herdada = herdadaPermissao(chave)
                    const id = `${nome}-perm-${m.modulo}-${a.acao}`
                    return (
                      <td key={a.acao} className="px-2 py-1.5 text-center">
                        <label htmlFor={id} className="sr-only">{`${m.rotulo}: ${a.rotulo}`}</label>
                        <input
                          id={id}
                          type="checkbox"
                          name={`${nome}-permissoes`}
                          value={chave}
                          className="size-4"
                          title={herdada ? 'Já liberado pelo cargo' : undefined}
                          checked={herdada || permissoes.includes(chave)}
                          disabled={herdada}
                          onChange={() => aoMudarPermissoes(alternar(permissoes, chave))}
                        />
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {doCargo && <p className="text-xs text-muted-foreground">Itens travados já vêm do cargo. Marque só o que esta pessoa precisa a mais.</p>}
      </fieldset>
    </div>
  )
}
