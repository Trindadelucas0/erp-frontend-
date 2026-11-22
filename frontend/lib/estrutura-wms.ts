import {
  mascaraParteEnderecoWms,
  normalizarParteEnderecoWms,
  REGRAS_ENDERECO_WMS,
  type ParteEnderecoWms,
} from './endereco-wms'

/** Níveis da árvore. O apartamento é a folha (fica em /enderecos-wms). */
export const NIVEIS_ESTRUTURA_WMS = ['departamento', 'rua', 'predio', 'nivel'] as const
export type NivelEstruturaWms = (typeof NIVEIS_ESTRUTURA_WMS)[number]

export type ItemEstruturaWms = {
  id: string
  nivel: NivelEstruturaWms | string
  codigo: string
  nome: string
  parentId?: string | null
  sequencia?: number
  status?: string
  ativo: boolean
  qtdApartamentos?: number
  filhos?: ItemEstruturaWms[]
}

export const ROTULOS_NIVEL_ESTRUTURA_WMS: Record<NivelEstruturaWms, string> = {
  departamento: 'Departamento',
  rua: 'Rua',
  predio: 'Prédio',
  nivel: 'Nível',
}

export const FILHO_NIVEL: Record<NivelEstruturaWms, NivelEstruturaWms | 'apartamento' | null> = {
  departamento: 'rua',
  rua: 'predio',
  predio: 'nivel',
  nivel: 'apartamento',
}

export const ROTULO_NOVO_FILHO: Record<string, string> = {
  departamento: 'Nova rua',
  rua: 'Novo prédio',
  predio: 'Novo nível',
  nivel: 'Novo apartamento',
}

export type ModoCadastroWms = 'um' | 'varios'

export type FormGerarWms = {
  modo: ModoCadastroWms
  novoDepartamento: boolean
  departamentoId: string
  departamentoCodigo: string
  departamentoNome: string
  ruaId: string
  ruaInicio: string
  ruaFim: string
  predioInicio: string
  predioFim: string
  nivelInicio: string
  nivelFim: string
  apartamentoInicio: string
  apartamentoFim: string
  tipoPadrao: string
}

export const FORM_GERAR_WMS_VAZIO: FormGerarWms = {
  modo: 'um',
  novoDepartamento: false,
  departamentoId: '',
  departamentoCodigo: '',
  departamentoNome: '',
  ruaId: '',
  ruaInicio: '1',
  ruaFim: '1',
  predioInicio: '1',
  predioFim: '1',
  nivelInicio: '0',
  nivelFim: '0',
  apartamentoInicio: '101',
  apartamentoFim: '101',
  tipoPadrao: 'CH',
}

function faixaModo(modo: ModoCadastroWms, inicio: string, fim: string) {
  return modo === 'um' ? { inicio, fim: inicio } : { inicio, fim }
}

export function corpoGerarEstruturaWms(form: FormGerarWms) {
  const rua = faixaModo(form.modo, form.ruaInicio, form.ruaFim)
  const predio = faixaModo(form.modo, form.predioInicio, form.predioFim)
  const nivel = faixaModo(form.modo, form.nivelInicio, form.nivelFim)
  const ap = faixaModo(form.modo, form.apartamentoInicio, form.apartamentoFim)
  return {
    departamentoId: form.novoDepartamento ? undefined : form.departamentoId || undefined,
    departamentoCodigo: form.novoDepartamento ? form.departamentoCodigo || undefined : undefined,
    departamentoNome: form.novoDepartamento ? form.departamentoNome || undefined : undefined,
    ruaId: form.ruaId || undefined,
    ruaInicio: form.ruaId ? undefined : rua.inicio,
    ruaFim: form.ruaId ? undefined : rua.fim,
    predioInicio: predio.inicio,
    predioFim: predio.fim,
    nivelInicio: nivel.inicio,
    nivelFim: nivel.fim,
    apartamentoInicio: ap.inicio,
    apartamentoFim: ap.fim,
    tipoPadrao: form.tipoPadrao,
  }
}

export function cadastroWmsProntoParaPreview(form: FormGerarWms) {
  const temDepartamento = form.novoDepartamento
    ? Boolean(form.departamentoCodigo.trim())
    : Boolean(form.departamentoId)
  if (!temDepartamento) return false
  const temRua = Boolean(form.ruaId || form.ruaInicio.trim())
  return Boolean(
    temRua && form.predioInicio.trim() && form.nivelInicio.trim() && form.apartamentoInicio.trim()
  )
}

/** Máscara de digitação do código de cada nível (inclui apartamento). */
export function mascaraCodigoNivelWms(nivel: string, valor: string): string {
  return mascaraParteEnderecoWms(nivel as ParteEnderecoWms, valor)
}

/** Código final do nível: zeros à esquerda no departamento (2) e apartamento (3). */
export function completarCodigoNivelWms(nivel: string, valor: string): string {
  return normalizarParteEnderecoWms(nivel as ParteEnderecoWms, valor)
}

export function dicaCodigoNivelWms(nivel: string): string {
  return REGRAS_ENDERECO_WMS[nivel as ParteEnderecoWms]?.dica ?? ''
}

export function achatarArvoreWms(
  nos: ItemEstruturaWms[],
  expandidos: Set<string>,
  profundidade = 0
): (ItemEstruturaWms & { profundidade: number; temFilhos: boolean })[] {
  const linhas: (ItemEstruturaWms & { profundidade: number; temFilhos: boolean })[] = []
  for (const no of nos) {
    const filhos = no.filhos ?? []
    const temFilhos = filhos.length > 0 || no.nivel === 'nivel'
    linhas.push({ ...no, profundidade, temFilhos })
    if (temFilhos && expandidos.has(no.id)) {
      linhas.push(...achatarArvoreWms(filhos, expandidos, profundidade + 1))
    }
  }
  return linhas
}

export function rotuloNivelEstruturaWms(nivel: string) {
  if (nivel === 'apartamento') return 'Apartamento'
  return ROTULOS_NIVEL_ESTRUTURA_WMS[nivel as NivelEstruturaWms] ?? nivel
}

export function cadeiaAteNo(nos: ItemEstruturaWms[], alvoId: string): ItemEstruturaWms[] {
  const ids = coletarIdsCaminho(nos, alvoId)
  if (!ids) return []
  const cadeia: ItemEstruturaWms[] = []
  let lista = nos
  for (const id of ids) {
    const item = lista.find((n) => n.id === id)
    if (!item) break
    cadeia.push(item)
    lista = item.filhos ?? []
  }
  return cadeia
}

export function formGerarAPartirDoNo(arvore: ItemEstruturaWms[], no: ItemEstruturaWms): FormGerarWms {
  const cadeia = cadeiaAteNo(arvore, no.id)
  const porNivel = new Map(cadeia.map((n) => [n.nivel, n]))
  const departamento = porNivel.get('departamento')
  const rua = porNivel.get('rua')
  const predio = porNivel.get('predio')
  const nivel = porNivel.get('nivel')
  return {
    ...FORM_GERAR_WMS_VAZIO,
    modo: 'varios',
    novoDepartamento: false,
    departamentoId: departamento?.id ?? '',
    ruaId: rua?.id ?? '',
    ruaInicio: rua?.codigo ?? FORM_GERAR_WMS_VAZIO.ruaInicio,
    ruaFim: rua?.codigo ?? FORM_GERAR_WMS_VAZIO.ruaFim,
    predioInicio: predio?.codigo ?? FORM_GERAR_WMS_VAZIO.predioInicio,
    predioFim: predio?.codigo ?? FORM_GERAR_WMS_VAZIO.predioFim,
    nivelInicio: nivel?.codigo ?? FORM_GERAR_WMS_VAZIO.nivelInicio,
    nivelFim: nivel?.codigo ?? FORM_GERAR_WMS_VAZIO.nivelFim,
  }
}

export function coletarIdsCaminho(nos: ItemEstruturaWms[], alvoId: string, prefixo: string[] = []): string[] | null {
  for (const no of nos) {
    const caminho = [...prefixo, no.id]
    if (no.id === alvoId) return caminho
    const filhos = no.filhos ?? []
    if (filhos.length) {
      const achou = coletarIdsCaminho(filhos, alvoId, caminho)
      if (achou) return achou
    }
  }
  return null
}
