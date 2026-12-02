/**
 * Programa do leitor de digital (roda no computador onde o leitor está ligado).
 *
 * A tela "Terminal de ponto" e a tela de cadastro de digitais (navegador) chamam este
 * programa em http://localhost:3335. Ele lê o dedo no leitor Nitgen (nitgen.ps1),
 * identifica o colaborador e registra a marcação direto no ERP, assinando cada chamada
 * com a chave do arquivo dados/agente-biometria.json (gerada em Controle de ponto).
 *
 * Uso:
 *   node scripts/agente-biometria/agente-biometria.mjs [--config caminho.json] [--simulador]
 *
 * --simulador: sem leitor, para testes. O ERP só aceita se "Permitir leitor simulado"
 * estiver ligado, e as marcações ficam identificadas como simuladas.
 */
import http from 'node:http'
import { spawn } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { promises as fs, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const pasta = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const simulador = args.includes('--simulador')
const iConfig = args.indexOf('--config')
const caminhoConfig = iConfig >= 0 ? path.resolve(args[iConfig + 1]) : path.resolve(pasta, '..', '..', 'dados', 'agente-biometria.json')

let config
try {
  config = JSON.parse(readFileSync(caminhoConfig, 'utf8'))
} catch {
  console.error(`Não encontrei a chave do leitor em ${caminhoConfig}.`)
  console.error('Gere a chave no ERP: Pessoas › Controle de ponto › Portaria 671 › "Gerar chave do leitor".')
  process.exit(1)
}

const servidor = String(config.servidor || 'http://localhost:3333').replace(/\/$/, '')
const porta = Number(config.porta) || 3335
const modo = simulador ? 'simulador' : 'nitgen'

// ─── Chamadas assinadas ao ERP ───────────────────────────────────────────────

async function chamarErp(metodo, caminho, corpo) {
  const texto = corpo ? JSON.stringify(corpo) : ''
  const carimbo = String(Date.now())
  const resumo = createHash('sha256').update(texto, 'utf8').digest('hex')
  const assinatura = createHmac('sha256', config.segredo).update(`${metodo}\n${caminho}\n${carimbo}\n${resumo}`).digest('hex')
  const resposta = await fetch(`${servidor}/api${caminho}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', 'x-agente-carimbo': carimbo, 'x-agente-assinatura': assinatura },
    body: texto || undefined,
  })
  const dados = await resposta.json().catch(() => ({}))
  return { status: resposta.status, dados }
}

// ─── Leitor Nitgen (PowerShell + COM) ────────────────────────────────────────

const POWERSHELL_64 = 'powershell.exe'
const POWERSHELL_32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'SysWOW64', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
let powershell = POWERSHELL_64

function executarPs(exe, comando, arquivo) {
  return new Promise((resolve) => {
    const ps = spawn(exe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(pasta, 'nitgen.ps1'), comando, ...(arquivo ? [arquivo] : [])], {
      windowsHide: false,
    })
    let saida = ''
    ps.stdout.on('data', (d) => (saida += d))
    ps.stderr.on('data', (d) => (saida += d))
    ps.on('close', () => {
      const linha = saida.trim().split(/\r?\n/).reverse().find((l) => l.startsWith('{'))
      try {
        resolve(JSON.parse(linha))
      } catch {
        resolve({ ok: false, erro: 'SAIDA', mensagem: saida.trim().slice(0, 300) || 'O leitor não respondeu.' })
      }
    })
  })
}

async function nitgen(comando, arquivo) {
  let r = await executarPs(powershell, comando, arquivo)
  if (r.erro === 'COM_NAO_REGISTRADO' && powershell === POWERSHELL_64) {
    const r32 = await executarPs(POWERSHELL_32, comando, arquivo)
    if (r32.erro !== 'COM_NAO_REGISTRADO') {
      powershell = POWERSHELL_32
      r = r32
    }
  }
  return r
}

// ─── HTTP local ──────────────────────────────────────────────────────────────

const ORIGEM_PERMITIDA = /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/

function responder(req, res, status, corpo) {
  const origem = req.headers.origin
  const cabecalhos = { 'Content-Type': 'application/json; charset=utf-8' }
  if (origem && ORIGEM_PERMITIDA.test(origem)) {
    cabecalhos['Access-Control-Allow-Origin'] = origem
    cabecalhos['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
    cabecalhos['Access-Control-Allow-Headers'] = 'Content-Type'
    cabecalhos['Access-Control-Allow-Private-Network'] = 'true'
    cabecalhos.Vary = 'Origin'
  }
  res.writeHead(status, cabecalhos)
  res.end(corpo === undefined ? '' : JSON.stringify(corpo))
}

async function lerCorpo(req) {
  let texto = ''
  for await (const parte of req) texto += parte
  try {
    return texto ? JSON.parse(texto) : {}
  } catch {
    return {}
  }
}

let ocupado = false

async function cadastrar() {
  if (simulador) return { ok: true, modo, digitais: [`SIMULADOR:${randomBytes(12).toString('hex')}`] }
  const r = await nitgen('cadastrar')
  if (!r.ok) return { ok: false, mensagem: r.mensagem }
  return { ok: true, modo, digitais: [r.digital] }
}

async function bater(corpo) {
  const { status, dados } = await chamarErp('GET', '/terminal-ponto/digitais')
  if (status !== 200) return { status, corpo: dados }
  const cadastros = (dados.cadastros || []).filter((c) => c.modo === modo)
  if (!cadastros.length) return { status: 404, corpo: { mensagem: 'Nenhuma digital cadastrada para este leitor.' } }

  let funcionarioId = null
  if (simulador) {
    funcionarioId = cadastros.some((c) => c.funcionarioId === corpo.funcionarioId) ? corpo.funcionarioId : null
  } else {
    const arquivo = path.join(os.tmpdir(), `erp-digitais-${randomBytes(6).toString('hex')}.json`)
    await fs.writeFile(arquivo, JSON.stringify(cadastros.map((c) => ({ id: c.funcionarioId, digitais: c.digitais }))), 'utf8')
    try {
      const r = await nitgen('identificar', arquivo)
      if (!r.ok) return { status: 503, corpo: { mensagem: r.mensagem } }
      funcionarioId = r.id
    } finally {
      await fs.unlink(arquivo).catch(() => undefined)
    }
  }
  if (!funcionarioId) return { status: 404, corpo: { mensagem: 'Digital não reconhecida. Tente de novo ou procure o RH.' } }
  const marcacao = await chamarErp('POST', '/terminal-ponto/marcar', { funcionarioId, modo, nonce: randomBytes(16).toString('hex') })
  return { status: marcacao.status, corpo: marcacao.dados }
}

const servidorHttp = http.createServer(async (req, res) => {
  const origem = req.headers.origin
  if (origem && !ORIGEM_PERMITIDA.test(origem)) return responder(req, res, 403, { mensagem: 'Origem não permitida.' })
  if (req.method === 'OPTIONS') return responder(req, res, 204)
  const url = new URL(req.url || '/', 'http://localhost')
  try {
    if (req.method === 'GET' && url.pathname === '/status') {
      const leitor = simulador ? { ok: true, leitor: 'simulador' } : await nitgen('status')
      let pessoas = []
      if (simulador) {
        const { status, dados } = await chamarErp('GET', '/terminal-ponto/digitais')
        if (status === 200) pessoas = (dados.cadastros || []).filter((c) => c.modo === 'simulador').map((c) => ({ id: c.funcionarioId, nome: c.nome }))
      }
      return responder(req, res, 200, { ok: true, modo, leitor: leitor.ok ? 'conectado' : leitor.mensagem, leitorOk: !!leitor.ok, pessoas })
    }
    if (req.method === 'POST' && (url.pathname === '/cadastrar' || url.pathname === '/bater')) {
      if (ocupado) return responder(req, res, 409, { mensagem: 'O leitor está em uso. Aguarde.' })
      ocupado = true
      try {
        const corpo = await lerCorpo(req)
        if (url.pathname === '/cadastrar') {
          const r = await cadastrar()
          return responder(req, res, r.ok ? 200 : 503, r)
        }
        const r = await bater(corpo)
        return responder(req, res, r.status, r.corpo)
      } finally {
        ocupado = false
      }
    }
    return responder(req, res, 404, { mensagem: 'Rota desconhecida.' })
  } catch (erro) {
    return responder(req, res, 500, { mensagem: `Erro no programa do leitor: ${erro instanceof Error ? erro.message : erro}` })
  }
})

servidorHttp.listen(porta, '127.0.0.1', () => {
  console.log(`Programa do leitor (${simulador ? 'SIMULADOR' : 'Nitgen'}) em http://localhost:${porta}`)
  console.log(`ERP: ${servidor}`)
  console.log('Deixe esta janela aberta enquanto o terminal de ponto estiver em uso.')
})
