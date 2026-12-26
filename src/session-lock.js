import { getPool } from './db.js'
import { config } from './config.js'

let heartbeatTimer = null

export async function acquireSessionLock() {
  const ttlSeconds = Math.max(15, Math.round(config.lockTtlMs / 1000))
  const { rows } = await getPool().query(
    `INSERT INTO whatsapp_api.session_lock (session_id, instance_id, heartbeat_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (session_id) DO UPDATE
       SET instance_id = EXCLUDED.instance_id,
           heartbeat_at = NOW()
     WHERE whatsapp_api.session_lock.instance_id = EXCLUDED.instance_id
        OR whatsapp_api.session_lock.heartbeat_at < NOW() - ($3 || ' seconds')::interval
     RETURNING instance_id`,
    [config.sessionId, config.instanceId, String(ttlSeconds)]
  )
  return rows[0]?.instance_id === config.instanceId
}

export function startLockHeartbeat() {
  stopLockHeartbeat()
  heartbeatTimer = setInterval(() => {
    acquireSessionLock().catch((err) => {
      console.error('[LOCK] Falha no heartbeat:', err.message)
    })
  }, 15_000)
  heartbeatTimer.unref?.()
}

export function stopLockHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
}

export async function releaseSessionLock() {
  stopLockHeartbeat()
  await getPool().query(
    `DELETE FROM whatsapp_api.session_lock
     WHERE session_id = $1 AND instance_id = $2`,
    [config.sessionId, config.instanceId]
  )
}
