# bkash-agent-kit

[![CI](https://github.com/bdmunnaua/bkash-agent-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/bdmunnaua/bkash-agent-kit/actions/workflows/ci.yml)
![status](https://img.shields.io/badge/real%20bKash%20sandbox-needs%20testers-orange)
![license](https://img.shields.io/badge/license-MIT-blue)

**Make AI coding agents integrate bKash correctly.**

> **Status:** built from bKash's official V2 docs and fully tested against a bundled **bKash simulator**.
> **Not yet confirmed on the real bKash sandbox.** If you have sandbox credentials, please [test it and report](#-help-wanted-test-on-the-real-bkash-sandbox), even one run helps.

Ask Claude, Cursor or Codex to "add bKash payment" today and you usually get code for the **old v1.2.0-beta API** (`paymentID`, `mode: "0011"`, `/tokenized/checkout/create`). bKash's current **Tokenized Checkout V2** uses different paths, field names, error formats and callbacks, and has rules that silently break production apps (2 token calls per hour, execute-once payment IDs, timeouts that aren't failures).

This kit gives your agent the current rules, plus tools to test against the bKash sandbox:

| Part | What it does |
|---|---|
| 🧠 **Agent skill** (`skills/bkash-payments`) | Teaches any agent that supports `SKILL.md` (Claude Code, Codex, Cursor, Gemini CLI…) the correct V2 flow, rules and pitfalls |
| 🔌 **MCP server** (`bkash-mcp`) | Lets the agent look up rules and error codes, and create, execute, query and refund **sandbox** payments |
| 📦 **TypeScript client** | A tested `BkashClient` with token caching, rate-limit protection and safe execute → query fallback |
| 🧪 **bKash simulator** (`bkash-simulator`) | A local fake bKash V2 server with a test checkout page. Build and test a full integration **without credentials** |

> Unofficial community project. Not affiliated with or endorsed by bKash Limited.

## What it gets right that most integrations get wrong

- ✅ **Token budget**: bKash blocks your app for **1 hour** after more than 2 grant/refresh calls per hour. The client caches and refreshes at minute 55, shares one token between concurrent requests, and refuses a 3rd call instead of getting you blocked.
- ✅ **Execute once**: a `paymentId` can be executed only once. `executePaymentSafely()` never retries Execute; on a timeout or "already completed" it calls Query Payment, as bKash requires.
- ✅ **Callbacks aren't proof**: a success callback only means "call Execute now". An order is paid only when bKash says `Completed`.
- ✅ **V2 field names**: `paymentId`, `trxId`, `refundAmount`, `externalCode` / `errorMessageEn`.
- ✅ **All published error codes**, each tagged with how to react: customer error, already done, integration bug, temporary, or not permitted.
- ✅ **Safe by default**: sandbox only unless you opt in to production, and the production URL is never guessed.

## Quick start

### 1. Add the skill to your agent

Copy `skills/bkash-payments` into your agent's skills folder:

```bash
git clone https://github.com/bdmunnaua/bkash-agent-kit
# Claude Code (all projects)
cp -r bkash-agent-kit/skills/bkash-payments ~/.claude/skills/
# Or tools that read the shared .agents folder (Codex and others)
cp -r bkash-agent-kit/skills/bkash-payments ~/.agents/skills/
```

### 2. Connect the MCP server (optional, for sandbox testing)

Get **sandbox credentials** from bKash ([developer.bka.sh](https://developer.bka.sh)), then:

**Claude Code**
```bash
claude mcp add bkash \
  -e BKASH_USERNAME=... -e BKASH_PASSWORD=... \
  -e BKASH_APP_KEY=...  -e BKASH_APP_SECRET=... \
  -- npx -y github:bdmunnaua/bkash-agent-kit
```

**Any MCP client (JSON config)**
```json
{
  "mcpServers": {
    "bkash": {
      "command": "npx",
      "args": ["-y", "github:bdmunnaua/bkash-agent-kit"],
      "env": {
        "BKASH_USERNAME": "...",
        "BKASH_PASSWORD": "...",
        "BKASH_APP_KEY": "...",
        "BKASH_APP_SECRET": "..."
      }
    }
  }
}
```

Without credentials, the offline tools (`bkash_guide`, `bkash_explain_error`, `bkash_parse_callback`) still work.

### 3. Ask your agent

> "Add bKash checkout to this Express app."
> "Migrate our bKash integration from v1.2 to V2."
> "Why does bKash return 2117 when we execute?"

## No credentials yet? Use the simulator

Getting bKash sandbox credentials can take days. The simulator lets you start now:

```bash
git clone https://github.com/bdmunnaua/bkash-agent-kit && cd bkash-agent-kit
npm install
npm run simulator        # prints a base URL and test credentials
```

Point the client or the MCP server at it with `BKASH_BASE_URL=http://127.0.0.1:4099/v2/tokenized-checkout` and the printed credentials. Open any `bKashURL` in a browser and choose what the "customer" does:

**Pay** · **insufficient balance** · **wrong PIN** · **cancel** · **pay, but Execute times out**

It behaves like the docs describe: V2 paths and fields, execute-once payment IDs, the 2-per-hour token limit (with a one-hour block), refund limits and real error codes. Where the docs are silent (the exact callback query string, the error for the token block), the simulator makes a guess, marked `ASSUMPTION` in [src/simulator.ts](src/simulator.ts).

## How it's tested

Every push runs on GitHub Actions on **Windows and Linux, Node 20 and 22**:

- **Unit tests**: tokens, refresh at minute 55, the 2-per-hour guard, request formats, error parsing, input validation.
- **End-to-end tests against the simulator** ([test/simulator.e2e.test.ts](test/simulator.e2e.test.ts)):
  - happy path: create → customer pays → callback → execute → query → search
  - cancel and failed payments are never marked paid
  - insufficient balance and wrong PIN surface as customer errors
  - executing twice → `2117`; the safe executor recovers via Query
  - **Execute timeout**: the payment completes at bKash; the client finds it via Query without executing again
  - partial refunds, over-refund `2072`, duplicate refund, refund history
  - the token rate limit blocks the app, like bKash does
- **MCP demo** ([examples/demo.mjs](examples/demo.mjs)): drives a full payment and refund through the MCP server, as an AI agent would. Run it with `npm run build && npm run demo`.

| | Status |
|---|---|
| Matches bKash's published V2 docs | ✅ |
| Passes all tests against the simulator | ✅ |
| Confirmed on the real bKash sandbox | ⏳ help wanted |
| Confirmed in production | ⏳ |

## 🙋 Help wanted: test on the real bKash sandbox

If you have bKash **Tokenized Checkout** sandbox credentials:

```bash
git clone https://github.com/bdmunnaua/bkash-agent-kit && cd bkash-agent-kit
npm install
cp .env.example .env     # fill in your sandbox credentials. Never commit this file.
```

Run a payment with the MCP server or the client, then [open a sandbox test report](https://github.com/bdmunnaua/bkash-agent-kit/issues/new?template=sandbox-report.yml). It's most useful to know:

1. Which `Authorization` format works: `Bearer <token>` or the raw token (`BKASH_AUTH_SCHEME=raw`)?
2. What the callback URL looks like: query parameter names and status values.
3. Any field or error code that differs from the docs.

Never paste credentials, tokens or real customer data in an issue.

## MCP tools

| Tool | Live API? | Purpose |
|---|---|---|
| `bkash_guide` | no | Current rules: overview, flow, tokens, callbacks, errors, refunds, v1-vs-v2, checklist |
| `bkash_explain_error` | no | Meaning of any bKash error code and how to react |
| `bkash_parse_callback` | no | Read `paymentId` and status from a callback URL and say what to do next |
| `bkash_create_payment` | yes | Create a payment and get the `bKashURL` |
| `bkash_execute_payment` | yes | Execute safely (falls back to Query on timeout) |
| `bkash_query_payment` | yes | Real current status |
| `bkash_search_transaction` | yes | Look up a transaction by `trxId` |
| `bkash_refund` | yes | Full or partial refund |
| `bkash_refund_status` | yes | Refund history |

## Using the client in your app

```ts
import { BkashClient, parseCallback } from "bkash-agent-kit";

// Create once per process and reuse (it holds the cached token).
const bkash = new BkashClient({
  username: process.env.BKASH_USERNAME!,
  password: process.env.BKASH_PASSWORD!,
  appKey: process.env.BKASH_APP_KEY!,
  appSecret: process.env.BKASH_APP_SECRET!,
  // environment: "production", baseUrl: process.env.BKASH_BASE_URL  ← from bKash onboarding
});

// Checkout
const payment = await bkash.createPayment({
  amount: "150.00",
  payerReference: customer.id,
  merchantInvoiceNumber: order.id,
  callbackURL: "https://shop.example.com/bkash/callback",
});
// save order.id ↔ payment.paymentId, then redirect to payment.bKashURL

// Callback route
const cb = parseCallback(req.url, "https://shop.example.com");
if (cb.status === "success" && cb.paymentId) {
  const result = await bkash.executePaymentSafely(cb.paymentId);
  if (result.paid) markOrderPaid(cb.paymentId, result.trxId);
}
```

Install from GitHub for now: `npm install github:bdmunnaua/bkash-agent-kit`.

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `BKASH_USERNAME`, `BKASH_PASSWORD`, `BKASH_APP_KEY`, `BKASH_APP_SECRET` | — | From bKash |
| `BKASH_ENV` | `sandbox` | `production` also needs the two variables below |
| `BKASH_BASE_URL` | sandbox URL | Required for production |
| `BKASH_ALLOW_PRODUCTION` | — | Must be `yes` for the MCP server to touch real money |
| `BKASH_AUTH_SCHEME` | `bearer` | `raw` sends the bare token, as bKash's cURL samples do |

## Roadmap

- [x] Tokenized Checkout V2 without agreement: create, execute, query, search, refund
- [x] Local bKash V2 simulator with a test checkout page
- [ ] Confirmed on the real bKash sandbox (help wanted)
- [ ] Tokenized **with agreement** (saved wallets) and Auth & Capture
- [ ] Webhook (Instant Payment Notification) verification
- [ ] Ready-made examples: Express, Next.js, Laravel, Django
- [ ] Nagad and SSLCommerz

## Contributing

Issues and pull requests are welcome, especially reports of real sandbox or production behaviour that differs from the docs.

```bash
npm install
npm test
npm run build
```

## License

MIT
