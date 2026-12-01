import { describe, expect, it } from 'vitest'
import { alteraAcesso, autorizarRota, type PerfilAutorizacao } from './autorizacao'

const admin: PerfilAutorizacao = { ehAdmin: true, paginas: [], permissoes: [] }
const vendedor: PerfilAutorizacao = {
  ehAdmin: false,
  paginas: ['clientes', 'orcamentos'],
  permissoes: ['clientes:view', 'clientes:create', 'clientes:edit', 'vendas:create', 'vendas:edit'],
}

describe('autorizarRota', () => {
  it('admin pode tudo', () => {
    expect(autorizarRota(admin, 'DELETE', ['clientes', 'cli-1'])).toBe('')
    expect(autorizarRota(admin, 'GET', ['contracheques'])).toBe('')
  })

  it('gravar exige a permissão modulo:acao', () => {
    expect(autorizarRota(vendedor, 'POST', ['clientes'])).toBe('')
    expect(autorizarRota(vendedor, 'PUT', ['clientes', 'cli-1'])).toBe('')
    expect(autorizarRota(vendedor, 'DELETE', ['clientes', 'cli-1'])).toMatch(/clientes:delete/)
    expect(autorizarRota(vendedor, 'POST', ['contas-a-pagar'])).toMatch(/financeiro:create/)
    expect(autorizarRota(vendedor, 'PATCH', ['orcamentos', 'abc12345-0000', 'aprovacao'])).toMatch(/vendas:approve/)
    expect(autorizarRota(vendedor, 'POST', ['orcamentos', 'orc-1', 'finalizar'])).toBe('')
  })

  it('leitura de dados sensíveis exige a tela', () => {
    expect(autorizarRota(vendedor, 'GET', ['contracheques'])).not.toBe('')
    expect(autorizarRota(vendedor, 'GET', ['funcionarios'])).not.toBe('')
    expect(autorizarRota({ ...vendedor, paginas: ['contra-cheques'] }, 'GET', ['contracheques'])).toBe('')
    expect(autorizarRota(vendedor, 'GET', ['clientes'])).toBe('')
  })

  it('rotas livres e consulta por documento', () => {
    expect(autorizarRota(vendedor, 'GET', ['auth', 'me'])).toBe('')
    expect(autorizarRota(vendedor, 'PATCH', ['auth', 'me', 'tema'])).toBe('')
    expect(autorizarRota(vendedor, 'GET', ['funcionarios', 'por-documento', '123'])).toBe('')
  })

  it('receber pagamento exige vendas:create; saída do estoque aceita estoque:edit ou vendas:edit', () => {
    expect(autorizarRota(vendedor, 'POST', ['receber-pagamento', 'orcamentos', 'orc-1'])).toBe('')
    expect(autorizarRota({ ...vendedor, permissoes: [] }, 'POST', ['receber-pagamento', 'orcamentos', 'orc-1'])).toMatch(/vendas:create/)
    expect(autorizarRota(vendedor, 'POST', ['pedidos-venda', 'pv-1', 'saida-estoque'])).toBe('')
    expect(autorizarRota({ ...vendedor, permissoes: ['estoque:edit'] }, 'POST', ['pedidos-venda', 'pv-1', 'saida-estoque'])).toBe('')
    expect(autorizarRota({ ...vendedor, permissoes: [] }, 'POST', ['pedidos-venda', 'pv-1', 'saida-estoque'])).toMatch(/saída do estoque/)
  })

  it('telas de Pessoas sem módulo usam o acesso à tela', () => {
    expect(autorizarRota(vendedor, 'POST', ['ferias'])).not.toBe('')
    expect(autorizarRota({ ...vendedor, paginas: ['ferias'] }, 'POST', ['ferias'])).toBe('')
  })
})

describe('alteraAcesso', () => {
  const ana = { id: 'usr-ana', cargoId: 'c1', acesso: { habilitado: true, paginasExtras: ['clientes'], permissoesExtras: [] } }

  it('detecta troca de cargo, acesso e senha', () => {
    expect(alteraAcesso('funcionarios', { cargoId: 'c2' }, ana)).toBe(true)
    expect(alteraAcesso('funcionarios', { senhaNova: 'x' }, ana)).toBe(true)
    expect(alteraAcesso('funcionarios', { acesso: { habilitado: true, paginasExtras: ['clientes', 'produtos'] } }, ana)).toBe(true)
    expect(alteraAcesso('funcionarios', { acesso: { habilitado: false, paginasExtras: ['clientes'] } }, ana)).toBe(true)
  })

  it('não acusa edição comum', () => {
    expect(alteraAcesso('funcionarios', { nome: 'Ana B', cargoId: 'c1', acesso: { habilitado: true, paginasExtras: ['clientes'], permissoesExtras: [] } }, ana)).toBe(false)
    expect(alteraAcesso('funcionarios', { nome: 'Novo' }, undefined)).toBe(false)
  })

  it('cargo: acesso mudou', () => {
    const cargo = { acesso: { administrador: false, paginas: ['clientes'], permissoes: [] } }
    expect(alteraAcesso('cargos', { nome: 'X' }, cargo)).toBe(false)
    expect(alteraAcesso('cargos', { acesso: { administrador: true, paginas: ['clientes'], permissoes: [] } }, cargo)).toBe(true)
    expect(alteraAcesso('cargos', { acesso: { administrador: false, paginas: [], permissoes: [] } }, undefined)).toBe(false)
  })
})
