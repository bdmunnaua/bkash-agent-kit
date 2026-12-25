/**
 * A local simulator of the bKash Tokenized Checkout V2 API (without agreement).
 *
 * Built from the public docs at https://developer.bka.sh, NOT from the real servers.
 * Use it to develop and test without credentials; always confirm on the real
 * bKash sandbox before going live. Where the docs are silent (for example the exact
 * callback query string, or the error for the token rate limit), behaviour here is a
 * documented guess, marked "ASSUMPTION".
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { ERROR_CODES } from "./errors.js";

export const SIMULATOR_CREDENTIALS = {
  username: "sim-user",
  password: "sim-pass",
  appKey: "sim-app-key",
  appSecret: "sim-app-secret",
} as const;

export type CheckoutOutcome = "success" | "cancel" | "failure" | "insufficient_balance" | "slow_execute";

export interface SimulatorOptions {
  port?: number;
  host?: string;
  credentials?: { username: string; password: string; appKey: string; appSecret: string };
  /** Delay before answering Execute when the customer picked "slow_execute". Default 35 s (over bKash's 30 s timeout). */
  slowExecuteDelayMs?: number;
  /** bKash allows 2 grant/refresh calls per hour. Default 2. */
  maxTokenCallsPerHour?: number;
  /** Token lifetime in seconds. Default 3600. */
  tokenLifetimeSeconds?: number;
  /** Log requests to stderr. */
  log?: boolean;
}

export interface Simulator {
  /** e.g. http://127.0.0.1:4099 */
  url: string;
  /** Pass this as BkashClient baseUrl, e.g. http://127.0.0.1:4099/v2/tokenized-checkout */
  baseUrl: string;
  credentials: { username: string; password: string; appKey: string; appSecret: string };
  /** Act as the customer on the bKash page, without a browser. Returns the callback URL bKash would redirect to. */
  completeCheckout(paymentId: string, outcome?: CheckoutOutcome): string;
  close(): Promise<void>;
}

interface Payment {
  paymentId: string;
  amount: string;
  payerReference: string;
  merchantInvoiceNumber: string;
  callbackURL: string;
  intent: string;
  subMerchantName?: string;
  createdAt: Date;
  executedAt?: Date;
  transactionStatus: "Initiated" | "Completed";
  verificationStatus: "Incomplete" | "Complete";
  outcome?: CheckoutOutcome;
  executeAttempted: boolean;
  trxId?: string;
  refunds: Array<{ refundTrxId: string; refundAmount: string; completedTime: string; at: number; sku: string; reason: string }>;
}

const PREFIX = "/v2/tokenized-checkout";
const SAFE = /^[^<>&]*$/;
const AMOUNT = /^\d+(\.\d{1,2})?$/;
const id = (prefix: string, n = 10) => prefix + randomBytes(n).toString("hex").slice(0, n).toUpperCase();

/** bKash timestamp style, e.g. 2026-09-20T14:36:43:885 GMT+0600 */
function bkTime(d: Date): string {
  const t = new Date(d.getTime() + 6 * 3600_000);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}T${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}:${p(t.getUTCMilliseconds(), 3)} GMT+0600`;
}

function apiError(code: string, internalCode = "simulated_error") {
  return { internalCode, externalCode: code, errorMessageEn: ERROR_CODES.get(code)?.message ?? "Error", errorMessageBn: null };
}

function callbackFor(p: Payment, status: "success" | "failure" | "cancel"): string {
  // ASSUMPTION: bKash appends paymentId and status as query parameters.
  const u = new URL(p.callbackURL);
  u.searchParams.set("paymentId", p.paymentId);
  u.searchParams.set("status", status);
  return u.toString();
}

function money(n: number): string {
  return n.toFixed(2);
}

function checkoutPage(p: Payment): string {
  const btn = (o: CheckoutOutcome, label: string, color: string) =>
    `<a class="b" style="background:${color}" href="/checkout/${p.paymentId}/complete?outcome=${o}">${label}</a>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>bKash simulator - pay ৳${p.amount}</title>
<style>body{font-family:system-ui,sans-serif;background:#fdf2f8;margin:0;display:grid;place-items:center;min-height:100vh}
.c{background:#fff;border-radius:16px;padding:28px;max-width:380px;box-shadow:0 10px 30px rgba(226,19,110,.15)}
h1{color:#e2136e;font-size:20px;margin:0 0 4px}.m{color:#555;font-size:14px;margin:0 0 18px}.amt{font-size:32px;font-weight:700;margin:8px 0 18px}
.b{display:block;color:#fff;text-decoration:none;padding:12px;border-radius:10px;margin:8px 0;text-align:center;font-weight:600}
.n{font-size:12px;color:#888;margin-top:16px}</style></head><body><div class="c">
<h1>bKash simulator</h1><p class="m">Not real bKash. No money moves.</p>
<div>Invoice: <b>${p.merchantInvoiceNumber}</b></div><div class="amt">৳ ${p.amount}</div>
${btn("success", "Pay (success)", "#e2136e")}
${btn("insufficient_balance", "Fail: insufficient balance", "#9333ea")}
${btn("failure", "Fail: wrong PIN", "#b45309")}
${btn("cancel", "Cancel", "#6b7280")}
${btn("slow_execute", "Pay, but Execute times out", "#0e7490")}
<p class="n">On real bKash the customer types wallet number, OTP and PIN here. Your server never sees them.</p>
</div></body></html>`;
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}

export async function startSimulator(options: SimulatorOptions = {}): Promise<Simulator> {
  const creds = options.credentials ?? { ...SIMULATOR_CREDENTIALS };
  const slowDelay = options.slowExecuteDelayMs ?? 35_000;
  const maxTokenCalls = options.maxTokenCallsPerHour ?? 2;
  const lifetime = options.tokenLifetimeSeconds ?? 3600;

  const tokens = new Map<string, number>(); // id_token -> expiresAt
  const refreshTokens = new Set<string>();
  let tokenCalls: number[] = [];
  let blockedUntil = 0;
  const payments = new Map<string, Payment>();
  const byTrx = new Map<string, Payment>();
  const pendingTimers = new Set<NodeJS.Timeout>();

  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    const isHtml = typeof body === "string";
    res.writeHead(status, { "Content-Type": isHtml ? "text/html; charset=utf-8" : "application/json", ...headers });
    res.end(isHtml ? body : JSON.stringify(body));
  };

  const issueToken = () => {
    const idToken = "sim." + randomBytes(24).toString("base64url");
    const refresh = "simr." + randomBytes(24).toString("base64url");
    tokens.set(idToken, Date.now() + lifetime * 1000);
    refreshTokens.add(refresh);
    return { statusCode: "0000", statusMessage: "Successful", token_type: "Bearer", id_token: idToken, refresh_token: refresh, expires_in: lifetime };
  };

  /** Returns an error body, or undefined when the token budget allows another call. */
  const tokenBudget = () => {
    const now = Date.now();
    if (now < blockedUntil) {
      // ASSUMPTION: the docs say "returns an error and blocks the app for one hour" without naming the code.
      return { statusCode: "9999", statusMessage: "Token API rate limit exceeded. App blocked for one hour (simulated)." };
    }
    tokenCalls = tokenCalls.filter((t) => now - t < 3600_000);
    if (tokenCalls.length >= maxTokenCalls) {
      blockedUntil = now + 3600_000;
      return { statusCode: "9999", statusMessage: "Token API rate limit exceeded. App blocked for one hour (simulated)." };
    }
    tokenCalls.push(now);
    return undefined;
  };

  const authorized = (req: IncomingMessage) => {
    if (req.headers["x-app-key"] !== creds.appKey) return apiError("2001", "invalid_app_key");
    const raw = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    const exp = tokens.get(raw);
    if (!exp || exp < Date.now()) return apiError("2079", "invalid_token");
    return undefined;
  };

  const paymentView = (p: Payment) => ({
    paymentId: p.paymentId,
    verificationStatus: p.verificationStatus,
    payerReference: p.payerReference,
    payerAccount: p.outcome ? "01770000000" : undefined,
    payerType: "Customer",
    trxId: p.trxId,
    paymentCreateTime: bkTime(p.createdAt),
    paymentExecuteTime: p.executedAt ? bkTime(p.executedAt) : undefined,
    amount: p.amount,
    currency: "BDT",
    intent: p.intent,
    merchantInvoice: p.merchantInvoiceNumber,
    transactionStatus: p.transactionStatus,
    subMerchantName: p.subMerchantName,
    serviceFee: p.trxId ? "0.00" : undefined,
    creditedAmount: p.trxId ? p.amount : undefined,
    maxRefundableAmount: money(Number(p.amount) - p.refunds.reduce((s, r) => s + Number(r.refundAmount), 0)),
  });

  function completeCheckout(paymentId: string, outcome: CheckoutOutcome = "success"): string {
    const p = payments.get(paymentId);
    if (!p) throw new Error(`Unknown paymentId ${paymentId}`);
    if (p.executeAttempted || p.outcome) return callbackFor(p, p.outcome === "cancel" ? "cancel" : p.verificationStatus === "Complete" ? "success" : "failure");
    p.outcome = outcome;
    if (outcome === "success" || outcome === "slow_execute") {
      p.verificationStatus = "Complete";
      return callbackFor(p, "success");
    }
    return callbackFor(p, outcome === "cancel" ? "cancel" : "failure");
  }

  const handlers: Record<string, (req: IncomingMessage, body: Record<string, unknown>, res: ServerResponse) => unknown | Promise<unknown>> = {
    "/auth/grant-token": (req, b) => {
      if (req.headers.username !== creds.username || req.headers.password !== creds.password || b.app_key !== creds.appKey || b.app_secret !== creds.appSecret) {
        return {
          statusCode: "9999",
          statusMessage: "Invalid or unrecognized access credentials. Please make sure that you are using the correct access credentials issued by the Admin.",
        };
      }
      return tokenBudget() ?? issueToken();
    },

    "/auth/refresh-token": (req, b) => {
      if (req.headers.username !== creds.username || req.headers.password !== creds.password || b.app_key !== creds.appKey || b.app_secret !== creds.appSecret) {
        return { statusCode: "9999", statusMessage: "Invalid or unrecognized access credentials." };
      }
      if (!refreshTokens.has(String(b.refresh_token))) return { statusCode: "9999", statusMessage: "Invalid refresh token" };
      const limited = tokenBudget();
      if (limited) return limited;
      refreshTokens.delete(String(b.refresh_token));
      return issueToken();
    },

    "/payment/create": (req, b) => {
      const auth = authorized(req);
      if (auth) return auth;
      for (const f of ["payerReference", "callbackURL", "amount", "currency", "intent", "merchantInvoiceNumber"]) {
        if (b[f] === undefined || b[f] === "") return apiError("2065", "mandatory_field_missing");
      }
      const amount = String(b.amount);
      if (!AMOUNT.test(amount) || Number(amount) <= 0) return apiError("2006");
      if (b.currency !== "BDT") return apiError("2007");
      if (b.intent !== "sale" && b.intent !== "authorization") return apiError("2008");
      if (String(b.payerReference).length > 255 || !SAFE.test(String(b.payerReference))) return apiError("2048");
      if (String(b.merchantInvoiceNumber).length > 255 || !SAFE.test(String(b.merchantInvoiceNumber))) return apiError("2031");
      try {
        const u = new URL(String(b.callbackURL));
        if (!/^https?:$/.test(u.protocol)) throw new Error();
      } catch {
        return apiError("2049");
      }
      const host = req.headers.host ?? "127.0.0.1";
      const p: Payment = {
        paymentId: "TR0011" + id("", 6) + Date.now(),
        amount: money(Number(amount)),
        payerReference: String(b.payerReference),
        merchantInvoiceNumber: String(b.merchantInvoiceNumber),
        callbackURL: String(b.callbackURL),
        intent: String(b.intent),
        subMerchantName: b.subMerchantName ? String(b.subMerchantName) : undefined,
        createdAt: new Date(),
        transactionStatus: "Initiated",
        verificationStatus: "Incomplete",
        executeAttempted: false,
        refunds: [],
      };
      payments.set(p.paymentId, p);
      return {
        paymentId: p.paymentId,
        paymentCreateTime: bkTime(p.createdAt),
        transactionStatus: p.transactionStatus,
        amount: p.amount,
        currency: "BDT",
        intent: p.intent,
        merchantInvoiceNumber: p.merchantInvoiceNumber,
        bKashURL: `http://${host}/checkout/${p.paymentId}`,
        callbackURL: p.callbackURL,
        successCallbackURL: callbackFor(p, "success"),
        failureCallbackURL: callbackFor(p, "failure"),
        cancelledCallbackURL: callbackFor(p, "cancel"),
        signature: "sim-" + randomBytes(8).toString("hex"),
      };
    },

    "/payment/execute": async (req, b) => {
      const auth = authorized(req);
      if (auth) return auth;
      const p = payments.get(String(b.paymentId ?? ""));
      if (!p) return apiError("2002", "invalid_payment_id");
      if (p.executeAttempted) return p.transactionStatus === "Completed" ? apiError("2117") : apiError("2056");
      p.executeAttempted = true; // a paymentId can be executed only once, whatever the result
      if (p.verificationStatus !== "Complete") {
        return p.outcome === "insufficient_balance" ? apiError("2023") : p.outcome === "failure" ? apiError("2014") : apiError("2056");
      }
      p.transactionStatus = "Completed";
      p.executedAt = new Date();
      p.trxId = id("SIM", 7);
      byTrx.set(p.trxId, p);
      if (p.outcome === "slow_execute") {
        await new Promise<void>((r) => {
          const t = setTimeout(() => (pendingTimers.delete(t), r()), slowDelay);
          pendingTimers.add(t);
        });
      }
      const v = paymentView(p);
      return { ...v, merchantInvoiceNumber: p.merchantInvoiceNumber, merchantInvoice: undefined, couponAmount: "0.00" };
    },

    "/query/payment": (req, b) => {
      const auth = authorized(req);
      if (auth) return auth;
      const p = payments.get(String(b.paymentId ?? ""));
      return p ? paymentView(p) : apiError("2002", "invalid_payment_id");
    },

    "/general/search-transaction": (req, b) => {
      const auth = authorized(req);
      if (auth) return auth;
      const p = byTrx.get(String(b.trxId ?? ""));
      if (!p) return apiError("2002", "invalid_payment_id");
      const v = paymentView(p);
      return {
        trxId: p.trxId,
        initiationTime: v.paymentExecuteTime,
        completedTime: v.paymentExecuteTime,
        transactionType: "bKash Tokenized Checkout via API",
        payerAccount: "8801770000000",
        transactionStatus: "Completed",
        amount: p.amount,
        currency: "BDT",
        organizationAccount: "01700000000",
        serviceFee: "0.00",
        payerType: "Customer",
        creditedAmount: p.amount,
        maxRefundableAmount: v.maxRefundableAmount,
      };
    },

    "/refund/payment/transaction": (req, b) => {
      const auth = authorized(req);
      if (auth) return auth;
      const p = payments.get(String(b.paymentId ?? ""));
      if (!p) return apiError("2002", "invalid_payment_id");
      if (p.transactionStatus !== "Completed") return apiError("2127");
      if (String(b.trxId) !== p.trxId) return apiError("2077");
      if (!b.sku) return apiError("2073");
      if (!b.reason) return apiError("2078");
      if (String(b.sku).length > 255) return apiError("2075");
      if (String(b.reason).length > 255) return apiError("2076");
      const amt = String(b.refundAmount ?? "");
      const remaining = Number(paymentView(p).maxRefundableAmount);
      if (!AMOUNT.test(amt) || Number(amt) <= 0 || Number(amt) > remaining + 1e-9) return apiError("2072", "refund_amount_exceed_payment_amount");
      if (p.refunds.length >= 10) return apiError("2074");
      if (p.executedAt && Date.now() - p.executedAt.getTime() > 60 * 86400_000) return apiError("2071");
      const now = Date.now();
      // ASSUMPTION: the docs say "no duplicate refund within 10 min" without naming the code.
      if (p.refunds.some((r) => r.refundAmount === money(Number(amt)) && now - r.at < 600_000)) return apiError("2029");
      const r = { refundTrxId: id("SIMR", 6), refundAmount: money(Number(amt)), completedTime: bkTime(new Date()), at: now, sku: String(b.sku), reason: String(b.reason) };
      p.refunds.push(r);
      return {
        originalTrxId: p.trxId,
        refundTrxId: r.refundTrxId,
        refundTransactionStatus: "Completed",
        originalTrxAmount: p.amount,
        refundAmount: r.refundAmount,
        currency: "BDT",
        completedTime: r.completedTime,
        sku: r.sku,
        reason: r.reason,
      };
    },

    "/refund/payment/status": (req, b) => {
      const auth = authorized(req);
      if (auth) return auth;
      const p = payments.get(String(b.paymentId ?? ""));
      if (!p) return apiError("2002", "invalid_payment_id");
      if (String(b.trxId) !== p.trxId) return apiError("3045", "ERROR_REFUND_TRANSACTION_ID_MISMATCH");
      return {
        originalTrxId: p.trxId,
        originalTrxAmount: p.amount,
        originalTrxCompletedTime: p.executedAt ? bkTime(p.executedAt) : undefined,
        refundTransactions: p.refunds.map(({ refundTrxId, refundAmount, completedTime }) => ({
          refundTrxId,
          refundTransactionStatus: "Completed",
          refundAmount,
          completedTime,
        })),
      };
    },
  };

  const server: Server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://sim");
      if (options.log) console.error(`[bkash-sim] ${req.method} ${url.pathname}`);

      if (req.method === "GET" && url.pathname === "/") {
        return send(res, 200, `<p>bKash V2 simulator. API base: <code>${PREFIX}</code></p>`);
      }
      const checkout = url.pathname.match(/^\/checkout\/([^/]+)(\/complete)?$/);
      if (req.method === "GET" && checkout) {
        const p = payments.get(decodeURIComponent(checkout[1]));
        if (!p) return send(res, 404, "<p>Unknown or expired payment.</p>");
        if (!checkout[2]) return send(res, 200, checkoutPage(p));
        const outcome = (url.searchParams.get("outcome") ?? "success") as CheckoutOutcome;
        return send(res, 302, "", { Location: completeCheckout(p.paymentId, outcome) });
      }

      if (req.method === "POST" && url.pathname.startsWith(PREFIX)) {
        const handler = handlers[url.pathname.slice(PREFIX.length)];
        if (!handler) return send(res, 404, { statusCode: "404", statusMessage: "Not found" });
        const body = await readJson(req);
        if (body === undefined) return send(res, 200, apiError("2025", "invalid_request_body"));
        return send(res, 200, await handler(req, body, res));
      }
      send(res, 404, { statusCode: "404", statusMessage: "Not found" });
    } catch (err) {
      send(res, 500, apiError("2020"));
      if (options.log) console.error(err);
    }
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 4099, options.host ?? "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const url = `http://${options.host ?? "127.0.0.1"}:${port}`;

  return {
    url,
    baseUrl: url + PREFIX,
    credentials: creds,
    completeCheckout,
    close: () =>
      new Promise<void>((resolve) => {
        for (const t of pendingTimers) clearTimeout(t);
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
