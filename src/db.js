import pg from 'pg'
import { config } from './config.js'

const { Pool } = pg

let pool = null

function needsSsl(url) {
  return /sslmode=require|sslmode=verify-full|neon\.tech|render\.com|supabase\.co/i.test(url)
}

function normalizeDbUrl(url) {
  if (!url) return url
  if (/neon\.tech/i.test(url) && !/uselibpqcompat=/i.test(url)) {
    return url + (url.includes('?') ? '&' : '?') + 'uselibpqcompat=true'
  }
  return url
}

export function getPool() {
  if (!pool) {
    pool = new Pool({
      connectionString: normalizeDbUrl(config.databaseUrl),
      max: 3,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
      ssl: needsSsl(config.databaseUrl) ? { rejectUnauthorized: false } : undefined,
    })
    pool.on('error', (err) => {
      console.error('[DB] Erro no pool:', err.message)
    })
  }
  return pool
}

export async function pingDb() {
  const client = await getPool().connect()
  try {
    await client.query('SELECT 1')
    return true
  } finally {
    client.release()
  }
}

export async function migrate() {
  const db = getPool()
  await db.query(`
    CREATE SCHEMA IF NOT EXISTS whatsapp_api;
    CREATE TABLE IF NOT EXISTS whatsapp_api.auth_store (
      session_id TEXT NOT NULL,
      type TEXT NOT NULL,
      id TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (session_id, type, id)
    );
    CREATE TABLE IF NOT EXISTS whatsapp_api.session_lock (
      session_id TEXT PRIMARY KEY,
      instance_id TEXT NOT NULL,
      heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS whatsapp_api.connection_state (
      session_id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      detail TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS whatsapp_api.settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)
}

export async function closeDb() {
  if (!pool) return
  await pool.end()
  pool = null
}
