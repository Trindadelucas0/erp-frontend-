/**
 * Regras de salário, comissão e cálculo do contracheque.
 *
 * Valores legais (salário mínimo e faixas do INSS) ficam em ConfigFolha e são
 * editáveis na tela Salários — mudam todo ano e precisam ser conferidos.
 * IRRF não é calculado automaticamente: entra como desconto manual se houver.
 */
import type { ApuracaoMes } from './ponto'

export type FaixaInss = { ate: number | null; aliquota: number }

export type ConfigFolha = {
  salarioMinimo: number
  tabelaInss: FaixaInss[]
  /** Divisor da hora para extras/débitos (220h para 44h semanais). */
  divisorHora: number
  adicionalHoraExtra: number
}

/** Referência 2025 — confira os valores vigentes antes de fechar a folha. */
export const CONFIG_FOLHA_PADRAO: ConfigFolha = {
  salarioMinimo: 1518,
  tabelaInss: [
    { ate: 1518, aliquota: 7.5 },
    { ate: 2793.88, aliquota: 9 },
    { ate: 4190.83, aliquota: 12 },
    { ate: 8157.41, aliquota: 14 },
  ],
  divisorHora: 220,
  adicionalHoraExtra: 50,
}

export type TipoBaseSalario = 'minimo' | 'fixo'

export type AdicionalFixo = { descricao: string; valor: number }

export type RegraSalario = {
  id: string
  nome: string
  cargoId: string | null
  base: TipoBaseSalario
  valorFixo: number | null
  regraComissaoId: string | null
  valeAlimentacaoDia: number | null
  adicionais: AdicionalFixo[]
  ativo?: boolean
}

export type FaixaComissao = { ate: number | null; percentual: number }

export type RegraComissao = {
  id: string
  nome: string
  tipo: 'percentual' | 'faixas'
  percentual: number | null
  /** Faixas progressivas por valor vendido no mês: cada faixa paga o seu % sobre a parte dela. */
  faixas: FaixaComissao[]
  ativo?: boolean
}

export const arredondar = (v: number) => Math.round(v * 100) / 100

export function formatarMoeda(valor: number | null | undefined): string {
  return (valor ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/** "1.234,56" / "1234,5" / "R$ 10" → número; vazio → null; inválido → NaN. */
export function interpretarValor(texto: string): number | null {
  const limpo = String(texto ?? '').replace(/R\$\s*/i, '').replace(/\s/g, '')
  if (!limpo) return null
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$|^\d+(\.\d{1,2})?$/.test(limpo)) return NaN
  if (/^\d+\.\d{1,2}$/.test(limpo)) return Number(limpo)
  return Number(limpo.replace(/\./g, '').replace(',', '.'))
}

export function formatarValor(valor: number | null | undefined): string {
  if (valor == null || Number.isNaN(valor)) return ''
  return valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** INSS progressivo: cada faixa paga a sua alíquota sobre a parte do salário dentro dela. */
export function calcularInss(base: number, tabela: FaixaInss[]): number {
  let anterior = 0
  let total = 0
  for (const faixa of tabela) {
    const limite = faixa.ate ?? Infinity
    if (base <= anterior) break
    const parte = Math.min(base, limite) - anterior
    total += parte * (faixa.aliquota / 100)
    anterior = limite
  }
  return arredondar(total)
}

export function calcularComissao(regra: RegraComissao | null | undefined, vendas: number): number {
  if (!regra || vendas <= 0) return 0
  if (regra.tipo === 'percentual') return arredondar(vendas * ((regra.percentual ?? 0) / 100))
  let anterior = 0
  let total = 0
  for (const f of regra.faixas) {
    const limite = f.ate ?? Infinity
    if (vendas <= anterior) break
    total += (Math.min(vendas, limite) - anterior) * (f.percentual / 100)
    anterior = limite
  }
  return arredondar(total)
}

export function descreverRegraComissao(r: RegraComissao): string {
  if (r.tipo === 'percentual') return `${(r.percentual ?? 0).toLocaleString('pt-BR')}% sobre o vendido`
  return r.faixas
    .map((f, i) => {
      const de = i === 0 ? 0 : r.faixas[i - 1].ate ?? 0
      return f.ate == null
        ? `acima de ${formatarMoeda(de)}: ${f.percentual}%`
        : `até ${formatarMoeda(f.ate)}: ${f.percentual}%`
    })
    .join(' · ')
}

export function descreverRegraSalario(
  r: RegraSalario,
  config: Pick<ConfigFolha, 'salarioMinimo'>,
  comissoes: RegraComissao[]
): string {
  const partes = [r.base === 'minimo' ? `Mínimo (${formatarMoeda(config.salarioMinimo)})` : formatarMoeda(r.valorFixo)]
  const comissao = comissoes.find((c) => c.id === r.regraComissaoId)
  if (comissao) partes.push(`Comissão ${comissao.nome}`)
  if (r.valeAlimentacaoDia) partes.push(`V.A. ${formatarMoeda(r.valeAlimentacaoDia)}/dia`)
  for (const a of r.adicionais) partes.push(`${a.descricao} ${formatarMoeda(a.valor)}`)
  return partes.join(' + ')
}

export function validarRegraSalario(r: Omit<RegraSalario, 'id'>): Record<string, string> {
  const e: Record<string, string> = {}
  if (!r.nome.trim()) e.nome = 'Dê um nome à regra.'
  if (r.base === 'fixo' && !(Number(r.valorFixo) > 0)) e.valorFixo = 'Informe o salário fixo.'
  if (r.valeAlimentacaoDia != null && (Number.isNaN(r.valeAlimentacaoDia) || r.valeAlimentacaoDia < 0)) {
    e.valeAlimentacaoDia = 'Valor do V.A. inválido.'
  }
  if (r.adicionais.some((a) => !a.descricao.trim() || !(a.valor > 0))) e.adicionais = 'Cada adicional precisa de descrição e valor.'
  return e
}

export function validarRegraComissao(r: Omit<RegraComissao, 'id'>): Record<string, string> {
  const e: Record<string, string> = {}
  if (!r.nome.trim()) e.nome = 'Dê um nome à regra de comissão.'
  if (r.tipo === 'percentual') {
    if (!(Number(r.percentual) > 0) || Number(r.percentual) > 100) e.percentual = 'Percentual entre 0 e 100.'
  } else {
    if (!r.faixas.length) e.faixas = 'Inclua pelo menos uma faixa.'
    else if (r.faixas.some((f) => !(f.percentual >= 0) || f.percentual > 100)) e.faixas = 'Percentual das faixas entre 0 e 100.'
    else if (r.faixas.slice(0, -1).some((f) => f.ate == null)) e.faixas = 'Só a última faixa pode ficar sem limite.'
    else if (r.faixas.some((f, i) => i > 0 && f.ate != null && f.ate <= (r.faixas[i - 1].ate ?? 0))) {
      e.faixas = 'Os limites das faixas precisam ser crescentes.'
    }
  }
  return e
}

// ─── Contracheque ────────────────────────────────────────────────────────────

export type LinhaContracheque = { codigo: string; descricao: string; referencia: string; valor: number }

export type Contracheque = {
  id: string
  competencia: string
  funcionarioId: string
  funcionarioNome: string
  cargo: string
  regraSalarioId: string | null
  proventos: LinhaContracheque[]
  descontos: LinhaContracheque[]
  totalProventos: number
  totalDescontos: number
  liquido: number
  baseInss: number
  baseComissao: number
  status: 'rascunho' | 'fechado'
  avisos: string[]
  geradoEm?: string
}

export type EntradaContracheque = {
  competencia: string
  funcionario: {
    id: string
    nome: string
    cargo?: string | null
    salario?: number | null
    dataAdmissao?: string | null
    dataDesligamento?: string | null
  }
  regra: RegraSalario | null
  comissao: RegraComissao | null
  config: ConfigFolha
  apuracao: ApuracaoMes | null
  /** Valor vendido no mês (base da comissão). */
  baseComissao: number
}

function diasNoMes(competencia: string) {
  const [a, m] = competencia.split('-').map(Number)
  return new Date(Date.UTC(a, m, 0)).getUTCDate()
}

/** Dias de contrato dentro da competência (mês comercial de 30 dias). */
export function diasDeContratoNoMes(competencia: string, admissao?: string | null, desligamento?: string | null): number {
  const total = diasNoMes(competencia)
  const inicio = admissao && admissao.slice(0, 7) === competencia ? Number(admissao.slice(8, 10)) : 1
  const fim = desligamento && desligamento.slice(0, 7) === competencia ? Number(desligamento.slice(8, 10)) : total
  if (admissao && admissao.slice(0, 7) > competencia) return 0
  if (desligamento && desligamento.slice(0, 7) < competencia) return 0
  const dias = Math.max(0, fim - inicio + 1)
  return dias >= total ? 30 : Math.min(30, dias)
}

export function calcularContracheque(e: EntradaContracheque): Omit<Contracheque, 'id' | 'status' | 'geradoEm'> {
  const avisos: string[] = []
  const proventos: LinhaContracheque[] = []
  const descontos: LinhaContracheque[] = []
  const { config, regra, apuracao } = e

  const salarioContratual =
    e.funcionario.salario != null && e.funcionario.salario > 0
      ? e.funcionario.salario
      : regra
        ? regra.base === 'minimo'
          ? config.salarioMinimo
          : regra.valorFixo ?? 0
        : 0
  if (!salarioContratual) avisos.push('Sem salário: cadastre o salário do funcionário ou uma regra para o cargo.')
  if (!regra) avisos.push('Nenhuma regra de salário para o cargo — usado só o salário do cadastro.')
  if (!apuracao) avisos.push('Funcionário sem jornada: faltas, extras e V.A. não foram calculados.')

  const dias = diasDeContratoNoMes(e.competencia, e.funcionario.dataAdmissao, e.funcionario.dataDesligamento)
  const salarioMes = arredondar((salarioContratual / 30) * dias)
  proventos.push({ codigo: '001', descricao: 'Salário base', referencia: `${dias} dias`, valor: salarioMes })

  const valorHora = salarioContratual / (config.divisorHora || 220)

  if (apuracao && apuracao.extras > 0) {
    const horas = apuracao.extras / 60
    proventos.push({
      codigo: '010',
      descricao: `Horas extras ${config.adicionalHoraExtra}%`,
      referencia: `${horas.toFixed(2).replace('.', ',')} h`,
      valor: arredondar(horas * valorHora * (1 + config.adicionalHoraExtra / 100)),
    })
  }

  const comissao = calcularComissao(e.comissao, e.baseComissao)
  if (e.comissao) {
    proventos.push({
      codigo: '020',
      descricao: `Comissão (${e.comissao.nome})`,
      referencia: formatarMoeda(e.baseComissao),
      valor: comissao,
    })
  }

  for (const [i, a] of (regra?.adicionais ?? []).entries()) {
    proventos.push({ codigo: `03${i}`, descricao: a.descricao, referencia: '', valor: arredondar((a.valor / 30) * dias) })
  }

  if (apuracao && apuracao.faltas > 0) {
    descontos.push({
      codigo: '101',
      descricao: 'Faltas',
      referencia: `${apuracao.faltas} dia${apuracao.faltas > 1 ? 's' : ''}`,
      valor: arredondar((salarioContratual / 30) * apuracao.faltas),
    })
  }
  if (apuracao && apuracao.debito > 0) {
    const horas = apuracao.debito / 60
    descontos.push({
      codigo: '102',
      descricao: 'Atrasos e saídas antecipadas',
      referencia: `${horas.toFixed(2).replace('.', ',')} h`,
      valor: arredondar(horas * valorHora),
    })
  }

  const somaProventosSalariais = proventos.reduce((s, p) => s + p.valor, 0)
  const somaDescontosSalariais = descontos.reduce((s, d) => s + d.valor, 0)
  const baseInss = arredondar(Math.max(0, somaProventosSalariais - somaDescontosSalariais))
  const inss = calcularInss(baseInss, config.tabelaInss)
  if (inss > 0) descontos.push({ codigo: '110', descricao: 'INSS', referencia: formatarMoeda(baseInss), valor: inss })

  // V.A. não integra a base do INSS (benefício), entra depois do cálculo.
  if (regra?.valeAlimentacaoDia && apuracao) {
    proventos.push({
      codigo: '040',
      descricao: 'Vale-alimentação',
      referencia: `${apuracao.diasTrabalhados} dias × ${formatarMoeda(regra.valeAlimentacaoDia)}`,
      valor: arredondar(apuracao.diasTrabalhados * regra.valeAlimentacaoDia),
    })
  }

  const totalProventos = arredondar(proventos.reduce((s, p) => s + p.valor, 0))
  const totalDescontos = arredondar(descontos.reduce((s, d) => s + d.valor, 0))
  return {
    competencia: e.competencia,
    funcionarioId: e.funcionario.id,
    funcionarioNome: e.funcionario.nome,
    cargo: e.funcionario.cargo ?? '',
    regraSalarioId: regra?.id ?? null,
    proventos,
    descontos,
    totalProventos,
    totalDescontos,
    liquido: arredondar(totalProventos - totalDescontos),
    baseInss,
    baseComissao: e.baseComissao,
    avisos,
  }
}

export function validarConfigFolha(c: ConfigFolha): string {
  if (!(c.salarioMinimo > 0)) return 'Informe o salário mínimo.'
  if (!c.tabelaInss.length) return 'Inclua as faixas do INSS.'
  if (c.tabelaInss.some((f) => !(f.aliquota >= 0) || f.aliquota > 100)) return 'Alíquotas do INSS entre 0 e 100.'
  if (c.tabelaInss.some((f, i) => i > 0 && (f.ate ?? Infinity) <= (c.tabelaInss[i - 1].ate ?? 0))) {
    return 'Os limites das faixas do INSS precisam ser crescentes.'
  }
  return ''
}
