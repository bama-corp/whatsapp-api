import { BufferJSON, initAuthCreds, proto } from 'baileys'
import { decrypt, encrypt } from './crypto.js'
import { getPool } from './db.js'
import { config } from './config.js'

async function readRow(type, id) {
  const { rows } = await getPool().query(
    `SELECT value FROM whatsapp_api.auth_store
     WHERE session_id = $1 AND type = $2 AND id = $3`,
    [config.sessionId, type, id]
  )
  if (!rows[0]) return undefined
  return decrypt(rows[0].value)
}

async function writeRows(rows) {
  const client = await getPool().connect()
  try {
    await client.query('BEGIN')
    for (const row of rows) {
      if (row.value == null) {
        await client.query(
          `DELETE FROM whatsapp_api.auth_store
           WHERE session_id = $1 AND type = $2 AND id = $3`,
          [config.sessionId, row.type, row.id]
        )
      } else {
        await client.query(
          `INSERT INTO whatsapp_api.auth_store (session_id, type, id, value, updated_at)
           VALUES ($1, $2, $3, $4, NOW())
           ON CONFLICT (session_id, type, id)
           DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
          [config.sessionId, row.type, row.id, encrypt(row.value)]
        )
      }
    }
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

async function listIds(type) {
  const { rows } = await getPool().query(
    `SELECT id FROM whatsapp_api.auth_store
     WHERE session_id = $1 AND type = $2`,
    [config.sessionId, type]
  )
  return rows.map((r) => r.id)
}

export async function clearAuthState() {
  await getPool().query(
    `DELETE FROM whatsapp_api.auth_store WHERE session_id = $1`,
    [config.sessionId]
  )
}

export async function hasSavedCreds() {
  const raw = await readRow('creds', 'creds')
  if (!raw) return false
  try {
    const creds = JSON.parse(raw, BufferJSON.reviver)
    return Boolean(creds?.me?.id || creds?.account)
  } catch {
    return false
  }
}

export async function usePgAuthState() {
  const saved = await readRow('creds', 'creds')
  const creds = saved ? JSON.parse(saved, BufferJSON.reviver) : initAuthCreds()

  const state = {
    creds,
    keys: {
      async get(type, ids) {
        const found = {}
        await Promise.all(
          ids.map(async (id) => {
            const raw = await readRow(type, id)
            if (!raw) return
            let value = JSON.parse(raw, BufferJSON.reviver)
            if (type === 'app-state-sync-key') {
              value = proto.Message.AppStateSyncKeyData.fromObject(value)
            }
            found[id] = value
          })
        )
        return found
      },
      async set(data) {
        const rows = []
        for (const [type, entries] of Object.entries(data)) {
          for (const [id, value] of Object.entries(entries || {})) {
            rows.push({
              type,
              id,
              value: value ? JSON.stringify(value, BufferJSON.replacer) : null,
            })
          }
        }
        if (rows.length) await writeRows(rows)
      },
      async *listIds(type) {
        yield* await listIds(type)
      },
    },
  }

  const saveCreds = () =>
    writeRows([
      {
        type: 'creds',
        id: 'creds',
        value: JSON.stringify(creds, BufferJSON.replacer),
      },
    ])

  return { state, saveCreds }
}
