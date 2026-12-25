# bKash Tokenized Checkout V2: API reference (without agreement)

Source: https://developer.bka.sh (Tokenized V2). Verify there when in doubt.

- Sandbox base URL: `https://tokenized.sandbox.bka.sh/v2/tokenized-checkout`
- Production base URL: provided by bKash at onboarding.
- All endpoints: `POST`, `Content-Type: application/json`, 30-second timeout.
- Payment endpoints: headers `Authorization: <id_token>` and `X-App-Key: <app_key>`.
  The Authentication page shows `Authorization: Bearer <token>`. The cURL samples send the raw token. If one is rejected in sandbox, try the other.

## Grant Token: `/auth/grant-token`
Headers: `username`, `password`. Body: `app_key`, `app_secret`.
Response: `statusCode` ("0000"), `statusMessage`, `id_token`, `refresh_token` (valid 30 days), `expires_in` (default 3600), `token_type` ("Bearer").
**Max 2 grant/refresh calls per hour, or the app is blocked for 1 hour.**

## Refresh Token: `/auth/refresh-token`
Headers: `username`, `password`. Body: `app_key`, `app_secret`, `refresh_token`. Same response. Call at the 50th to 55th minute.

## Create Payment: `/payment/create`
| Field | Req | Notes |
|---|---|---|
| payerReference | yes | ≤255, no `<>&`. A wallet number here is pre-filled on bKash's page |
| callbackURL | yes | base URL; bKash derives the success, failure and cancelled URLs |
| amount | yes | e.g. `"150.00"` |
| currency | yes | `"BDT"` only |
| intent | yes | `"sale"` |
| merchantInvoiceNumber | yes | ≤255, no `<>&` |
| subMerchantName | no | aggregators only, ≤80 |
| merchantAssociationInfo | no | aggregators only, TLV, ≤255 |

Response: `paymentId` (valid 24 h, executable once), `paymentCreateTime`, `transactionStatus` ("Initiated"), `amount`, `currency`, `merchantInvoiceNumber`, `intent`, `bKashURL`, `callbackURL`, `successCallbackURL`, `failureCallbackURL`, `cancelledCallbackURL`, `signature`.

## Execute Payment: `/payment/execute`
Body: `paymentId`. Call only after the success callback.
Response: `paymentId`, `payerAccount`, `payerReference`, `paymentExecuteTime`, `trxId`, `merchantInvoiceNumber`, `transactionStatus` ("Completed"), `payerType`, `amount`, `currency`, `intent`, `creditedAmount`, `couponAmount`, `maxRefundableAmount`.
No response within 30 s → Query Payment.

## Query Payment: `/query/payment`
Body: `paymentId`.
Response: `paymentId`, `verificationStatus` ("Complete"/"Incomplete"), `transactionStatus` ("Completed", or "Initiated" after a cancelled or failed verification), `trxId` (once completed), `amount`, `currency`, `intent`, **`merchantInvoice`** (not `merchantInvoiceNumber`), `payerAccount`, `payerType`, timestamps, `serviceFee`, `creditedAmount`, `couponAmount`, `maxRefundableAmount`.

## Search Transaction: `/general/search-transaction`
Body: `trxId`. Response: `trxId`, `transactionStatus`, `transactionType`, `amount`, `currency`, `payerAccount`, `organizationAccount`, `initiationTime`, `completedTime`, `serviceFee`, `creditedAmount`, `couponAmount`, `merchantShareAmount`, `maxRefundableAmount`.

## Refund: `/refund/payment/transaction`
Body: `paymentId`, `trxId` (original), `refundAmount` (≤ maxRefundableAmount, 2 decimals), `sku` (≤255), `reason` (≤255).
Limits: up to 10 partial refunds, within 60 days, no duplicate within 10 minutes.
Response: `originalTrxId`, `refundTrxId`, `refundTransactionStatus` ("Completed"), `originalTrxAmount`, `refundAmount`, `currency`, `completedTime`, `sku`, `reason`.
No response within 30 s → Refund Status, and retry only if no matching refund is listed.

## Refund Status: `/refund/payment/status`
Body: `paymentId`, `trxId`. Response: `originalTrxId`, `originalTrxAmount`, `originalTrxCompletedTime`, `refundTransactions[]` (`refundTrxId`, `refundTransactionStatus`, `refundAmount`, `completedTime`).

## Error format
Payment and refund APIs: `{ internalCode, externalCode, errorMessageEn, errorMessageBn }`.
Token APIs: `{ statusCode, statusMessage }`.
