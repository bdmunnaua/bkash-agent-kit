/**
 * Short, current rules for bKash Tokenized Checkout V2, served by the `bkash_guide` MCP tool.
 * Source: https://developer.bka.sh (Tokenized V2 docs). Keep in sync with skills/bkash-payments/.
 */
const topics = {
  overview: `bKash Tokenized Checkout V2 (without agreement) - one-time payment
Sandbox base URL: https://tokenized.sandbox.bka.sh/v2/tokenized-checkout
Production base URL: given by bKash at merchant onboarding. Never guess it.

All calls: POST, JSON, 30-second timeout.
Auth headers on payment calls: Authorization (token from Grant Token) + X-App-Key.

Flow:
1. Grant Token (cache it ~55 min)          POST /auth/grant-token
2. Create Payment -> paymentId, bKashURL   POST /payment/create
3. Redirect customer to bKashURL (customer enters wallet, OTP, PIN on bKash's page)
4. bKash redirects to your callback with status success / failure / cancel
5. On success only: Execute Payment         POST /payment/execute
6. Mark paid only if transactionStatus === "Completed"
If Execute times out: Query Payment         POST /query/payment

Other: Search Transaction POST /general/search-transaction, Refund POST /refund/payment/transaction,
Refund Status POST /refund/payment/status.
Use topics: flow, tokens, callbacks, errors, refunds, v1-vs-v2, checklist.`,

  flow: `Payment flow rules (V2)
- Create Payment body: payerReference, callbackURL, amount (string, 2 decimals), currency "BDT", intent "sale", merchantInvoiceNumber.
- payerReference / merchantInvoiceNumber: max 255 chars, must not contain < > &.
- Redirect with the bKashURL from the response, exactly as returned. Never build it.
- paymentId is valid 24 hours and can be EXECUTED ONLY ONCE, even if that attempt fails.
- Execute only after the success callback, from your server.
- Execute timed out or no response: call Query Payment.
    transactionStatus "Completed" -> paid, don't execute again.
    transactionStatus "Initiated" -> not paid; start a NEW Create Payment for the order.
- A timeout is not a failure. Never tell the customer "failed" until Query says so.
- Store orderId <-> paymentId <-> trxId. Guard against creating two payments for one order on retry.
- Never collect the customer's wallet PIN or OTP yourself.`,

  tokens: `Token rules (V2)
- Grant Token: POST /auth/grant-token, headers username + password, body { app_key, app_secret }.
- Returns id_token (lifetime expires_in, default 3600 s) and refresh_token (valid 30 days).
- Refresh at the 50th-55th minute: POST /auth/refresh-token, body { app_key, app_secret, refresh_token }.
- HARD LIMIT: at most 2 grant/refresh calls per hour. A 3rd blocks the app for ONE HOUR.
  => Cache the token server-side (memory/Redis/DB). Never grant a token per request or per serverless invocation.
- Token errors come as { statusCode, statusMessage }; "0000" = success.
- Keep app_secret, password and refresh_token server-side only.
- Header format: docs say "Authorization: Bearer <token>"; cURL samples send the raw id_token. Test both in sandbox if one is rejected.`,

  callbacks: `Callbacks (V2)
- You send one callbackURL. bKash returns successCallbackURL, failureCallbackURL and cancelledCallbackURL in the Create response.
- The customer's browser lands on one of them with the paymentId and a status.
- The callback is NOT proof of payment: anyone can open that URL. It only means "now call Execute".
- On success: call Execute (server-side). On failure/cancel: don't execute; offer a new payment.
- Make the handler idempotent: the same callback may be opened twice (refresh, back button).
- bKash also offers webhooks (Instant Payment Notification) for server-to-server status updates.`,

  errors: `Errors (V2)
- Payment and refund APIs return { internalCode, externalCode, errorMessageEn, errorMessageBn }.
- Token APIs return { statusCode, statusMessage }.
- Show errorMessageEn to the customer, not the code.
- Common: 2023 insufficient balance, 2014 wrong PIN, 2018/2019 OTP/PIN timeout (customer can retry with a new payment),
  2056 invalid payment state, 2062/2117 payment already completed (query, don't retry),
  2001 invalid app key, 2049 invalid callback URL, 2065 mandatory field missing, 503 maintenance.
- Use the bkash_explain_error tool for any code.`,

  refunds: `Refunds (V2)
- POST /refund/payment/transaction body { paymentId, trxId, refundAmount, sku, reason }.
- Up to 10 partial refunds per transaction, within 60 days, total <= maxRefundableAmount
  (maxRefundableAmount already excludes coupon discounts).
- Don't send the same refund again within 10 minutes.
- Refund timed out: call Refund Status (POST /refund/payment/status { paymentId, trxId }) and only retry if no matching refund exists.
- Refund-only errors: 2071 too late, 2072 amount not valid, 2073 invalid SKU, 2077 invalid TrxID, 2127 not completed yet.`,

  "v1-vs-v2": `Old (v1.2.0-beta) vs current (V2) - most tutorials and AI answers still show v1.2
                  v1.2.0-beta (old)                         V2 (current)
Base URL          .../v1.2.0-beta/tokenized/checkout        https://tokenized.sandbox.bka.sh/v2/tokenized-checkout
Token             /token/grant                              /auth/grant-token
Create            /create  (needs mode "0011")              /payment/create  (no mode field)
Execute           /execute                                  /payment/execute
Query             /payment/status                           /query/payment
Search            /general/searchTransaction                /general/search-transaction
Refund            /payment/refund                           /refund/payment/transaction
ID field          paymentID, trxID                          paymentId, trxId
Errors            statusCode / statusMessage                externalCode / errorMessageEn
Callbacks         one callbackURL + ?status=                success / failure / cancelled callback URLs
Refund amount     amount                                    refundAmount
If you see paymentID, mode "0011" or "/tokenized/checkout/create", the code targets the old API.`,

  checklist: `Before going live - checklist
[ ] Token cached server-side and refreshed at ~55 min; never more than 2 grant/refresh calls per hour
[ ] Credentials and app_secret only on the server, in env vars / secret store, never in the frontend or git
[ ] Amount sent as string with 2 decimals, currency "BDT", intent "sale"
[ ] merchantInvoiceNumber unique per order; order <-> paymentId <-> trxId stored
[ ] Redirect uses bKashURL exactly as returned
[ ] Callback handler executes only on success, is idempotent, and never trusts the callback alone
[ ] Execute timeout -> Query Payment -> Completed = paid / Initiated = new Create Payment
[ ] Order marked paid only on transactionStatus "Completed"
[ ] errorMessageEn shown to customers; codes logged
[ ] Refund flow checks maxRefundableAmount and uses Refund Status after timeouts
[ ] Production base URL and credentials come from bKash onboarding, https callback URLs
[ ] Tested in sandbox: success, cancel, wrong PIN, insufficient balance, execute timeout`,
} as const;

export type GuideTopic = keyof typeof topics;
export const GUIDE_TOPICS = Object.keys(topics) as GuideTopic[];

export function guide(topic: string): string {
  return topics[topic as GuideTopic] ?? `Unknown topic "${topic}". Topics: ${GUIDE_TOPICS.join(", ")}`;
}
