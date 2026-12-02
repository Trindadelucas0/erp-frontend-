'use client'

/**
 * Pessoas › Contra cheques — gera os contracheques do mês com base no ponto
 * (faltas, atrasos, extras, dias trabalhados) e na regra de salário de cada cargo.
 */
import { useEffect, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Modal } from '@/components/ui/modal'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import {
  Aviso,
  LinhaVazia,
  LinhasCarregando,
  SeletorCompetencia,
  Th,
  competenciaAtual,
  mensagemDeErroApi,
  nomeCompetencia,
  useColecao,
} from '@/components/pessoas/comum'
import { formatarMoeda, formatarValor, interpretarValor, regraDoCargo, type Contracheque, type RegraComissao, type RegraSalario } from '@/lib/rh/folha'
import type { Funcionario } from '@/lib/funcionarios'

function mesAnterior(c: string) {
  const [a, m] = c.split('-').map(Number)
  const d = new Date(Date.UTC(a, m - 2, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

function ConteudoContracheques() {
  const [competencia, setCompetencia] = useState(mesAnterior(competenciaAtual()))
  const contracheques = useColecao<Contracheque>(`/contracheques?competencia=${competencia}`, 'contracheques')
  const funcionarios = useColecao<Funcionario>('/funcionarios', 'funcionarios')
  const regras = useColecao<RegraSalario>('/regras-salario', 'regras')
  const comissoes = useColecao<RegraComissao>('/regras-comissao', 'regras')
  const [bases, setBases] = useState<Record<string, string>>({})
  const [gerando, setGerando] = useState(false)
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const [abertoId, setAbertoId] = useState<string | null>(null)
  const [alterando, setAlterando] = useState(false)

  const comComissao = useMemo(
    () =>
      funcionarios.itens
        .filter((f) => !f.dataDesligamento || f.dataDesligamento >= `${competencia}-01`)
        .map((f) => {
          const regra = regraDoCargo(regras.itens, f.cargoId)
          const comissao = comissoes.itens.find((c) => c.id === regra?.regraComissaoId)
          return comissao ? { f, comissao } : null
        })
        .filter((x): x is { f: Funcionario; comissao: RegraComissao } => !!x),
    [funcionarios.itens, regras.itens, comissoes.itens, competencia]
  )

  useEffect(() => {
    const inicial: Record<string, string> = {}
    for (const c of contracheques.itens) if (c.baseComissao) inicial[c.funcionarioId] = formatarValor(c.baseComissao)
    setBases(inicial)
  }, [contracheques.itens])

  const totais = contracheques.itens.reduce(
    (t, c) => ({ proventos: t.proventos + c.totalProventos, descontos: t.descontos + c.totalDescontos, liquido: t.liquido + c.liquido }),
    { proventos: 0, descontos: 0, liquido: 0 }
  )
  const fechados = contracheques.itens.filter((c) => c.status === 'fechado').length

  async function gerar() {
    const basesComissao: Record<string, number> = {}
    for (const { f } of comComissao) {
      const v = interpretarValor(bases[f.id] ?? '')
      if (v != null && Number.isNaN(v)) return setMensagem({ tipo: 'erro', texto: `Valor vendido de ${f.nome} inválido. Ex.: 45.000,00` })
      basesComissao[f.id] = v ?? 0
    }
    setGerando(true)
    try {
      const { data } = await clienteHttp.post<{ total: number }>('/contracheques/gerar', { competencia, basesComissao })
      setMensagem({
        tipo: 'sucesso',
        texto: `${data.total} contracheque(s) de ${nomeCompetencia(competencia)} gerado(s).${fechados ? ` ${fechados} fechado(s) foram mantidos sem alteração.` : ''}`,
      })
      await contracheques.recarregar()
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível gerar os contracheques.') })
    } finally {
      setGerando(false)
    }
  }

  async function alterarStatus(c: Contracheque, acao: 'fechar' | 'reabrir') {
    setAlterando(true)
    try {
      await clienteHttp.post(`/contracheques/${c.id}/${acao}`)
      await contracheques.recarregar()
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível alterar o contracheque.') })
    } finally {
      setAlterando(false)
    }
  }

  const aberto = contracheques.itens.find((c) => c.id === abertoId)
  const ordenados = [...contracheques.itens].sort((a, b) => a.funcionarioNome.localeCompare(b.funcionarioNome, 'pt-BR'))

  return (
    <div className="space-y-4">
      {mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}

      <CardPadrao
        titulo={`Contra cheques — ${nomeCompetencia(competencia)}`}
        descricao="Calculados pelo ponto do mês e pela regra de salário do cargo. Gere de novo quando o ponto mudar; contracheques fechados não são recalculados."
        acoes={<SeletorCompetencia valor={competencia} aoMudar={setCompetencia} rotulo="Competência" />}
      >
        <div className="mb-4 space-y-3 rounded-md border border-border p-3">
          <p className="text-sm font-semibold">1. Vendas do mês (base da comissão)</p>
          {comComissao.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum funcionário com comissão (defina em Pessoas › Salários).</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {comComissao.map(({ f, comissao }) => (
                <div key={f.id} className="space-y-1.5">
                  <label htmlFor={`vendas-${f.id}`} className="text-sm font-medium">
                    {f.nome} <span className="font-normal text-muted-foreground">({comissao.nome})</span>
                  </label>
                  <input id={`vendas-${f.id}`} name={`vendas-${f.id}`} inputMode="decimal" placeholder="Valor vendido no mês, ex.: 45.000,00" value={bases[f.id] ?? ''}
                    onChange={(e) => setBases((b) => ({ ...b, [f.id]: e.target.value }))} className={classesCampo} />
                </div>
              ))}
            </div>
          )}
          <p className="text-sm font-semibold">2. Gerar</p>
          <BotaoPrimario type="button" onClick={gerar} disabled={gerando}>
            {gerando ? 'Calculando...' : contracheques.itens.length ? `Recalcular contracheques de ${nomeCompetencia(competencia)}` : `Gerar contracheques de ${nomeCompetencia(competencia)}`}
          </BotaoPrimario>
        </div>

        {contracheques.erro && <Aviso tipo="erro" className="mb-3">{contracheques.erro}</Aviso>}
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <Th>Funcionário</Th>
                <Th>Cargo</Th>
                <Th className="text-right">Proventos</Th>
                <Th className="text-right">Descontos</Th>
                <Th className="text-right">Líquido</Th>
                <Th>Situação</Th>
              </tr>
            </thead>
            <tbody>
              {contracheques.carregando && <LinhasCarregando colunas={6} />}
              {!contracheques.carregando && !ordenados.length && (
                <LinhaVazia colunas={6}>Nenhum contracheque de {nomeCompetencia(competencia)}. Clique em “Gerar contracheques”.</LinhaVazia>
              )}
              {ordenados.map((c) => (
                <LinhaTabelaClicavel key={c.id} aoClicar={() => setAbertoId(c.id)} ariaLabel={`Abrir contracheque de ${c.funcionarioNome}`}>
                  <td className="px-2 py-2 font-medium">
                    {c.funcionarioNome}
                    {c.avisos.length > 0 && <span className="ml-2 text-xs text-amber-700">⚠ {c.avisos.length} aviso(s)</span>}
                  </td>
                  <td className="px-2 py-2 text-muted-foreground">{c.cargo || '—'}</td>
                  <td className="px-2 py-2 text-right">{formatarMoeda(c.totalProventos)}</td>
                  <td className="px-2 py-2 text-right text-destructive">{formatarMoeda(c.totalDescontos)}</td>
                  <td className="px-2 py-2 text-right font-semibold">{formatarMoeda(c.liquido)}</td>
                  <td className="px-2 py-2">
                    <BadgeStatus variante={c.status === 'fechado' ? 'sucesso' : 'pendente'}>{c.status === 'fechado' ? 'Fechado' : 'Rascunho'}</BadgeStatus>
                  </td>
                </LinhaTabelaClicavel>
              ))}
            </tbody>
            {ordenados.length > 0 && (
              <tfoot>
                <tr className="border-t border-border bg-muted/30 font-semibold">
                  <td className="px-2 py-2" colSpan={2}>Total da folha ({ordenados.length})</td>
                  <td className="px-2 py-2 text-right">{formatarMoeda(totais.proventos)}</td>
                  <td className="px-2 py-2 text-right text-destructive">{formatarMoeda(totais.descontos)}</td>
                  <td className="px-2 py-2 text-right">{formatarMoeda(totais.liquido)}</td>
                  <td className="px-2 py-2 text-xs font-normal text-muted-foreground">{fechados} fechado(s)</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </CardPadrao>

      <Modal
        aberto={!!aberto}
        aoFechar={() => setAbertoId(null)}
        titulo={aberto ? `Contracheque — ${aberto.funcionarioNome} — ${nomeCompetencia(aberto.competencia)}` : ''}
        largura="3xl"
        rodape={
          aberto && (
            <>
              <Button type="button" variant="outline" className="mr-auto" onClick={() => window.print()}>Imprimir</Button>
              <Button type="button" variant="outline" onClick={() => setAbertoId(null)}>Fechar janela</Button>
              {aberto.status === 'fechado' ? (
                <Button type="button" variant="outline" onClick={() => alterarStatus(aberto, 'reabrir')} disabled={alterando}>Reabrir para recalcular</Button>
              ) : (
                <BotaoPrimario type="button" onClick={() => alterarStatus(aberto, 'fechar')} disabled={alterando}>Fechar contracheque</BotaoPrimario>
              )}
            </>
          )
        }
      >
        {aberto && (
          <div className="space-y-4">
            {aberto.avisos.map((a) => (
              <Aviso key={a} tipo="alerta">{a}</Aviso>
            ))}
            <p className="text-sm text-muted-foreground">
              Cargo: {aberto.cargo || '—'} · Base INSS: {formatarMoeda(aberto.baseInss)}
              {aberto.baseIrrf != null ? ` · Base IRRF: ${formatarMoeda(aberto.baseIrrf)}` : ''}
              {aberto.fgts != null ? ` · FGTS do mês (${formatarMoeda(aberto.baseFgts)}): ${formatarMoeda(aberto.fgts)}` : ''}
              {aberto.baseComissao ? ` · Vendas: ${formatarMoeda(aberto.baseComissao)}` : ''}
            </p>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <Th>Cód.</Th>
                  <Th>Descrição</Th>
                  <Th>Referência</Th>
                  <Th className="text-right">Proventos</Th>
                  <Th className="text-right">Descontos</Th>
                </tr>
              </thead>
              <tbody>
                {aberto.proventos.map((l) => (
                  <tr key={`p-${l.codigo}-${l.descricao}`} className="border-b border-border">
                    <td className="px-2 py-1.5 font-mono text-xs">{l.codigo}</td>
                    <td className="px-2 py-1.5">{l.descricao}</td>
                    <td className="px-2 py-1.5 text-muted-foreground">{l.referencia}</td>
                    <td className="px-2 py-1.5 text-right">{formatarMoeda(l.valor)}</td>
                    <td className="px-2 py-1.5" />
                  </tr>
                ))}
                {aberto.descontos.map((l) => (
                  <tr key={`d-${l.codigo}-${l.descricao}`} className="border-b border-border">
                    <td className="px-2 py-1.5 font-mono text-xs">{l.codigo}</td>
                    <td className="px-2 py-1.5">{l.descricao}</td>
                    <td className="px-2 py-1.5 text-muted-foreground">{l.referencia}</td>
                    <td className="px-2 py-1.5" />
                    <td className="px-2 py-1.5 text-right text-destructive">{formatarMoeda(l.valor)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td className="px-2 py-2" colSpan={3}>Totais</td>
                  <td className="px-2 py-2 text-right">{formatarMoeda(aberto.totalProventos)}</td>
                  <td className="px-2 py-2 text-right text-destructive">{formatarMoeda(aberto.totalDescontos)}</td>
                </tr>
                <tr className="text-base font-bold">
                  <td className="px-2 py-2" colSpan={3}>Valor líquido a receber</td>
                  <td className={cn('px-2 py-2 text-right')} colSpan={2}>{formatarMoeda(aberto.liquido)}</td>
                </tr>
              </tfoot>
            </table>
            <p className="text-xs text-muted-foreground">
              Calculado pela CLT: extras 50%/100%, adicional noturno, DSR sobre variáveis, perda do DSR por falta, insalubridade ou
              periculosidade, INSS, IRRF (com redutor da Lei 15.270/2025) e vale-transporte. O FGTS é depositado pela empresa e não sai
              do salário. Feriados, pensão alimentícia, 13º e rescisão não entram — confira antes de pagar (pagamento até o 5º dia útil, art. 459).
            </p>
          </div>
        )}
      </Modal>
    </div>
  )
}

export default function PaginaContracheques() {
  return (
    <ProtegerRota chaveDaPagina="contra-cheques">
      <ConteudoContracheques />
    </ProtegerRota>
  )
}
