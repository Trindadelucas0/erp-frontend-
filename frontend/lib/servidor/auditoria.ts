/**
 * Auditoria: toda alteração que deu certo fica registrada (quem, quando, o quê, antes e depois).
 *   GET /auditoria?pagina&limite&entidade&usuarioId&dataInicio&dataFim → { logs, total }
 * Senhas e tokens nunca entram no registro. Guarda os 5.000 mais recentes.
 */
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'

const LIMITE = 5000
const SENSIVEIS = /senha|password|token|apiToken|senhaHash|segredo/i

function limparSensiveis(v: unknown, profundidade = 0): unknown {
  if (profundidade > 4) return '…'
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => limparSensiveis(x, profundidade + 1))
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, SENSIVEIS.test(k) ? '••••' : limparSensiveis(x, profundidade + 1)])
    )
  }
  if (typeof v === 'string' && v.length > 2000) return `${v.slice(0, 2000)}…` // anexos/imagens em base64
  return v
}

function nomeDaAcao(metodo: string, segmentos: string[]): string {
  const ultima = segmentos[segmentos.length - 1] ?? ''
  if (metodo === 'DELETE') return 'excluir'
  if (metodo === 'POST' && segmentos.length === 1) return 'criar'
  if (segmentos.length >= 3 && !/^[0-9a-f-]{8,}$/i.test(ultima)) return ultima
  return metodo === 'POST' ? 'criar' : 'editar'
}

export async function registrarAuditoria(
  usuario: Registro,
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  antes: unknown,
  respostaCorpo: unknown
) {
  if (metodo === 'GET' || segmentos[0] === 'auth' || segmentos[0] === 'auditoria') return
  const resposta = (respostaCorpo ?? {}) as Record<string, unknown>
  const criadoId =
    (resposta.id as string) ??
    (Object.values(resposta).find((v) => v && typeof v === 'object' && 'id' in (v as object)) as { id?: string } | undefined)?.id
  await alterarBanco((banco) => {
    const logs = colecao(banco, 'auditoria')
    logs.push({
      id: novoId(),
      usuarioId: String(usuario.id),
      usuarioNome: String(usuario.nome ?? ''),
      usuarioEmail: String(usuario.email ?? ''),
      acao: nomeDaAcao(metodo, segmentos),
      entidade: segmentos[0],
      entidadeId: segmentos[1] && segmentos.length >= 2 ? segmentos[1] : criadoId ?? '',
      rota: `${metodo} /${segmentos.join('/')}`,
      valoresAntes: limparSensiveis(antes ?? null),
      valoresDepois: limparSensiveis(Object.keys(corpo).length ? corpo : null),
      criadoEm: new Date().toISOString(),
    })
    if (logs.length > LIMITE) logs.splice(0, logs.length - LIMITE)
  })
}

/** Registro como estava antes da alteração (para PUT/PATCH/DELETE de um item). */
export function estadoAnterior(banco: Banco, colecaoNome: string | null, id: string | undefined): unknown {
  if (!colecaoNome || !id) return null
  const item = colecao(banco, colecaoNome).find((r) => r.id === id)
  return item ? structuredClone(item) : null
}

export async function consultarAuditoria(params: URLSearchParams) {
  const banco = await lerBanco()
  const pagina = Math.max(1, Number(params.get('pagina')) || 1)
  const limite = Math.min(200, Math.max(1, Number(params.get('limite')) || 20))
  const entidade = params.get('entidade') ?? ''
  const usuarioId = params.get('usuarioId') ?? ''
  const de = params.get('dataInicio') ?? ''
  const ate = params.get('dataFim') ?? ''
  const filtrados = colecao(banco, 'auditoria')
    .filter(
      (l) =>
        (!entidade || l.entidade === entidade) &&
        (!usuarioId || l.usuarioId === usuarioId) &&
        (!de || String(l.criadoEm).slice(0, 10) >= de) &&
        (!ate || String(l.criadoEm).slice(0, 10) <= ate)
    )
    .reverse()
  return {
    logs: filtrados.slice((pagina - 1) * limite, pagina * limite).map((l) => ({
      ...l,
      usuario: { id: l.usuarioId, name: l.usuarioNome, email: l.usuarioEmail },
    })),
    total: filtrados.length,
    pagina,
    limite,
  }
}
