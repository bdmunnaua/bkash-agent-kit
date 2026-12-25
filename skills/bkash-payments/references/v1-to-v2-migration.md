# Migrating from bKash v1.2.0-beta to V2

Signs that code targets the old API: `v1.2.0-beta` in the URL, `/tokenized/checkout/create`, `mode: "0011"`, `paymentID` / `trxID` (capital ID), errors read from `statusCode` on payment calls.

| | v1.2.0-beta (old) | V2 (current) |
|---|---|---|
| Sandbox base | `https://tokenized.sandbox.bka.sh/v1.2.0-beta/tokenized/checkout` | `https://tokenized.sandbox.bka.sh/v2/tokenized-checkout` |
| Grant token | `/token/grant` | `/auth/grant-token` |
| Refresh token | `/token/refresh` | `/auth/refresh-token` |
| Create | `/create` with `mode: "0011"` | `/payment/create`, no `mode` |
| Execute | `/execute` | `/payment/execute` |
| Query | `/payment/status` | `/query/payment` |
| Search | `/general/searchTransaction` | `/general/search-transaction` |
| Refund | `/payment/refund` (`amount`) | `/refund/payment/transaction` (`refundAmount`) |
| Refund status | `/payment/refund` with only ids | `/refund/payment/status` |
| IDs | `paymentID`, `trxID` | `paymentId`, `trxId` |
| Payment errors | `statusCode`, `statusMessage` | `externalCode`, `errorMessageEn` |
| Callbacks | single `callbackURL`, status in query string | `successCallbackURL`, `failureCallbackURL`, `cancelledCallbackURL` returned by Create |
| Partial refunds | limited | up to 10, within 60 days |

The old column is based on the earlier public bKash docs. Confirm against your merchant's current credentials and documentation.

## Migration steps
1. Put the base URL in config and switch it to V2.
2. Rename every endpoint path.
3. Rename `paymentID` → `paymentId` and `trxID` → `trxId` everywhere, including your database columns or mappers. Query returns `merchantInvoice`, not `merchantInvoiceNumber`.
4. Remove `mode` from Create.
5. Update error parsing: read `externalCode` / `errorMessageEn` for payment and refund calls. Keep `statusCode` for token calls.
6. Update the callback route to accept both `paymentId` and `paymentID` during the switch.
7. Re-test the whole flow in the sandbox, including the timeout → Query path.
