const isProd = process.env.NODE_ENV === 'production'

function required(name) {
  const value = process.env[name]
  if (!value) {
    throw new Error(`${name} não definido`)
  }
  return value
}

export const config = {
  isProd,
  port: Number(process.env.PORT || 3002),
  token: process.env.WHATSAPP_TOKEN || '',
  databaseUrl: process.env.DATABASE_URL || '',
  sessionId: process.env.WA_SESSION_ID || 'default',
  encryptionKey: process.env.SESSION_ENCRYPTION_KEY || '',
  instanceId:
    process.env.RENDER_INSTANCE_ID ||
    process.env.WA_INSTANCE_ID ||
    `local-${process.pid}`,
  maxReconnectAttempts: Number(process.env.WA_MAX_RECONNECT_ATTEMPTS || 12),
  lockTtlMs: Number(process.env.WA_LOCK_TTL_MS || 45_000),
}

export function assertRuntimeConfig() {
  if (!config.token) {
    const msg = 'WHATSAPP_TOKEN não definido. A API não aceita pedidos sem token.'
    if (isProd) {
      console.error(`[FATAL] ${msg}`)
      process.exit(1)
    }
    console.error(`[AVISO] ${msg}`)
  }
  if (!config.databaseUrl) {
    const msg = 'DATABASE_URL não definido. A sessão WhatsApp precisa de PostgreSQL.'
    if (isProd) {
      console.error(`[FATAL] ${msg}`)
      process.exit(1)
    }
    throw new Error(msg)
  }
  if (isProd && !config.encryptionKey) {
    console.error('[FATAL] SESSION_ENCRYPTION_KEY não definido.')
    process.exit(1)
  }
}

export { required }
