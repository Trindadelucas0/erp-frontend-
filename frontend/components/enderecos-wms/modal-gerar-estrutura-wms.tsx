'use client'

import { FormEvent } from 'react'
import { Modal } from '@/components/ui/modal'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  EXEMPLO_ENDERECO_WMS,
  FORMATO_ENDERECO_WMS,
  REGRAS_ENDERECO_WMS,
  TIPOS_ENDERECO_WMS,
  type ParteEnderecoWms,
} from '@/lib/endereco-wms'
import {
  completarCodigoNivelWms,
  mascaraCodigoNivelWms,
  rotuloNivelEstruturaWms,
  type FormGerarWms,
  type ItemEstruturaWms,
  type NivelEstruturaWms,
} from '@/lib/estrutura-wms'
import { cn } from '@/lib/utils'

const ORDEM_NIVEL = ['departamento', 'rua', 'predio', 'nivel'] as const

function nivelTravado(origem: NivelEstruturaWms | null | undefined, campo: (typeof ORDEM_NIVEL)[number]) {
  if (!origem) return false
  return ORDEM_NIVEL.indexOf(campo) <= ORDEM_NIVEL.indexOf(origem)
}

type Props = {
  aberto: boolean
  form: FormGerarWms
  departamentos: ItemEstruturaWms[]
  ruas: ItemEstruturaWms[]
  total?: number
  exemplos?: string[]
  salvando: boolean
  erro: string
  origemNivel?: NivelEstruturaWms | null
  caminho?: string
  aoMudar: (form: FormGerarWms) => void
  aoFechar: () => void
  aoPreview: (e: FormEvent) => void
  aoConfirmar: () => void
}

function rotuloOpcao(item: ItemEstruturaWms) {
  return item.nome && item.nome !== item.codigo ? `${item.codigo} — ${item.nome}` : item.codigo
}

type CampoFaixa = 'rua' | 'predio' | 'nivel' | 'apartamento'

export function ModalGerarEstruturaWms({
  aberto,
  form,
  departamentos,
  ruas,
  total,
  exemplos,
  salvando,
  erro,
  origemNivel,
  caminho,
  aoMudar,
  aoFechar,
  aoPreview,
  aoConfirmar,
}: Props) {
  const um = form.modo === 'um'
  const travaDepartamento = nivelTravado(origemNivel, 'departamento')
  const travaRua = nivelTravado(origemNivel, 'rua')
  const travaPredio = nivelTravado(origemNivel, 'predio')
  const travaNivel = nivelTravado(origemNivel, 'nivel')
  const opcoesDepartamento = departamentos.map((d) => ({ value: d.id, label: rotuloOpcao(d) }))
  const opcoesRua = [
    { value: '', label: um ? 'Informar número da rua' : 'Gerar ruas da faixa' },
    ...ruas.map((r) => ({ value: r.id, label: `Rua ${r.codigo}` })),
  ]

  /** Campos de faixa: um campo no modo "um", inicial + final no modo "vários". */
  function camposFaixa(campo: CampoFaixa, travado: boolean) {
    const regra = REGRAS_ENDERECO_WMS[campo as ParteEnderecoWms]
    const chaveInicio = `${campo}Inicio` as const
    const chaveFim = `${campo}Fim` as const
    const plural: Record<CampoFaixa, string> = {
      rua: 'Ruas',
      predio: 'Prédios',
      nivel: 'Níveis',
      apartamento: 'Apartamentos',
    }
    const campoInput = (chave: typeof chaveInicio | typeof chaveFim, rotulo: string) => (
      <InputPadrao
        key={chave}
        rotulo={rotulo}
        inputMode="numeric"
        value={form[chave]}
        onChange={(e) => aoMudar({ ...form, [chave]: mascaraCodigoNivelWms(campo, e.target.value) })}
        onBlur={() => aoMudar({ ...form, [chave]: completarCodigoNivelWms(campo, form[chave]) })}
        disabled={salvando || travado}
        className="font-mono"
        placeholder={regra.dica}
      />
    )
    return (
      <div className={cn('grid gap-3', um ? 'grid-cols-1' : 'grid-cols-2')}>
        {campoInput(chaveInicio, um ? regra.rotulo : `${plural[campo]} — inicial`)}
        {!um && campoInput(chaveFim, `${plural[campo]} — final`)}
      </div>
    )
  }

  return (
    <Modal
      aberto={aberto}
      aoFechar={aoFechar}
      titulo={
        origemNivel
          ? `Gerar endereços abaixo de ${rotuloNivelEstruturaWms(origemNivel)}`
          : 'Cadastrar endereços'
      }
      descricao={
        origemNivel && caminho
          ? `Caminho: ${caminho}. Só a faixa abaixo deste item. O tipo fica no apartamento.`
          : `O código nasce sozinho: ${FORMATO_ENDERECO_WMS} (ex.: ${EXEMPLO_ENDERECO_WMS}). O tipo fica só no apartamento.`
      }
      largura="xl"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={salvando}>
            Cancelar
          </Button>
          <BotaoPrimario
            type="button"
            onClick={aoConfirmar}
            disabled={salvando || total == null || Boolean(erro)}
          >
            {salvando
              ? 'Gerando...'
              : total != null
                ? `Gerar ${total} endereço${total === 1 ? '' : 's'}`
                : 'Gerar'}
          </BotaoPrimario>
        </>
      }
    >
      <form id="form-gerar-wms" onSubmit={aoPreview} className="space-y-4">
        {erro && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={um ? 'default' : 'outline'}
            onClick={() => aoMudar({ ...form, modo: 'um' })}
            disabled={salvando}
          >
            Só um endereço
          </Button>
          <Button
            type="button"
            size="sm"
            variant={!um ? 'default' : 'outline'}
            onClick={() => aoMudar({ ...form, modo: 'varios' })}
            disabled={salvando}
          >
            Vários (faixa)
          </Button>
        </div>

        <div className="space-y-2">
          {!travaDepartamento && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={form.novoDepartamento}
                disabled={salvando}
                onCheckedChange={(v) =>
                  aoMudar({
                    ...form,
                    novoDepartamento: v === true,
                    departamentoId: v === true ? '' : form.departamentoId,
                    ruaId: '',
                  })
                }
              />
              Novo departamento
            </label>
          )}
          {form.novoDepartamento && !travaDepartamento ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <InputPadrao
                rotulo="Departamento"
                obrigatorio
                inputMode="numeric"
                value={form.departamentoCodigo}
                onChange={(e) =>
                  aoMudar({
                    ...form,
                    departamentoCodigo: mascaraCodigoNivelWms('departamento', e.target.value),
                  })
                }
                onBlur={() =>
                  aoMudar({
                    ...form,
                    departamentoCodigo: completarCodigoNivelWms('departamento', form.departamentoCodigo),
                  })
                }
                disabled={salvando}
                className="font-mono"
                placeholder={REGRAS_ENDERECO_WMS.departamento.dica}
              />
              <InputPadrao
                rotulo="Nome do departamento"
                value={form.departamentoNome}
                onChange={(e) => aoMudar({ ...form, departamentoNome: e.target.value })}
                disabled={salvando}
                placeholder="Ex.: Hidráulica"
              />
            </div>
          ) : (
            <SelectPadrao
              rotulo="Departamento"
              valor={form.departamentoId}
              aoMudar={(v) => aoMudar({ ...form, departamentoId: v, ruaId: '' })}
              opcoes={opcoesDepartamento}
              obrigatorio
              disabled={salvando || travaDepartamento}
              placeholder={
                opcoesDepartamento.length ? 'Selecione' : 'Nenhum departamento — marque Novo departamento'
              }
            />
          )}
        </div>

        {!travaRua && (
          <SelectPadrao
            rotulo="Rua cadastrada"
            valor={form.ruaId}
            aoMudar={(v) => aoMudar({ ...form, ruaId: v })}
            opcoes={opcoesRua}
            disabled={salvando || form.novoDepartamento || !form.departamentoId}
          />
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          {!form.ruaId && !travaRua && camposFaixa('rua', false)}
          {camposFaixa('predio', travaPredio)}
          {camposFaixa('nivel', travaNivel)}
          {camposFaixa('apartamento', false)}
        </div>

        <SelectPadrao
          rotulo="Tipo padrão"
          valor={form.tipoPadrao}
          aoMudar={(v) => aoMudar({ ...form, tipoPadrao: v })}
          opcoes={TIPOS_ENDERECO_WMS}
          disabled={salvando}
        />
        {total != null && (
          <div className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
            <p className="font-medium">
              Serão criados até {total} endereço{total === 1 ? '' : 's'} (já existentes são
              pulados).
            </p>
            <ul className="mt-2 font-mono text-xs">
              {(exemplos ?? []).map((ex) => (
                <li key={ex}>{ex}</li>
              ))}
            </ul>
          </div>
        )}
      </form>
    </Modal>
  )
}
