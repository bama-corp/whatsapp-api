# API de WhatsApp — Rove+ / Plural / PH

Microserviço Node.js que envia mensagens via WhatsApp usando **Baileys** (WebSocket). Não usa Chromium nem Puppeteer.

## Requisitos

- Node.js 20+
- PostgreSQL (Neon ou outro Postgres externo)
- Número de WhatsApp para ligar via QR Code

## Instalação

```bash
cd whatsapp-api
npm install
```

Copia `.env.example` para `.env` e define as variáveis. Este processo **não lê** `.env` sozinho: exporta as variáveis no ambiente, ou usa o Render.

## Arrancar

```bash
npm start
```

Por defeito: `http://localhost:3002` (ou `PORT`).

## Ligar o WhatsApp

1. Arranca a API.
2. Abre `/pair?token=WHATSAPP_TOKEN`.
3. No telemóvel: WhatsApp → Dispositivos ligados → Ligar um dispositivo.
4. A sessão fica cifrada no PostgreSQL. Reinícios não pedem QR se as credenciais continuarem válidas.

## Variáveis de ambiente

| Variável | Obrigatório | Descrição |
|---|---|---|
| `PORT` | Não | Render define. Local: `3002`. |
| `WHATSAPP_TOKEN` | Sim | Bearer dos endpoints protegidos. |
| `DATABASE_URL` | Sim | Postgres para credenciais e lock da sessão. |
| `SESSION_ENCRYPTION_KEY` | Sim em produção | Cifra as chaves em repouso. |
| `WA_SESSION_ID` | Não | Default: `default`. |

## Endpoints

| Método | Rota | Auth | Descrição |
|---|---|---|---|
| GET | `/health` | Não | Estado da API, WhatsApp, DB, memória |
| GET | `/status` | Bearer | Ligação |
| GET | `/qr` | Bearer | QR em JSON |
| GET | `/pair` | Bearer ou `?token=` | Página HTML do QR |
| POST | `/restart` | Bearer | Reinicia o socket |
| POST | `/send` | Bearer | `{ phone, message }` |

O contrato de `/send` e `/health` mantém-se para o painel Plural/PH.

## Render Free

1. Runtime **Node** (já não precisas de Docker/Chromium).
2. Plano Free: 512 MB, **suspende após 15 min sem tráfego**. Isto não garante 24/7.
3. Define `WHATSAPP_TOKEN`, `DATABASE_URL`, `SESSION_ENCRYPTION_KEY`.
4. Health check: `/health`.
5. No painel: `WHATSAPP_API_URL=https://O-SERVICO.onrender.com`.

Não uses o Postgres Free do Render como sessão: expira e o disco do serviço é efémero. Usa Neon (ou outro Postgres persistente).

## Teste

```bash
WHATSAPP_TOKEN=... node test-api.js
```
