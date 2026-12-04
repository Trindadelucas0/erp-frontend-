'use client'

/**
 * Configurações › Vendas › Parâmetros de vendas.
 * Quantidade de dias máximo para agendar a entrega no orçamento (tipo "Entregar").
 */
import { useEffect, useState } from 'react'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { normalizarParametrosVendas, validarParametrosVendas, type ParametrosVendas } from '@/lib/entrega-agendada'
import { clienteHttp } from '@/services/api'

export function PainelParametrosVendas({ podeAlterar }: { podeAlterar: boolean }) {
  const [dias, setDias] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [mensagem, setMensagem] = useState<{ texto: string; erro: boolean } | null>(null)

  useEffect(() => {
    clienteHttp
      .get<{ parametros: ParametrosVendas }>('/configuracoes/parametros-vendas')
      .then(({ data }) => setDias(String(normalizarParametrosVendas(data.parametros).diasMaximoEntrega)))
      .catch((erro) => setMensagem({ texto: extrairMensagemApi(erro, 'Não foi possível carregar os parâmetros de vendas.'), erro: true }))
      .finally(() => setCarregando(false))
  }, [])

  const proposta = { diasMaximoEntrega: dias.trim() === '' ? NaN : Number(dias) }
  const problema = validarParametrosVendas(proposta)

  async function salvar() {
    if (problema) {
      setMensagem({ texto: problema, erro: true })
      return
    }
    setSalvando(true)
    setMensagem(null)
    try {
      const { data } = await clienteHttp.put<{ parametros: ParametrosVendas }>('/configuracoes/parametros-vendas', proposta)
      setDias(String(data.parametros.diasMaximoEntrega))
      setMensagem({ texto: 'Parâmetros de vendas salvos.', erro: false })
    } catch (erro) {
      setMensagem({ texto: extrairMensagemApi(erro, 'Não foi possível salvar os parâmetros de vendas.'), erro: true })
    } finally {
      setSalvando(false)
    }
  }

  return (
    <CardPadrao>
      <div className="max-w-xl space-y-4">
        <div>
          <h2 className="text-base font-semibold">Entrega</h2>
          <p className="text-sm text-muted-foreground">
            No orçamento com tipo de entrega “Entregar”, o vendedor escolhe a data e o período (manhã ou tarde).
            A data pode ir de hoje até a quantidade de dias abaixo.
          </p>
        </div>
        <InputPadrao
          rotulo="Quantidade de dias máximo para entrega"
          id="dias-maximo-entrega"
          name="dias-maximo-entrega"
          type="number"
          inputMode="numeric"
          min={0}
          max={365}
          step={1}
          value={dias}
          onChange={(e) => setDias(e.target.value)}
          disabled={carregando || !podeAlterar}
          mensagemDeErro={!carregando && dias !== '' && problema ? problema : undefined}
        />
        {!podeAlterar ? (
          <p className="text-sm text-muted-foreground">Você pode ver, mas só quem tem “Configurações: editar” altera.</p>
        ) : null}
        <div className="flex items-center gap-3">
          <BotaoPrimario type="button" onClick={() => void salvar()} disabled={carregando || salvando || !podeAlterar}>
            {salvando ? 'Salvando…' : 'Salvar parâmetros'}
          </BotaoPrimario>
          {mensagem ? (
            <p role={mensagem.erro ? 'alert' : 'status'} className={mensagem.erro ? 'text-sm text-destructive' : 'text-sm text-emerald-600 dark:text-emerald-400'}>
              {mensagem.texto}
            </p>
          ) : null}
        </div>
      </div>
    </CardPadrao>
  )
}
