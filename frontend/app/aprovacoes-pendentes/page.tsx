'use client'

/**
 * Aprovações pendentes — só o Administrador. Lista os contratados cuja contratação o RH
 * já aprovou e que pediram acesso ao sistema. Ao aprovar, o contratado passa a entrar
 * com o CPF e a senha que criou; ao recusar, continua funcionário, sem acesso.
 */
import { useCallback, useEffect, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { AreaTexto, Aviso, dataBr, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { mascaraCpf } from '@/lib/documentos'
import { EVENTO_APROVACOES } from '@/components/layout/botao-aprovacoes-pendentes'

type Aprovacao = {
  funcionarioId: string
  nome: string
  cpf: string
  cargo: string
  cargoAdministrador: boolean
  jornada: string
  dataAdmissao: string
  empresas: string[]
  observacao: string
  observacoesAdmissao: string
  solicitadoPor: string
  solicitadoEm: string
}


function Conteudo() {
  const [lista, setLista] = useState<Aprovacao[] | null>(null)
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const [recusando, setRecusando] = useState<string | null>(null)
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<{ aprovacoes: Aprovacao[] }>('/aprovacoes-pendentes')
      setLista(data.aprovacoes)
    } catch (e) {
      setLista([])
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível carregar as aprovações.') })
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  async function decidir(a: Aprovacao, acao: 'aprovar' | 'recusar') {
    if (acao === 'recusar' && !motivo.trim()) return setMensagem({ tipo: 'erro', texto: 'Informe o motivo da recusa.' })
    setOcupado(true)
    setMensagem(null)
    try {
      await clienteHttp.post(`/aprovacoes-pendentes/${a.funcionarioId}/${acao}`, acao === 'recusar' ? { motivo: motivo.trim() } : {})
      setMensagem({
        tipo: 'sucesso',
        texto: acao === 'aprovar' ? `Acesso de ${a.nome} aprovado. Já pode entrar com o CPF e a senha cadastrada na contratação.` : `Acesso de ${a.nome} recusado. Continua funcionário, sem acesso ao sistema.`,
      })
      setRecusando(null)
      setMotivo('')
      window.dispatchEvent(new Event(EVENTO_APROVACOES))
      await carregar()
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível registrar a decisão.') })
    } finally {
      setOcupado(false)
    }
  }

  return (
    <CardPadrao titulo="Aprovações pendentes" descricao="Contratações aprovadas pelo RH que aguardam a liberação do acesso ao sistema.">
      <div className="space-y-4">
        {mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}
        {lista === null && <p className="text-sm text-muted-foreground">Carregando...</p>}
        {lista?.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma aprovação pendente.</p>}
        {lista?.map((a) => (
          <section key={a.funcionarioId} aria-labelledby={`aprovacao-${a.funcionarioId}`} className="space-y-3 rounded-md border border-border p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id={`aprovacao-${a.funcionarioId}`} className="text-base font-semibold">
                Contratação de {a.nome}
              </h2>
              <p className="text-xs text-muted-foreground">
                Aprovada pelo RH por {a.solicitadoPor} em {new Date(a.solicitadoEm).toLocaleString('pt-BR')}
              </p>
            </div>
            <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-muted-foreground">CPF</dt>
              <dd>{mascaraCpf(a.cpf)}</dd>
              <dt className="text-muted-foreground">Cargo</dt>
              <dd className="font-medium">{a.cargo || '—'}</dd>
              <dt className="text-muted-foreground">Data de admissão</dt>
              <dd>{dataBr(a.dataAdmissao)}</dd>
              <dt className="text-muted-foreground">Jornada</dt>
              <dd>{a.jornada || 'Não definida'}</dd>
              <dt className="text-muted-foreground">Empresa</dt>
              <dd>{a.empresas.join(', ') || '—'}</dd>
              <dt className="text-muted-foreground">Observação do RH</dt>
              <dd>{a.observacao || 'Nenhuma'}</dd>
              {a.observacoesAdmissao && (
                <>
                  <dt className="text-muted-foreground">Observações da admissão</dt>
                  <dd>{a.observacoesAdmissao}</dd>
                </>
              )}
            </dl>
            {a.cargoAdministrador && (
              <Aviso tipo="alerta">Atenção: o cargo {a.cargo} é de Administrador. Ao aprovar, esta pessoa terá acesso total ao sistema.</Aviso>
            )}
            {recusando === a.funcionarioId ? (
              <div className="space-y-2">
                <AreaTexto rotulo="Motivo da recusa (obrigatório)" name={`motivo-recusa-${a.funcionarioId}`} valor={motivo} aoMudar={setMotivo} />
                <div className="flex gap-2">
                  <Button type="button" variant="outline" className="text-destructive" name={`confirmar-recusa-${a.funcionarioId}`} onClick={() => void decidir(a, 'recusar')} disabled={ocupado}>
                    Confirmar recusa
                  </Button>
                  <Button type="button" variant="outline" name={`cancelar-recusa-${a.funcionarioId}`} onClick={() => setRecusando(null)} disabled={ocupado}>
                    Voltar
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <BotaoPrimario type="button" name={`aprovar-acesso-${a.funcionarioId}`} onClick={() => void decidir(a, 'aprovar')} disabled={ocupado}>
                  Aprovar acesso
                </BotaoPrimario>
                <Button
                  type="button"
                  variant="outline"
                  name={`recusar-acesso-${a.funcionarioId}`}
                  onClick={() => {
                    setRecusando(a.funcionarioId)
                    setMotivo('')
                  }}
                  disabled={ocupado}
                >
                  Recusar acesso
                </Button>
              </div>
            )}
          </section>
        ))}
      </div>
    </CardPadrao>
  )
}

export default function PaginaAprovacoesPendentes() {
  return (
    <ProtegerRota somenteAdmin>
      <Conteudo />
    </ProtegerRota>
  )
}
