/**
 * API de WhatsApp — Rove+ / Plural / PH
 * Baileys (WebSocket, sem Chromium) + Express + PostgreSQL.
 */

import express from 'express'
import cors from 'cors'
import QRCode from 'qrcode'
import { assertRuntimeConfig, config } from './src/config.js'
import { closeDb, migrate, pingDb } from './src/db.js'
import {
  isReady,
  restartWhatsApp,
  sendText,
  startWhatsApp,
  stopWhatsApp,
  waState,
} from './src/whatsapp.js'

const startedAt = Date.now()

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function memorySnapshot() {
  const mem = process.memoryUsage()
  return {
    rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
    heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
    heapTotalMb: Math.round((mem.heapTotal / 1024 / 1024) * 10) / 10,
  }
}

const app = express()
app.use(cors())
app.use(express.json({ limit: '64kb' }))

function authMiddleware(req, res, next) {
  if (!config.token) {
    return res.status(503).json({
      success: false,
      error: 'WHATSAPP_TOKEN não definido. A API não aceita pedidos sem token.',
    })
  }
  const authHeader = req.headers.authorization || ''
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, error: 'Token de autorização ausente' })
  }
  if (authHeader.slice(7) !== config.token) {
    return res.status(401).json({ success: false, error: 'Token inválido' })
  }
  next()
}

function pairAuth(req, res, next) {
  if (!config.token) {
    return res.status(503).type('html').send(
      '<!DOCTYPE html><html lang="pt"><body><p>WHATSAPP_TOKEN não definido. Defina o token no ambiente.</p></body></html>'
    )
  }
  const authHeader = req.headers.authorization || ''
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : ''
  const queryToken = typeof req.query.token === 'string' ? req.query.token : ''
  if (bearer === config.token || queryToken === config.token) {
    return next()
  }
  return res.status(401).type('html').send(
    '<!DOCTYPE html><html lang="pt"><head><meta charset="utf-8"/><title>Não autorizado</title></head><body style="font-family:system-ui;background:#0a0a0c;color:#eee;padding:24px;text-align:center"><p>Acesso negado. Use <code>/pair?token=SEU_WHATSAPP_TOKEN</code>.</p></body></html>'
  )
}

app.get('/health', async (_req, res) => {
  let db = false
  try {
    db = await pingDb()
  } catch {
    db = false
  }
  const sessionReady = isReady()
  res.json({
    ok: db,
    whatsapp: sessionReady,
    awaitingQr: Boolean(waState.lastQr) && !sessionReady,
    db: db ? 'connected' : 'error',
    session: waState.status,
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    memory: memorySnapshot(),
    initError: waState.initError || undefined,
  })
})

app.get('/status', authMiddleware, (_req, res) => {
  res.json({
    connected: isReady(),
    awaitingQr: Boolean(waState.lastQr) && !isReady(),
    lastQrAt: waState.lastQrAt ? waState.lastQrAt.toISOString() : null,
    session: waState.status,
  })
})

app.get('/qr', authMiddleware, async (_req, res) => {
  if (isReady()) {
    return res.json({ connected: true, qr: null })
  }
  if (!waState.lastQr) {
    return res.status(503).json({
      connected: false,
      error: 'QR ainda não disponível. Aguarde alguns segundos e tente de novo.',
      initError: waState.initError || undefined,
    })
  }
  try {
    const dataUrl = await QRCode.toDataURL(waState.lastQr, { margin: 2, width: 320 })
    res.json({
      connected: false,
      qr: waState.lastQr,
      qrDataUrl: dataUrl,
      generatedAt: waState.lastQrAt ? waState.lastQrAt.toISOString() : null,
    })
  } catch (e) {
    res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Erro ao gerar QR' })
  }
})

app.get('/pair', pairAuth, async (_req, res) => {
  if (isReady()) {
    return res.type('html').send(`<!DOCTYPE html>
<html lang="pt"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Rove+ WhatsApp</title>
<style>body{font-family:system-ui,sans-serif;background:#0a0a0c;color:#eee;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center}
.box{max-width:420px;padding:32px;border-radius:16px;border:1px solid #333;background:#141418}
.ok{color:#34d399;font-size:1.25rem}</style></head>
<body><div class="box"><p class="ok">WhatsApp já está ligado.</p><p>API pronta a enviar mensagens.</p></div></body></html>`)
  }
  if (!waState.lastQr) {
    return res.type('html').send(`<!DOCTYPE html>
<html lang="pt"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Rove+ WhatsApp — QR</title>
<meta http-equiv="refresh" content="5"/>
<style>body{font-family:system-ui,sans-serif;background:#0a0a0c;color:#eee;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center}
.box{max-width:420px;padding:32px;border-radius:16px;border:1px solid #333;background:#141418}</style></head>
<body><div class="box"><p>A preparar QR Code…</p><p style="color:#888;font-size:0.9rem">Esta página actualiza automaticamente.</p>
${waState.initError ? `<p style="color:#f87171;margin-top:12px">${escapeHtml(waState.initError)}</p>` : ''}</div></body></html>`)
  }
  try {
    const dataUrl = await QRCode.toDataURL(waState.lastQr, { margin: 2, width: 320 })
    res.type('html').send(`<!DOCTYPE html>
<html lang="pt"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Rove+ WhatsApp — QR</title>
<meta http-equiv="refresh" content="25"/>
<style>body{font-family:system-ui,sans-serif;background:#0a0a0c;color:#eee;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px}
.box{max-width:420px;padding:28px;border-radius:16px;border:1px solid #333;background:#141418;text-align:center}
img{border-radius:12px;background:#fff;padding:12px;max-width:100%}
h1{font-size:1.15rem;margin:0 0 8px}p{color:#aaa;font-size:0.9rem;line-height:1.5}</style></head>
<body><div class="box">
<h1>Ligar WhatsApp Rove+</h1>
<p>No telemóvel: WhatsApp → Dispositivos ligados → Ligar dispositivo → escaneie o QR.</p>
<img src="${dataUrl}" width="320" height="320" alt="QR Code WhatsApp"/>
<p style="margin-top:16px">O QR renova ~25s; esta página actualiza sozinha.</p>
</div></body></html>`)
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : 'Erro ao gerar QR' })
  }
})

app.post('/restart', authMiddleware, async (_req, res) => {
  try {
    await restartWhatsApp()
    res.json({ success: true, message: 'Cliente WhatsApp reiniciado. Aguarde o QR em /pair se necessário.' })
  } catch (e) {
    res.status(500).json({
      success: false,
      error: e instanceof Error ? e.message : 'Falha ao reiniciar',
    })
  }
})

app.post('/send', authMiddleware, async (req, res) => {
  if (!isReady()) {
    return res.status(503).json({
      success: false,
      error: 'WhatsApp não está conectado. Abra /pair e escaneie o QR Code.',
      pairUrl: '/pair',
    })
  }

  const { phone, message } = req.body || {}

  if (!phone || typeof phone !== 'string') {
    return res.status(400).json({ success: false, error: 'Campo "phone" é obrigatório' })
  }
  if (!message || typeof message !== 'string') {
    return res.status(400).json({ success: false, error: 'Campo "message" é obrigatório' })
  }
  if (message.length > 4096) {
    return res.status(400).json({ success: false, error: 'Mensagem demasiado longa (máx. 4096 caracteres)' })
  }

  const normalizedPhone = phone.replace(/\D/g, '').replace(/^0+/, '')
  if (normalizedPhone.length < 8) {
    return res.status(400).json({ success: false, error: 'Número de telefone inválido' })
  }

  try {
    await sendText(normalizedPhone, message)
    console.log(`[WhatsApp] Enviado para ${normalizedPhone.slice(0, 6)}…`)
    res.json({ success: true, message: 'Mensagem enviada' })
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)
    console.error('[WhatsApp] Erro ao enviar:', errMsg)
    res.status(err.statusCode || 500).json({
      success: false,
      error: errMsg || 'Erro ao enviar mensagem',
      hint: 'Tente POST /restart e volte a escanear o QR em /pair',
    })
  }
})

async function main() {
  assertRuntimeConfig()
  console.log('[API] A ligar ao PostgreSQL…')
  await migrate()
  await pingDb()
  console.log('[API] Base de dados pronta.')

  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`API WhatsApp Rove+ em http://0.0.0.0:${config.port}`)
    console.log('Endpoints: GET /health, GET /pair?token=…, GET /status, POST /send')
    console.log(`Motor: Baileys (sem Chromium). Sessão: ${config.sessionId}`)
  })

  startWhatsApp().catch((err) => {
    console.error('[WhatsApp] Arranque falhou:', err.message)
  })

  const shutdown = async (signal) => {
    console.log(`[API] ${signal} recebido. A encerrar…`)
    server.close()
    await stopWhatsApp()
    await closeDb()
    process.exit(0)
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason)
  console.error('[API] Erro assíncrono:', msg)
})

main().catch((err) => {
  console.error('[FATAL]', err.message)
  process.exit(1)
})
