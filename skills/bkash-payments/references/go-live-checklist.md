# bKash go-live checklist

- [ ] Token cached server-side, refreshed around minute 55, never more than 2 grant/refresh calls per hour
- [ ] Credentials only on the server (env vars or secret store), never in frontend, mobile app or git
- [ ] Production base URL and credentials taken from bKash onboarding, not guessed
- [ ] Amount sent as a 2-decimal string, currency `BDT`, intent `sale`
- [ ] `merchantInvoiceNumber` unique per order; `orderId ↔ paymentId ↔ trxId` stored
- [ ] Customer redirected to `bKashURL` exactly as returned
- [ ] Callback route: executes only on success, safe to hit twice, never trusts the callback alone
- [ ] Execute is never retried; on timeout the code calls Query Payment
- [ ] `Completed` → paid; `Initiated` → new Create Payment
- [ ] Order marked paid only on `transactionStatus: "Completed"`
- [ ] `errorMessageEn` shown to the customer; error codes logged
- [ ] Refunds respect `maxRefundableAmount`, 10 partial refunds, 60 days; Refund Status checked after a timeout
- [ ] All callback URLs use HTTPS
- [ ] Sandbox tests passed: success, cancel, wrong PIN, insufficient balance, execute timeout, refund
