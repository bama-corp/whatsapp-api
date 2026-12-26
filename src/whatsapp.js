import makeWASocket, {
  DisconnectReason,
  makeCacheableSignalKeyStore,
} from 'baileys'
import pino from 'pino'
import { config } from './config.js'
import { clearAuthState, hasSavedCreds, usePgAuthState } from './pg-auth-store.js'
import {
  acquireSessionLock,
  releaseSessionLock,
  startLockHeartbeat,
} from './session-lock.js'
import { saveConnectionState, saveWhatsappEnabled } from './state.js'

const logger = pino({ level: 'silent' })

const FATAL_DISCONNECT = new Set([
  DisconnectReason.loggedOut,
  DisconnectReason.connectionReplaced,
  DisconnectReason.forbidden,
  DisconnectReason.multideviceMismatch,
])

let sock = null
let saveCredsFn = null
let starting = false
let reconnectTimer = null
let reconnectAttempts = 0
let shuttingDown = false
let paused = false

export const waState = {
  connected: false,
  awaitingQr: false,
  lastQr: null,
  lastQrAt: null,
  status: 'idle',
  initError: null,
  loggedOut: false,
  lockHeld: false,
}

function setStatus(status, detail = null) {
  waState.status = status
  saveConnectionState(status, detail).catch((err) => {
    console.error('[WhatsApp] Falha a gravar estado:', err.message)
  })
}

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
}

function backoffMs(attempt) {
  return Math.min(60_000, 3_000 * 2 ** Math.max(0, attempt - 1))
}

function scheduleReconnect(delayMs) {
  if (shuttingDown || paused || reconnectTimer || waState.loggedOut) return
  if (reconnectAttempts >= config.maxReconnectAttempts) {
    waState.initError = 'Limite de reconexões atingido. Use POST /restart.'
    setStatus('reconnect_exhausted', waState.initError)
    console.error('[WhatsApp] Limite de reconexões atingido.')
    return
  }
  reconnectAttempts += 1
  const wait = delayMs ?? backoffMs(reconnectAttempts)
  console.log(`[WhatsApp] Reconexão ${reconnectAttempts}/${config.maxReconnectAttempts} em ${wait}ms`)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    startWhatsApp().catch((err) => {
      waState.initError = err.message
      console.error('[WhatsApp] Falha ao religar:', err.message)
      scheduleReconnect()
    })
  }, wait)
}

async function destroySocket() {
  if (!sock) return
  try {
    sock.ev.removeAllListeners()
    await sock.destroy?.()
  } catch {
    /* ignore */
  }
  sock = null
}

export function isReady() {
  return Boolean(!paused && waState.connected && sock?.user?.id)
}

export function isPaused() {
  return paused
}

export function applyPausedState() {
  paused = true
  waState.connected = false
  waState.awaitingQr = false
  waState.lastQr = null
  waState.initError = null
  setStatus('disabled', 'WhatsApp desactivado.')
}

export async function startWhatsApp() {
  if (starting || shuttingDown || paused) return
  starting = true
  try {
    const locked = await acquireSessionLock()
    waState.lockHeld = locked
    if (!locked) {
      waState.initError = 'Outra instância já está a usar esta sessão WhatsApp.'
      setStatus('locked', waState.initError)
      console.error('[LOCK]', waState.initError)
      return
    }
    startLockHeartbeat()

    await destroySocket()
    setStatus('connecting')
    console.log('[WhatsApp] A iniciar sessão Baileys…')

    const { state, saveCreds } = await usePgAuthState()
    saveCredsFn = saveCreds
    const restored = await hasSavedCreds()
    if (restored) {
      console.log('[WhatsApp] Credenciais recuperadas da base de dados.')
    } else {
      console.log('[WhatsApp] Sem sessão prévia. A aguardar QR Code.')
    }

    sock = makeWASocket({
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger),
      },
      logger,
      printQRInTerminal: false,
      syncFullHistory: false,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
      shouldSyncHistoryMessage: () => false,
      fireInitQueries: true,
    })

    sock.ev.on('creds.update', () => {
      saveCreds().catch((err) => {
        console.error('[WhatsApp] Falha a guardar credenciais:', err.message)
      })
    })

    sock.ev.on('connection.update', async (update) => {
      if (paused || shuttingDown) return
      const { connection, lastDisconnect, qr } = update
      if (qr) {
        waState.lastQr = qr
        waState.lastQrAt = new Date()
        waState.awaitingQr = true
        waState.connected = false
        setStatus('qr')
        console.log('[WhatsApp] Novo QR Code disponível em /pair')
      }

      if (connection === 'open') {
        waState.connected = true
        waState.awaitingQr = false
        waState.lastQr = null
        waState.initError = null
        waState.loggedOut = false
        reconnectAttempts = 0
        setStatus('connected')
        console.log('[WhatsApp] Conectado e pronto para enviar mensagens.')
      }

      if (connection === 'close') {
        waState.connected = false
        const statusCode = lastDisconnect?.error?.output?.statusCode
        const reason = lastDisconnect?.error?.message || 'desconhecido'
        console.log(`[WhatsApp] Desconectado (${statusCode || 'n/a'}): ${reason}`)

        if (FATAL_DISCONNECT.has(statusCode)) {
          waState.loggedOut = statusCode === DisconnectReason.loggedOut
          waState.initError =
            statusCode === DisconnectReason.loggedOut
              ? 'Sessão terminada no telemóvel. Escaneie o QR novamente.'
              : `Ligação recusada (${statusCode}).`
          setStatus(waState.loggedOut ? 'logged_out' : 'blocked', waState.initError)
          if (waState.loggedOut) {
            await clearAuthState()
            console.log('[WhatsApp] Credenciais inválidas removidas. Novo QR será gerado.')
            waState.loggedOut = false
            scheduleReconnect(2_000)
          }
          return
        }

        if (statusCode === DisconnectReason.restartRequired) {
          setStatus('restart_required')
          scheduleReconnect(0)
          return
        }

        waState.initError = `Ligação perdida (${statusCode || 'rede'}).`
        setStatus('disconnected', waState.initError)
        scheduleReconnect()
      }
    })
  } catch (err) {
    waState.initError = err instanceof Error ? err.message : String(err)
    setStatus('error', waState.initError)
    console.error('[WhatsApp] Erro ao inicializar:', waState.initError)
    scheduleReconnect()
  } finally {
    starting = false
  }
}

export async function restartWhatsApp({ logout = false } = {}) {
  if (paused) {
    const err = new Error('WhatsApp desactivado. Use POST /start para activar.')
    err.statusCode = 409
    throw err
  }
  clearReconnectTimer()
  reconnectAttempts = 0
  waState.loggedOut = false
  waState.initError = null
  await destroySocket()
  if (logout) {
    await clearAuthState()
    console.log('[WhatsApp] Sessão limpa a pedido de /restart.')
  }
  await startWhatsApp()
}

export async function pauseWhatsApp() {
  paused = true
  clearReconnectTimer()
  reconnectAttempts = 0
  waState.connected = false
  waState.awaitingQr = false
  waState.lastQr = null
  waState.initError = null
  try {
    if (saveCredsFn) await saveCredsFn()
  } catch {
    /* ignore */
  }
  await destroySocket()
  try {
    await releaseSessionLock()
  } catch {
    /* ignore */
  }
  setStatus('disabled', 'WhatsApp desactivado.')
  await saveWhatsappEnabled(false)
  console.log('[WhatsApp] Sessão pausada. Envios e reconexão ficam desligados.')
}

export async function resumeWhatsApp() {
  paused = false
  waState.loggedOut = false
  waState.initError = null
  reconnectAttempts = 0
  await saveWhatsappEnabled(true)
  console.log('[WhatsApp] A activar sessão…')
  await startWhatsApp()
}

export async function sendText(phone, message) {
  if (!isReady()) {
    const err = new Error('WhatsApp não está conectado. Abra /pair e escaneie o QR Code.')
    err.statusCode = 503
    throw err
  }
  const jid = `${phone}@s.whatsapp.net`
  await sock.sendMessage(jid, { text: message })
}

export async function sendImage(phone, buffer, mimeType, caption) {
  if (!isReady()) {
    const err = new Error('WhatsApp não está conectado. Abra /pair e escaneie o QR Code.')
    err.statusCode = 503
    throw err
  }
  const jid = `${phone}@s.whatsapp.net`
  await sock.sendMessage(jid, {
    image: buffer,
    mimetype: mimeType,
    caption: caption || undefined,
  })
}

export async function stopWhatsApp() {
  shuttingDown = true
  clearReconnectTimer()
  try {
    if (saveCredsFn) await saveCredsFn()
  } catch {
    /* ignore */
  }
  await destroySocket()
  try {
    await releaseSessionLock()
  } catch {
    /* ignore */
  }
}
