/**
 * Contratação: dados e documentos de admissão. Ao concluir, gera o funcionário.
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
