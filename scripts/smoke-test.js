/**
 * Testes de fumo da API (sem enviar mensagens reais).
 * Uso: node scripts/smoke-test.js
 */
const BASE = process.env.WHATSAPP_API_URL || 'http://127.0.0.1:3002'
const TOKEN = process.env.WHATSAPP_TOKEN || ''

function assert(cond, msg) {
  if (!cond) throw new Error(msg)
}

async function hit(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, opts)
  const text = await res.text()
  let body = text
  try {
    body = JSON.parse(text)
  } catch {
    /* html */
  }
  return { status: res.status, body }
}

async function waitFor(fn, timeoutMs, label) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const value = await fn()
    if (value) return value
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error(`Timeout: ${label}`)
}

const results = []

async function check(name, fn) {
  try {
    await fn()
    results.push({ name, ok: true })
    console.log(`OK  ${name}`)
  } catch (err) {
    results.push({ name, ok: false, error: err.message })
    console.error(`FAIL ${name}: ${err.message}`)
  }
}

await check('health', async () => {
  const { status, body } = await hit('/health')
  assert(status === 200, `status ${status}`)
  assert(body.ok === true, 'db offline')
  assert(typeof body.memory?.rssMb === 'number', 'memory em falta')
  assert(body.memory.rssMb < 512, `RSS ${body.memory.rssMb} MB >= 512`)
})

await check('status sem token = 401', async () => {
  const { status } = await hit('/status')
  assert(status === 401, `status ${status}`)
})

await check('status com token', async () => {
  const { status, body } = await hit('/status', {
    headers: { Authorization: `Bearer ${TOKEN}` },
  })
  assert(status === 200, `status ${status}`)
  assert(typeof body.connected === 'boolean', 'connected em falta')
})

await check('QR disponível', async () => {
  const qr = await waitFor(async () => {
    const { status, body } = await hit('/qr', {
      headers: { Authorization: `Bearer ${TOKEN}` },
    })
    if (status === 200 && (body.qr || body.connected)) return body
    return null
  }, 45_000, 'QR')
  assert(qr.connected === true || typeof qr.qr === 'string', 'QR inválido')
})

await check('pair protegido', async () => {
  const denied = await hit('/pair')
  assert(denied.status === 401, `status ${denied.status}`)
  const allowed = await hit(`/pair?token=${encodeURIComponent(TOKEN)}`)
  assert(allowed.status === 200, `status ${allowed.status}`)
})

await check('send sem sessão = 503', async () => {
  const health = await hit('/health')
  if (health.body.whatsapp) {
    console.log('  (WhatsApp já ligado — salto do 503)')
    return
  }
  const { status, body } = await hit('/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ phone: '244933623143', message: 'teste' }),
  })
  assert(status === 503, `status ${status}`)
  assert(body.success === false, 'success deveria ser false')
})

await check('send inválido', async () => {
  const health = await hit('/health')
  if (!health.body.whatsapp) return
  const { status } = await hit('/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  })
  assert(status === 400, `status ${status}`)
})

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} testes ok`)
if (failed.length) process.exit(1)
