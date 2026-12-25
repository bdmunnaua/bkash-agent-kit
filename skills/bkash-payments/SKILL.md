---
name: bkash-payments
description: Integrate bKash (Bangladesh mobile wallet) payments correctly using the current Tokenized Checkout V2 API - create, execute, query, refund, callbacks, token caching and error handling. Use whenever the user wants to add bKash checkout, accept bKash payments, fix a bKash integration, handle bKash callbacks or refunds, migrate from bKash v1.2.0-beta, or mentions bka.sh, paymentId/paymentID or bKash error codes.
---

# bKash payments (Tokenized Checkout V2)

Most bKash tutorials, Stack Overflow answers and AI training data describe the **old v1.2.0-beta API**. The current API is **V2**, with different paths, field names and error format. Code written from memory is usually wrong. Follow this skill, and read `references/` when you need detail.

## Before writing code

1. Find what the project already uses: search for `bka.sh`, `paymentID`, `tokenized/checkout`, `"0011"`. If you find those, it targets v1.2. Read `references/v1-to-v2-migration.md` before touching it.
2. Ask which product the merchant has, if unclear. This skill covers **Tokenized Checkout without agreement** (one-time payments), the most common one. Agreement / Auth & Capture flows exist but are not covered here yet.
3. If the `bkash` MCP server (from bkash-agent-kit) is connected, use `bkash_guide` and test calls against the sandbox instead of guessing.
4. No sandbox credentials yet? Run the bundled simulator (`npx bkash-simulator`, or `npm run simulator` in the kit) and point `BKASH_BASE_URL` at it. Write tests for success, cancel, failed verification and Execute timeout against it. Confirm on the real sandbox before going live.

## The flow (server-side only)

```
Grant Token ─► Create Payment ─► redirect to bKashURL ─► callback ─► Execute Payment ─► paid?
   (cache)        paymentId                        status=success      Completed?
                                                                      timeout ─► Query Payment
```

| Step | Endpoint (POST, base `https://tokenized.sandbox.bka.sh/v2/tokenized-checkout`) | Body |
|---|---|---|
| Grant token | `/auth/grant-token` (headers `username`, `password`) | `{ app_key, app_secret }` |
| Refresh token | `/auth/refresh-token` (headers `username`, `password`) | `{ app_key, app_secret, refresh_token }` |
| Create | `/payment/create` | `{ payerReference, callbackURL, amount, currency: "BDT", intent: "sale", merchantInvoiceNumber }` |
| Execute | `/payment/execute` | `{ paymentId }` |
| Query | `/query/payment` | `{ paymentId }` |
| Search | `/general/search-transaction` | `{ trxId }` |
| Refund | `/refund/payment/transaction` | `{ paymentId, trxId, refundAmount, sku, reason }` |
| Refund status | `/refund/payment/status` | `{ paymentId, trxId }` |

Payment calls send `Authorization` (the `id_token`) and `X-App-Key`. Every call has a 30 s timeout.

The production base URL comes from bKash at merchant onboarding. **Never invent it**: read it from configuration.

## Rules that break real integrations

1. **Token budget: max 2 grant/refresh calls per hour.** A third call blocks the app for one hour. Cache the token server-side (memory, Redis or DB) and refresh around minute 55. Never grant a token per request, per serverless invocation or in a loop.
2. **A paymentId can be executed once.** Even a failed execute uses it up. Never auto-retry Execute.
3. **A timeout is not a failure.** If Execute doesn't answer, call Query Payment:
   `Completed` → paid, don't execute again. `Initiated` → not paid, start a **new** Create Payment for the order.
4. **The callback is not proof of payment.** Anyone can open the success URL. It only means "call Execute now". Mark the order paid only when Execute or Query returns `transactionStatus: "Completed"`.
5. **Use `bKashURL` exactly as returned.** Never build or modify it.
6. **Never collect the customer's wallet PIN or OTP.** The customer enters them on bKash's page.
7. **Secrets stay on the server.** `app_secret`, `password` and `refresh_token` go in env vars or a secret store, never in frontend code, mobile apps or git.
8. **Amounts**: string with 2 decimals (`"150.00"`), currency `"BDT"`. Text fields max 255 chars and must not contain `<`, `>` or `&`.
9. **Idempotency**: one order → one active payment. Store `orderId ↔ paymentId ↔ trxId`, make the callback handler safe to hit twice, and keep `merchantInvoiceNumber` unique per order.
10. **Errors**: V2 payment and refund errors are `{ externalCode, errorMessageEn }`. Token errors are `{ statusCode, statusMessage }` with `"0000"` = success. Show `errorMessageEn` to the customer and log the code. See `references/error-codes.md`.

## Using the TypeScript client (Node.js projects)

If the project is Node/TypeScript, prefer the tested client over hand-written HTTP:

```ts
import { BkashClient, parseCallback } from "bkash-agent-kit";

// Create ONCE per process and reuse it. It caches the token and respects the 2-per-hour limit.
const bkash = new BkashClient({
  username: process.env.BKASH_USERNAME!,
  password: process.env.BKASH_PASSWORD!,
  appKey: process.env.BKASH_APP_KEY!,
  appSecret: process.env.BKASH_APP_SECRET!,
  environment: process.env.BKASH_ENV === "production" ? "production" : "sandbox",
  baseUrl: process.env.BKASH_BASE_URL, // required for production
});

// Checkout
const p = await bkash.createPayment({
  amount: order.total, payerReference: order.customerId,
  merchantInvoiceNumber: order.id, callbackURL: `${BASE}/bkash/callback`,
});
await db.orders.update(order.id, { bkashPaymentId: p.paymentId });
redirect(p.bKashURL);

// Callback route
const cb = parseCallback(req.url, BASE);
if (cb.status === "success" && cb.paymentId) {
  const r = await bkash.executePaymentSafely(cb.paymentId); // falls back to Query on timeout
  if (r.paid) await db.orders.markPaid(cb.paymentId, r.trxId);
}
```

For other languages (PHP/Laravel, Python, Go…), implement the same flow by hand and follow every rule above. `references/api-v2.md` has full request and response fields.

## Verify before you say it's done

- Run a sandbox payment end to end: success, cancel, and a failed verification.
- Check the order is marked paid **only** after `Completed`.
- Simulate an Execute timeout and confirm the code queries instead of retrying.
- Confirm no secret is in frontend code or committed files.
- Walk through `references/go-live-checklist.md` before production.
