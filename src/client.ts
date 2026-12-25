import { BkashError, BkashTimeoutError, explainError } from "./errors.js";
import type {
  CreatePaymentInput,
  CreatePaymentResponse,
  ExecutePaymentResponse,
  QueryPaymentResponse,
  RefundInput,
  RefundResponse,
  RefundStatusResponse,
  SafeExecuteResult,
  SearchTransactionResponse,
  TokenResponse,
} from "./types.js";

/** Sandbox base URL, as printed in every V2 endpoint on https://developer.bka.sh */
export const SANDBOX_BASE_URL = "https://tokenized.sandbox.bka.sh/v2/tokenized-checkout";

export const PATHS = {
  grantToken: "/auth/grant-token",
  refreshToken: "/auth/refresh-token",
  createPayment: "/payment/create",
  executePayment: "/payment/execute",
  queryPayment: "/query/payment",
  searchTransaction: "/general/search-transaction",
  refund: "/refund/payment/transaction",
  refundStatus: "/refund/payment/status",
} as const;

export interface BkashConfig {
  username: string;
  password: string;
  appKey: string;
  appSecret: string;
  /** "sandbox" (default) or "production". */
  environment?: "sandbox" | "production";
  /**
   * Base URL including the version path. Optional for sandbox.
   * REQUIRED for production: copy it from the credentials bKash sends you.
   * This kit never guesses a production URL.
   */
  baseUrl?: string;
  /** Per-request timeout. bKash documents 30 seconds for every API. */
  timeoutMs?: number;
  /**
   * How to send the token. bKash's Authentication page says `Bearer <token>`,
   * while its cURL samples send the raw id_token. Default: "bearer".
   */
  authScheme?: "bearer" | "raw";
  /** Injected for tests. */
  fetch?: typeof fetch;
  /** Injected for tests. Milliseconds since epoch. */
  now?: () => number;
}

/** bKash blocks an app for one hour after more than 2 grant/refresh calls in an hour. */
const TOKEN_CALLS_PER_HOUR = 2;
const HOUR_MS = 60 * 60 * 1000;
/** Refresh at the 55th minute of a 60-minute token, as bKash recommends (50th–55th). */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

const SAFE_TEXT = /^[^<>&]*$/;
const AMOUNT = /^\d+(\.\d{1,2})?$/;

export function formatAmount(amount: number | string): string {
  const s = typeof amount === "number" ? String(amount) : amount.trim();
  if (!AMOUNT.test(s) || Number(s) <= 0) {
    throw new TypeError(`Invalid amount "${amount}": use a positive number with at most 2 decimal places, e.g. "150.50".`);
  }
  return Number(s).toFixed(2);
}

function checkText(field: string, value: string | undefined, max: number, required = true): void {
  if (value === undefined || value === "") {
    if (required) throw new TypeError(`${field} is required.`);
    return;
  }
  if (value.length > max) throw new TypeError(`${field} must be at most ${max} characters.`);
  if (!SAFE_TEXT.test(value)) throw new TypeError(`${field} must not contain <, > or & (bKash rejects them).`);
}

interface TokenState {
  idToken: string;
  refreshToken: string;
  expiresAt: number;
}

export class BkashClient {
  readonly baseUrl: string;
  readonly environment: "sandbox" | "production";
  private readonly cfg: Required<Pick<BkashConfig, "username" | "password" | "appKey" | "appSecret" | "timeoutMs" | "authScheme">>;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private token?: TokenState;
  private tokenInFlight?: Promise<string>;
  private tokenCallTimes: number[] = [];

  constructor(config: BkashConfig) {
    for (const k of ["username", "password", "appKey", "appSecret"] as const) {
      if (!config[k]) throw new TypeError(`BkashClient: "${k}" is required.`);
    }
    this.environment = config.environment ?? "sandbox";
    if (this.environment === "production" && !config.baseUrl) {
      throw new TypeError(
        'BkashClient: production needs an explicit baseUrl (from your bKash merchant onboarding). This kit never guesses the live URL.',
      );
    }
    const local = config.baseUrl ? /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//.test(config.baseUrl) : false;
    if (this.environment === "sandbox" && config.baseUrl && !config.baseUrl.includes("sandbox") && !local) {
      throw new TypeError('BkashClient: baseUrl looks like a live URL but environment is "sandbox". Set environment: "production" on purpose.');
    }
    this.baseUrl = (config.baseUrl ?? SANDBOX_BASE_URL).replace(/\/+$/, "");
    this.cfg = {
      username: config.username,
      password: config.password,
      appKey: config.appKey,
      appSecret: config.appSecret,
      timeoutMs: config.timeoutMs ?? 30_000,
      authScheme: config.authScheme ?? "bearer",
    };
    this.fetchImpl = config.fetch ?? globalThis.fetch.bind(globalThis);
    this.now = config.now ?? Date.now;
  }

  // ---------- low level ----------

  private async post<T>(endpoint: string, headers: Record<string, string>, body: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.cfg.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(this.baseUrl + endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted) throw new BkashTimeoutError(endpoint, this.cfg.timeoutMs);
      throw err;
    } finally {
      clearTimeout(timer);
    }

    const text = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      throw new BkashError(endpoint, String(res.status), `Non-JSON response: ${text.slice(0, 200)}`, text);
    }

    // V2 payment/refund APIs report errors as { externalCode, errorMessageEn, internalCode }.
    if (data.externalCode !== undefined && data.externalCode !== null) {
      throw new BkashError(
        endpoint,
        String(data.externalCode),
        String(data.errorMessageEn ?? ""),
        data,
        data.internalCode ? String(data.internalCode) : undefined,
      );
    }
    // Token APIs report { statusCode, statusMessage }; "0000" means success.
    if (data.statusCode !== undefined && String(data.statusCode) !== "0000") {
      throw new BkashError(endpoint, String(data.statusCode), String(data.statusMessage ?? ""), data);
    }
    if (!res.ok) {
      throw new BkashError(endpoint, String(res.status), explainError(String(res.status)).message, data);
    }
    return data as T;
  }

  private async authed<T>(endpoint: string, body: unknown): Promise<T> {
    const token = await this.getToken();
    const authorization = this.cfg.authScheme === "bearer" ? `Bearer ${token}` : token;
    return this.post<T>(endpoint, { Authorization: authorization, "X-App-Key": this.cfg.appKey }, body);
  }

  // ---------- tokens ----------

  private recordTokenCall(): void {
    const t = this.now();
    this.tokenCallTimes = this.tokenCallTimes.filter((x) => t - x < HOUR_MS);
    if (this.tokenCallTimes.length >= TOKEN_CALLS_PER_HOUR) {
      throw new Error(
        "Refusing to call grant/refresh token: already called 2 times in the last hour. bKash would block this app for 1 hour. Reuse the cached token instead of creating a new BkashClient per request.",
      );
    }
    this.tokenCallTimes.push(t);
  }

  private clearInFlight(p: Promise<string>): void {
    if (this.tokenInFlight === p) this.tokenInFlight = undefined;
  }

  private store(r: TokenResponse): string {
    const seconds = Number(r.expires_in ?? 3600) || 3600;
    this.token = { idToken: r.id_token, refreshToken: r.refresh_token, expiresAt: this.now() + seconds * 1000 };
    return r.id_token;
  }

  /** Returns a valid id_token, granting or refreshing only when needed. Safe to call concurrently. */
  async getToken(): Promise<string> {
    if (this.token && this.now() < this.token.expiresAt - REFRESH_MARGIN_MS) return this.token.idToken;
    if (this.tokenInFlight) return this.tokenInFlight;

    const creds = { username: this.cfg.username, password: this.cfg.password };
    const keys = { app_key: this.cfg.appKey, app_secret: this.cfg.appSecret };

    const pending = (async () => {
      if (this.token?.refreshToken) {
        this.recordTokenCall();
        try {
          const r = await this.post<TokenResponse>(PATHS.refreshToken, creds, { ...keys, refresh_token: this.token.refreshToken });
          return this.store(r);
        } catch (err) {
          // A rejected refresh token falls back to a fresh grant, if the hourly budget allows.
          if (!(err instanceof BkashError)) throw err;
        }
      }
      this.recordTokenCall();
      return this.store(await this.post<TokenResponse>(PATHS.grantToken, creds, keys));
    })();
    // Clear only after assignment: the body may throw synchronously (rate-limit guard),
    // and a finally inside it would run before this line and leave a stale rejected promise.
    this.tokenInFlight = pending;
    pending.then(
      () => this.clearInFlight(pending),
      () => this.clearInFlight(pending),
    );
    return pending;
  }

  // ---------- payments ----------

  /** Step 1: create a payment and send the customer to `bKashURL`. Never build that URL yourself. */
  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResponse> {
    checkText("payerReference", input.payerReference, 255);
    checkText("merchantInvoiceNumber", input.merchantInvoiceNumber, 255);
    checkText("subMerchantName", input.subMerchantName, 80, false);
    checkText("merchantAssociationInfo", input.merchantAssociationInfo, 255, false);
    let callback: URL;
    try {
      callback = new URL(input.callbackURL);
    } catch {
      throw new TypeError("callbackURL must be an absolute URL, e.g. https://shop.example.com/bkash/callback");
    }
    if (this.environment === "production" && callback.protocol !== "https:") {
      throw new TypeError("callbackURL must use https in production.");
    }
    const body: Record<string, string> = {
      payerReference: input.payerReference,
      callbackURL: input.callbackURL,
      amount: formatAmount(input.amount),
      currency: "BDT",
      intent: input.intent ?? "sale",
      merchantInvoiceNumber: input.merchantInvoiceNumber,
    };
    if (input.subMerchantName) body.subMerchantName = input.subMerchantName;
    if (input.merchantAssociationInfo) body.merchantAssociationInfo = input.merchantAssociationInfo;
    return this.authed<CreatePaymentResponse>(PATHS.createPayment, body);
  }

  /**
   * Step 2: finalize after the SUCCESS callback. A paymentId can be executed only once,
   * even if that attempt fails. Prefer `executePaymentSafely`.
   */
  async executePayment(paymentId: string): Promise<ExecutePaymentResponse> {
    if (!paymentId) throw new TypeError("paymentId is required.");
    return this.authed<ExecutePaymentResponse>(PATHS.executePayment, { paymentId });
  }

  async queryPayment(paymentId: string): Promise<QueryPaymentResponse> {
    if (!paymentId) throw new TypeError("paymentId is required.");
    return this.authed<QueryPaymentResponse>(PATHS.queryPayment, { paymentId });
  }

  async searchTransaction(trxId: string): Promise<SearchTransactionResponse> {
    if (!trxId) throw new TypeError("trxId is required.");
    return this.authed<SearchTransactionResponse>(PATHS.searchTransaction, { trxId });
  }

  /**
   * Execute, and if bKash times out, has a temporary error, or says it's already done,
   * fall back to Query Payment as bKash's docs require. Never executes twice.
   *
   * Mark the order paid only when `paid` is true.
   */
  async executePaymentSafely(paymentId: string): Promise<SafeExecuteResult> {
    try {
      const r = await this.executePayment(paymentId);
      return {
        paid: r.transactionStatus === "Completed",
        transactionStatus: r.transactionStatus,
        trxId: r.trxId,
        source: "execute",
        response: r,
        nextStep: r.transactionStatus === "Completed" ? "Mark the order as paid." : "Not paid. Query the payment before telling the customer.",
      };
    } catch (err) {
      const fallback =
        err instanceof BkashTimeoutError ||
        (err instanceof BkashError && (err.kind === "temporary" || err.kind === "already_done"));
      if (!fallback) throw err;
      const q = await this.queryPayment(paymentId);
      const paid = q.transactionStatus === "Completed";
      return {
        paid,
        transactionStatus: q.transactionStatus,
        trxId: q.trxId,
        source: "query",
        response: q,
        executeError: err instanceof Error ? err.message : String(err),
        nextStep: paid
          ? "Payment is complete. Mark the order as paid. Do not execute again."
          : q.transactionStatus === "Initiated"
            ? "Payment not completed. This paymentId is used up: start over with Create Payment (same order, new attempt)."
            : `Status is "${q.transactionStatus}". Do not mark paid; query again later.`,
      };
    }
  }

  // ---------- refunds ----------

  /** Up to 10 partial refunds per transaction, within 60 days, up to maxRefundableAmount. */
  async refund(input: RefundInput): Promise<RefundResponse> {
    if (!input.paymentId || !input.trxId) throw new TypeError("paymentId and trxId are both required.");
    checkText("sku", input.sku, 255);
    checkText("reason", input.reason, 255);
    return this.authed<RefundResponse>(PATHS.refund, {
      paymentId: input.paymentId,
      trxId: input.trxId,
      refundAmount: formatAmount(input.refundAmount),
      sku: input.sku,
      reason: input.reason,
    });
  }

  async refundStatus(paymentId: string, trxId: string): Promise<RefundStatusResponse> {
    if (!paymentId || !trxId) throw new TypeError("paymentId and trxId are both required.");
    return this.authed<RefundStatusResponse>(PATHS.refundStatus, { paymentId, trxId });
  }
}
