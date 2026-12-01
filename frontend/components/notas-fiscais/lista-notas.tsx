'use client'

/**
 * Lista de notas fiscais com "Ver" (espelho da nota) e "Cancelar" (motivo obrigatório,
 * mínimo 15 caracteres). Usada na Emissão e na Nota manual.
 */
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, LinhaVazia, LinhasCarregando, Th, dataBr, mensagemDeErroApi } from '@/components/pessoas/comum'
import { DetalheNota } from '@/components/notas-fiscais/detalhe-nota'
import { ConfirmacaoComSenha, cabecalhoConfirmacao } from '@/components/compartilhado/confirmacao-com-senha'
import { clienteHttp } from '@/services/api'
import { formatarMoeda } from '@/lib/rh/folha'
import { validarMotivoCancelamento, type NotaFiscal } from '@/lib/notas-fiscais'

export function ListaNotas({
  notas,
  carregando,
  vazio,
  aoMudar,
}: {
  notas: NotaFiscal[]
  carregando: boolean
  vazio: string
  aoMudar: (mensagem: string) => void
}) {
  const [vendo, setVendo] = useState<NotaFiscal | null>(null)
  const [cancelando, setCancelando] = useState<NotaFiscal | null>(null)
  const [motivo, setMotivo] = useState('')
  const [tentou, setTentou] = useState(false)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [pedindoSenha, setPedindoSenha] = useState(false)

  function abrirCancelamento(n: NotaFiscal) {
    setCancelando(n)
    setPedindoSenha(false)
    setMotivo('')
    setTentou(false)
    setErro('')
  }

  /** 1º passo: confere o motivo e pede a senha. */
  function pedirSenha() {
    if (!cancelando) return
    setTentou(true)
    const problema = validarMotivoCancelamento(motivo)
    if (problema) return setErro(problema)
    setErro('')
    setPedindoSenha(true)
  }

  /** 2º passo: senha conferida — cancela com o token de confirmação. */
  async function cancelarComSenha(tokenConfirmacao: string) {
    if (!cancelando) return
    setSalvando(true)
    try {
      await clienteHttp.post(`/notas-fiscais/${cancelando.id}/cancelar`, { motivo }, cabecalhoConfirmacao(tokenConfirmacao))
      aoMudar(`Nota nº ${cancelando.numero} cancelada.`)
      setCancelando(null)
    } catch (e) {
      throw new Error(mensagemDeErroApi(e, 'Não foi possível cancelar a nota.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <>
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[860px] text-sm">
          <caption className="sr-only">Notas fiscais</caption>
          <thead>
            <tr className="border-b border-border bg-muted/50">
              <Th>Nº</Th>
              <Th>Emissão</Th>
              <Th>Tipo</Th>
              <Th>Natureza / CFOP</Th>
              <Th>Destinatário</Th>
              <Th className="text-right">Valor</Th>
              <Th>Situação</Th>
              <Th className="sr-only">Ações</Th>
            </tr>
          </thead>
          <tbody>
            {carregando && <LinhasCarregando colunas={8} />}
            {!carregando && notas.length === 0 && <LinhaVazia colunas={8}>{vazio}</LinhaVazia>}
            {notas.map((n) => (
              <tr key={n.id} className="border-b border-border align-top last:border-0">
                <td className="px-2 py-2 font-medium">
                  {n.numero}
                  <span className="block text-xs text-muted-foreground">série {n.serie}</span>
                </td>
                <td className="px-2 py-2">{dataBr(n.dataEmissao)}</td>
                <td className="px-2 py-2">{n.tipo === 'saida' ? 'Saída' : 'Entrada'}</td>
                <td className="px-2 py-2">
                  {n.naturezaRotulo}
                  <span className="block text-xs text-muted-foreground">
                    CFOP {n.cfop}
                    {n.pedidoNumero ? ` · pedido nº ${n.pedidoNumero}` : n.origem === 'manual' ? ' · manual' : ''}
                  </span>
                </td>
                <td className="px-2 py-2">
                  {n.destinatario.nome}
                  <span className="block text-xs text-muted-foreground">
                    {n.destinatario.documento} · {n.destinatario.uf}
                  </span>
                </td>
                <td className="px-2 py-2 text-right tabular-nums">{formatarMoeda(n.totais.valorNota)}</td>
                <td className="px-2 py-2">
                  {n.status === 'cancelada' ? <span className="font-medium text-destructive">Cancelada</span> : <span className="text-emerald-700">Gerada</span>}
                </td>
                <td className="px-2 py-2">
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" size="sm" aria-label={`Ver nota ${n.numero}`} onClick={() => setVendo(n)}>
                      Ver
                    </Button>
                    {n.status === 'gerada' && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="text-destructive"
                        aria-label={`Cancelar nota ${n.numero}`}
                        onClick={() => abrirCancelamento(n)}
                      >
                        Cancelar
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal
        aberto={!!vendo}
        aoFechar={() => setVendo(null)}
        titulo={vendo ? `Nota fiscal nº ${vendo.numero}` : 'Nota fiscal'}
        descricao="Espelho da nota gerada no sistema. A transmissão à SEFAZ ainda não está ligada."
        largura="5xl"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => window.print()}>
              Imprimir
            </Button>
            <Button type="button" onClick={() => setVendo(null)}>
              Fechar
            </Button>
          </>
        }
      >
        {vendo && <DetalheNota nota={vendo} />}
      </Modal>

      <Modal
        aberto={!!cancelando}
        aoFechar={() => !salvando && setCancelando(null)}
        titulo={cancelando ? `Cancelar nota nº ${cancelando.numero}` : 'Cancelar nota'}
        descricao="A nota cancelada continua na lista (com o motivo) e sai da apuração de impostos."
        largura="lg"
        rodape={
          pedindoSenha ? undefined : (
            <>
              <Button type="button" variant="outline" onClick={() => setCancelando(null)} disabled={salvando}>
                Voltar
              </Button>
              <Button type="button" variant="destructive" onClick={pedirSenha} disabled={salvando}>
                Continuar para a senha
              </Button>
            </>
          )
        }
      >
        {pedindoSenha && cancelando ? (
          <div className="space-y-3">
            <p className="text-sm">
              Motivo: <span className="text-muted-foreground">{motivo.trim()}</span>
            </p>
            <ConfirmacaoComSenha
              mensagem={`Cancelar a nota nº ${cancelando.numero} não tem volta. Digite sua senha para confirmar.`}
              onConfirmar={cancelarComSenha}
              onCancelar={() => setPedindoSenha(false)}
              carregandoExterno={salvando}
            />
          </div>
        ) : (
        <div className="space-y-3">
          {erro && <Aviso tipo="erro">{erro}</Aviso>}
          <div className="space-y-1.5">
            <label htmlFor="motivo-cancelamento-nota" className="text-sm font-medium">
              Motivo do cancelamento <span className="text-destructive">*</span>
            </label>
            <textarea
              id="motivo-cancelamento-nota"
              name="motivo-cancelamento-nota"
              rows={3}
              value={motivo}
              disabled={salvando}
              aria-invalid={tentou && !!validarMotivoCancelamento(motivo)}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ex.: erro na quantidade do item 2"
              className={classesCampo + ' h-auto py-2'}
            />
            <p className="text-xs text-muted-foreground">Mínimo de 15 caracteres ({motivo.trim().length} digitados).</p>
          </div>
        </div>
        )}
      </Modal>
    </>
  )
}
