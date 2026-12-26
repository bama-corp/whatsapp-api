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
