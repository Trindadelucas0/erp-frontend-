import type { PerfilDoUsuario } from '@/types/sessao'

export const paginasPermitidas = [
  { chave: 'cadastros', caminho: '/cadastros', rotulo: 'Empresas' },
  { chave: 'clientes', caminho: '/clientes', rotulo: 'Clientes' },
  { chave: 'clientes-aprovacao', caminho: '/clientes/aprovacao', rotulo: 'Aprovação de clientes' },
  { chave: 'fornecedores', caminho: '/fornecedores', rotulo: 'Fornecedores' },
  { chave: 'transportadoras', caminho: '/transportadoras', rotulo: 'Transportadoras' },
  { chave: 'funcionarios', caminho: '/funcionarios', rotulo: 'Funcionários' },
  { chave: 'produtos', caminho: '/produtos', rotulo: 'Produtos' },
  { chave: 'orcamentos', caminho: '/orcamentos', rotulo: 'Orçamentos' },
  { chave: 'pedidos-venda', caminho: '/pedidos-venda', rotulo: 'Pedidos de venda' },
  { chave: 'receber-pagamento', caminho: '/receber-pagamento', rotulo: 'Receber pagamento' },
  { chave: 'pedidos-compra', caminho: '/pedidos-compra', rotulo: 'Pedidos de Compra' },
  { chave: 'entrada-notas', caminho: '/entrada-notas', rotulo: 'Entrada de Notas' },
  { chave: 'auditoria-entradas', caminho: '/auditoria-entradas', rotulo: 'Auditoria de entradas' },
  { chave: 'contagens', caminho: '/contagens', rotulo: 'Contagens de entrada' },
  { chave: 'estoque', caminho: '/estoque', rotulo: 'Estoque' },
  { chave: 'enderecos-wms', caminho: '/enderecos-wms', rotulo: 'Endereços WMS' },
  { chave: 'requisicoes', caminho: '/requisicoes', rotulo: 'Requisições' },
  { chave: 'guardar-mercadorias', caminho: '/guardar-mercadorias', rotulo: 'Guardar mercadorias' },
  { chave: 'separacao', caminho: '/separacao', rotulo: 'Separação de pedidos' },
  { chave: 'contas', caminho: '/configuracoes?aba=financeiro&secao=contas', rotulo: 'Contas' },
  { chave: 'contas-a-pagar', caminho: '/contas-a-pagar', rotulo: 'Contas a Pagar' },
  { chave: 'contas-a-receber', caminho: '/contas-a-receber', rotulo: 'Contas a Receber' },
  { chave: 'fluxo-de-caixa', caminho: '/fluxo-de-caixa', rotulo: 'Fluxo de caixa' },
  { chave: 'conciliacao-bancaria', caminho: '/conciliacao-bancaria', rotulo: 'Conciliação bancária' },
  { chave: 'movimentacoes-financeiras', caminho: '/movimentacoes-financeiras', rotulo: 'Movimentações' },
  { chave: 'extratos-bancarios', caminho: '/extratos-bancarios', rotulo: 'Extratos' },
  { chave: 'relatorios-financeiros', caminho: '/relatorios-financeiros', rotulo: 'Relatórios' },
  { chave: 'pendencias', caminho: '/pendencias', rotulo: 'Pendências' },
  { chave: 'configuracoes', caminho: '/configuracoes', rotulo: 'Configurações' },
  { chave: 'auditoria', caminho: '/auditoria', rotulo: 'Auditoria' },
]

export const PERFIL_DESIGN_CLIENTE: PerfilDoUsuario = {
  usuario: {
    id: 'design-cliente',
    name: 'Cliente de Design',
    email: 'design@local.invalid',
    active: true,
    cargo: 'Designer',
    roles: [{ role: { name: 'admin' } }],
  },
  ehAdmin: true,
  paginasPermitidas,
  permissoesEfetivas: [],
  empresas: [
    {
      company: {
        id: 'empresa-design',
        name: 'Empresa de demonstração',
        cnpj: '00.000.000/0000-00',
        active: true,
      },
    },
  ],
}
