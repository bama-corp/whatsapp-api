/**
 * Script para testar a API WhatsApp (correr com: node test-api.js)
 * Requer: API a correr em http://localhost:3002
 */

const BASE = process.env.WHATSAPP_API_URL || 'http://localhost:3002'
const TOKEN = process.env.WHATSAPP_TOKEN || ''

async function test() {
  console.log('A testar API em', BASE, '...\n')

  const headers = { 'Content-Type': 'application/json' }
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`

  try {
    const healthRes = await fetch(`${BASE}/health`)
    const health = await healthRes.json()
    console.log('GET /health:', health)
  } catch (e) {
    console.error('GET /health falhou. A API está a correr? (npm start)', e.message)
    process.exit(1)
  }

  try {
    const statusRes = await fetch(`${BASE}/status`, { headers })
    const status = await statusRes.json()
    console.log('GET /status:', status)
    if (!status.connected) {
      console.log('  → Abre /pair?token=… e escaneia o QR Code.\n')
    }
  } catch (e) {
    console.error('GET /status falhou:', e.message)
    process.exit(1)
  }

  const testPhone = process.argv[2] || '244922858762'
  const testMessage = 'Teste da API WhatsApp Rove+. Se recebeste, está a funcionar.'

  console.log('POST /send →', testPhone)
  try {
    const sendRes = await fetch(`${BASE}/send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ phone: testPhone, message: testMessage }),
    })
    const data = await sendRes.json()
    console.log('Resposta:', data)
    if (data.success) {
      console.log('  → Verifica o WhatsApp no telemóvel', testPhone)
    } else {
      console.log('  → Erro:', data.error)
    }
  } catch (e) {
    console.error('POST /send falhou:', e.message)
  }
}

test()
