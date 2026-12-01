'use client'

/**
 * Pedido de venda › Nota fiscal: mostra quando a nota sai (no ato → no pagamento;
 * entregar/retirar/encomenda → na saída do estoque), a nota emitida e o botão de
 * registrar a saída do estoque, que emite a nota.
 */
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Modal } from '@/components/ui/modal'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { DetalheNota } from '@/components/notas-fiscais/detalhe-nota'
import { usePermissao } from '@/hooks/use-permissao'
import { clienteHttp } from '@/services/api'
import { ROTULO_MOMENTO_NOTA, momentoDaNota, type NotaFiscal } from '@/lib/notas-fiscais'

export type InfoNotaPedido = {
  id: string
  numero: string
  prazoEntrega?: string | null
  pagamento?: { recebidoEm?: string } | null
  saidaEstoque?: { em: string; por?: string } | null
  notaFiscal?: { id: string; numero: number } | null
}

const dataHora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

export function CardNotaPedido({ pedido, aoMudar }: { pedido: InfoNotaPedido; aoMudar: () => void }) {
  const podeEstoque = usePermissao('estoque:edit')
  const podeVendas = usePermissao('vendas:edit')
  const momento = momentoDaNota(pedido.prazoEntrega)
  const [nota, setNota] = useState<NotaFiscal | null>(null)
  const [vendo, setVendo] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')

  useEffect(() => {
    if (!pedido.notaFiscal?.id) {
      setNota(null)
      return
    }
    clienteHttp
      .get<{ nota: NotaFiscal }>(`/notas-fiscais/${pedido.notaFiscal.id}`)
      .then(({ data }) => setNota(data.nota))
      .catch(() => setNota(null))
  }, [pedido.notaFiscal?.id])

  async function registrarSaida() {
    setOcupado(true)
    setErro('')
    setAviso('')
    try {
      const { data } = await clienteHttp.post<{ nota: NotaFiscal | null; avisoNota: string | null }>(`/pedidos-venda/${pedido.id}/saida-estoque`)
      if (data.nota) {
        setNota(data.nota)
        setVendo(true)
      } else if (data.avisoNota) {
        setAviso(data.avisoNota)
      }
      aoMudar()
    } catch (e) {
      setErro(mensagemDeErroApi(e, 'Não foi possível registrar a saída.'))
    } finally {
      setOcupado(false)
    }
  }

  return (
    <CardPadrao compacto titulo="Nota fiscal">
      <div className="space-y-3 text-sm">
        <p>
          <span className="text-muted-foreground">A nota deste pedido sai: </span>
          <strong>{ROTULO_MOMENTO_NOTA[momento]}</strong>
        </p>
        {pedido.saidaEstoque && (
          <p>
            Saída do estoque registrada em {dataHora(pedido.saidaEstoque.em)}
            {pedido.saidaEstoque.por ? ` por ${pedido.saidaEstoque.por}` : ''}.
          </p>
        )}
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        {aviso && <Aviso tipo="alerta">{aviso}</Aviso>}
        {pedido.notaFiscal ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-emerald-700">Nota fiscal nº {pedido.notaFiscal.numero} emitida.</span>
            <Button type="button" variant="outline" size="sm" disabled={!nota} onClick={() => setVendo(true)}>
              Ver e imprimir nota
            </Button>
          </div>
        ) : momento === 'saida_estoque' && !pedido.saidaEstoque ? (
          <div className="space-y-2">
            <p className="text-muted-foreground">Quando a mercadoria sair do estoque (entrega ou retirada), registre aqui: a nota é emitida na hora.</p>
            <BotaoPrimario type="button" onClick={() => void registrarSaida()} disabled={ocupado || !(podeEstoque || podeVendas)}>
              {ocupado ? 'Registrando...' : 'Registrar saída do estoque e emitir nota'}
            </BotaoPrimario>
            {!(podeEstoque || podeVendas) && <p className="text-xs text-destructive">Sem permissão (Estoque: editar).</p>}
          </div>
        ) : momento === 'pagamento' && !pedido.pagamento ? (
          <p className="text-muted-foreground">Aguardando pagamento em Vendas › Receber pagamento.</p>
        ) : (
          <p className="text-amber-700">Nota ainda não emitida. Emita em Notas Fiscais › Emissão de nota fiscal.</p>
        )}
      </div>
      <Modal
        aberto={vendo && !!nota}
        aoFechar={() => setVendo(false)}
        titulo={nota ? `Nota fiscal nº ${nota.numero}` : 'Nota fiscal'}
        largura="5xl"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => window.print()}>
              Imprimir
            </Button>
            <Button type="button" onClick={() => setVendo(false)}>
              Fechar
            </Button>
          </>
        }
      >
        {nota && <DetalheNota nota={nota} />}
      </Modal>
    </CardPadrao>
  )
}
