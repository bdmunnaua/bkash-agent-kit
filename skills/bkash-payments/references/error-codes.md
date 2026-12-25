# bKash error codes: how to react

Full list: https://developer.bka.sh/docs/payment-error-codes and https://developer.bka.sh/docs/refund-error-codes.
The bkash-agent-kit MCP tool `bkash_explain_error` covers every published code.

| Kind | Codes (examples) | What to do |
|---|---|---|
| Customer | 2009 invalid wallet, 2010/2011 invalid OTP/PIN, 2014 wrong PIN, 2015 PIN tries exceeded, 2018/2019 OTP/PIN timed out, 2023 insufficient balance, 2057 not a bKash account | Show `errorMessageEn`, let the customer start a new payment |
| Already done | 2029 duplicate, 2056 invalid payment state, 2062 / 2117 payment already completed, 2068 transaction completed, 2069 cancelled | Don't retry. Call Query Payment and use its status |
| Integration bug | 2001 invalid app key, 2002 invalid paymentId, 2006 invalid amount, 2007 currency, 2008 intent, 2025 invalid body, 2049 invalid callback URL, 2065 mandatory field missing | Fix the request or config |
| Temporary | 2003 process failed, 2020/2024 exception, 2064 mode unavailable, 503 maintenance | Query status first, retry later |
| Not permitted | 2035, 2037–2042, 2044, 2046, 2067, 2080–2082 | Stop; contact bKash merchant support |
| Refund | 2071 past the 60 days, 2072 amount not valid, 2073 invalid SKU, 2074 can't be reversed, 2075/2076 SKU or reason too long, 2077 invalid TrxID, 2127 not completed yet | Fix the input, or refuse the refund |

Token errors use `statusCode` (e.g. `9999` invalid credentials or system error). `"0000"` means success.
