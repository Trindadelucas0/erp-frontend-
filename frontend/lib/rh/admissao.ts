/**
 * Contratação: dados e documentos de admissão. Ao concluir, gera o funcionário.
 * Os dados pessoais seguem o que o eSocial exige no evento S-2200 (admissão), que
 * deve ser enviado até o dia anterior ao início do trabalho.
 */
import { normalizarCpf, validarCpf } from '../documentos'
import { interpretarContratoExperiencia } from '../funcionarios'

export type DocumentoAdmissao = { chave: string; nome: string; obrigatorio: boolean; entregue: boolean; observacao?: string }

export const DOCUMENTOS_ADMISSAO: readonly Omit<DocumentoAdmissao, 'entregue'>[] = [
  { chave: 'rg_cpf', nome: 'RG e CPF', obrigatorio: true },
  { chave: 'ctps', nome: 'Carteira de Trabalho (CTPS digital)', obrigatorio: true },
  { chave: 'pis', nome: 'Número do PIS/NIS', obrigatorio: true },
  { chave: 'residencia', nome: 'Comprovante de residência', obrigatorio: true },
  { chave: 'aso', nome: 'Exame admissional (ASO)', obrigatorio: true },
  { chave: 'titulo', nome: 'Título de eleitor', obrigatorio: false },
  { chave: 'reservista', nome: 'Certificado de reservista', obrigatorio: false },
  { chave: 'escolaridade', nome: 'Comprovante de escolaridade', obrigatorio: false },
  { chave: 'certidao', nome: 'Certidão de nascimento ou casamento', obrigatorio: false },
  { chave: 'dependentes', nome: 'Documentos dos dependentes', obrigatorio: false },
  { chave: 'banco', nome: 'Dados bancários para pagamento', obrigatorio: false },
  { chave: 'foto', nome: 'Foto 3x4', obrigatorio: false },
]

export const SEXOS = [
  { valor: 'F', rotulo: 'Feminino' },
  { valor: 'M', rotulo: 'Masculino' },
] as const

export const RACAS_COR = [
  { valor: 'branca', rotulo: 'Branca' },
  { valor: 'preta', rotulo: 'Preta' },
  { valor: 'parda', rotulo: 'Parda' },
  { valor: 'amarela', rotulo: 'Amarela' },
  { valor: 'indigena', rotulo: 'Indígena' },
  { valor: 'nao_informado', rotulo: 'Não informado' },
] as const

export const ESTADOS_CIVIS = [
  { valor: 'solteiro', rotulo: 'Solteiro(a)' },
  { valor: 'casado', rotulo: 'Casado(a)' },
  { valor: 'divorciado', rotulo: 'Divorciado(a)' },
  { valor: 'separado', rotulo: 'Separado(a)' },
  { valor: 'viuvo', rotulo: 'Viúvo(a)' },
] as const

export const GRAUS_INSTRUCAO = [
  { valor: '01', rotulo: 'Analfabeto' },
  { valor: '02', rotulo: 'Até o 5º ano incompleto' },
  { valor: '03', rotulo: '5º ano completo' },
  { valor: '04', rotulo: 'Do 6º ao 9º ano incompleto' },
  { valor: '05', rotulo: 'Fundamental completo' },
  { valor: '06', rotulo: 'Médio incompleto' },
  { valor: '07', rotulo: 'Médio completo' },
  { valor: '08', rotulo: 'Superior incompleto' },
  { valor: '09', rotulo: 'Superior completo' },
  { valor: '10', rotulo: 'Pós-graduação' },
  { valor: '11', rotulo: 'Mestrado' },
  { valor: '12', rotulo: 'Doutorado' },
] as const

/** PIS/PASEP/NIS: 11 dígitos com dígito verificador. */
export function validarPis(texto: string): boolean {
  const d = String(texto ?? '').replace(/\D/g, '')
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false
  const pesos = [3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
  const soma = pesos.reduce((s, p, i) => s + p * Number(d[i]), 0)
  const resto = 11 - (soma % 11)
  return (resto >= 10 ? 0 : resto) === Number(d[10])
}

/** Idade completa em anos numa data. */
export function idadeEm(nascimento: string, data: string): number {
  const [an, mn, dn] = nascimento.split('-').map(Number)
  const [a, m, d] = data.split('-').map(Number)
  return a - an - (m < mn || (m === mn && d < dn) ? 1 : 0)
}
export type StatusAdmissao = 'em_andamento' | 'concluida' | 'cancelada'

export const ROTULO_STATUS_ADMISSAO: Record<StatusAdmissao, string> = {
  em_andamento: 'Em andamento',
  concluida: 'Concluída',
  cancelada: 'Cancelada',
}

export type Admissao = {
  id: string
  status: StatusAdmissao
  cpf: string
  nome: string
  rg: string
  dataNascimento: string
  sexo: string
  racaCor: string
  estadoCivil: string
  grauInstrucao: string
  nacionalidade: string
  pis: string
  telefone: string
  email: string
  cep: string
  logradouro: string
  numero: string
  bairro: string
  cidade: string
  estado: string
  cargoId: string
  jornadaId: string
  empresaIds: string[]
  dataAdmissao: string
  contratoExperiencia: string
  salario: number | null
  /** Dependentes para o IRRF. */
  dependentesIrrf: number
  /** Optou pelo vale-transporte (desconto de até 6% do salário). */
  optaValeTransporte: boolean
  documentos: DocumentoAdmissao[]
  observacoes: string
  funcionarioId?: string | null
  concluidaEm?: string | null
}

export function novaAdmissao(): Omit<Admissao, 'id'> {
  return {
    status: 'em_andamento',
    cpf: '',
    nome: '',
    rg: '',
    dataNascimento: '',
    sexo: '',
    racaCor: '',
    estadoCivil: '',
    grauInstrucao: '',
    nacionalidade: 'Brasileira',
    pis: '',
    telefone: '',
    email: '',
    cep: '',
    logradouro: '',
    numero: '',
    bairro: '',
    cidade: '',
    estado: '',
    cargoId: '',
    jornadaId: '',
    empresaIds: [],
    dataAdmissao: '',
    contratoExperiencia: '45/45',
    salario: null,
    dependentesIrrf: 0,
    optaValeTransporte: false,
    documentos: DOCUMENTOS_ADMISSAO.map((d) => ({ ...d, entregue: false })),
    observacoes: '',
  }
}

/** O que falta para concluir a admissão. Vazio = pode concluir. */
export function pendenciasDaAdmissao(a: Omit<Admissao, 'id'>): string[] {
  const p: string[] = []
  const cpf = normalizarCpf(a.cpf)
  if (!cpf || !validarCpf(cpf)) p.push('CPF válido')
  if (!a.nome.trim()) p.push('Nome')
  if (!a.dataNascimento) p.push('Data de nascimento')
  if (!a.sexo) p.push('Sexo')
  if (!a.racaCor) p.push('Raça/cor')
  if (!a.estadoCivil) p.push('Estado civil')
  if (!a.grauInstrucao) p.push('Grau de instrução')
  if (a.pis && !validarPis(a.pis)) p.push('PIS/NIS válido (confira os dígitos)')
  if (a.dataNascimento && a.dataAdmissao && idadeEm(a.dataNascimento, a.dataAdmissao) < 16) {
    p.push('Idade mínima de 16 anos na admissão (14 só como aprendiz) — CF art. 7º, XXXIII')
  }
  if (!Number.isInteger(Number(a.dependentesIrrf ?? 0)) || Number(a.dependentesIrrf ?? 0) < 0) p.push('Número de dependentes válido')
  if (!a.cargoId) p.push('Cargo')
  if (!a.jornadaId) p.push('Jornada')
  if (!a.empresaIds.length) p.push('Empresa')
  if (!a.dataAdmissao) p.push('Data de admissão')
  if (interpretarContratoExperiencia(a.contratoExperiencia).erro) p.push('Contrato de experiência válido')
  for (const d of a.documentos) if (d.obrigatorio && !d.entregue) p.push(`Documento: ${d.nome}`)
  return p
}

export function progressoDocumentos(a: Pick<Admissao, 'documentos'>) {
  const obrigatorios = a.documentos.filter((d) => d.obrigatorio)
  return {
    entregues: a.documentos.filter((d) => d.entregue).length,
    total: a.documentos.length,
    obrigatoriosEntregues: obrigatorios.filter((d) => d.entregue).length,
    obrigatorios: obrigatorios.length,
  }
}
