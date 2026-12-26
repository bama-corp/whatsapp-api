import { getPool } from './db.js'
import { config } from './config.js'

export async function saveConnectionState(status, detail = null) {
  await getPool().query(
    `INSERT INTO whatsapp_api.connection_state (session_id, status, detail, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (session_id)
     DO UPDATE SET status = EXCLUDED.status, detail = EXCLUDED.detail, updated_at = NOW()`,
    [config.sessionId, status, detail]
  )
}

export async function loadWhatsappEnabled() {
  const { rows } = await getPool().query(
    `SELECT value FROM whatsapp_api.settings WHERE key = 'enabled'`
  )
  if (!rows[0]) return true
  const value = String(rows[0].value).trim().toLowerCase()
  return value !== '0' && value !== 'false' && value !== 'off'
}

export async function saveWhatsappEnabled(enabled) {
  await getPool().query(
    `INSERT INTO whatsapp_api.settings (key, value, updated_at)
     VALUES ('enabled', $1, NOW())
     ON CONFLICT (key)
     DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [enabled ? '1' : '0']
  )
}
