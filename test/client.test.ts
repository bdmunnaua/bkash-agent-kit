import { describe, expect, it } from "vitest";
import { BkashClient, BkashError, BkashTimeoutError, SANDBOX_BASE_URL, formatAmount } from "../src/index.js";

type Call = { url: string; headers: Record<string, string>; body: any };
type Handler = (call: Call) => { status?: number; body: unknown } | "hang";

function fakeFetch(handler: Handler) {
  const calls: Call[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      headers: init?.headers as Record<string, string>,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const out = handler(call);
    if (out === "hang") {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    }
    return new Response(JSON.stringify(out.body), { status: out.status ?? 200 });
  }) as typeof fetch;
  return { impl, calls };
}

const token = { statusCode: "0000", statusMessage: "Successful", id_token: "ID1", refresh_token: "R1", expires_in: 3600, token_type: "Bearer" };
const creds = { username: "u", password: "p", appKey: "k", appSecret: "s" };

function route(routes: Record<string, Handler | { status?: number; body: unknown }>): Handler {
  return (call) => {
    const path = call.url.replace(SANDBOX_BASE_URL, "");
    const r = routes[path];
    if (!r) throw new Error("unexpected call " + path);
    return typeof r === "function" ? r(call) : r;
  };
}

describe("BkashClient", () => {
  it("grants a token once and sends V2 headers", async () => {
    const f = fakeFetch(
      route({
        "/auth/grant-token": { body: token },
        "/query/payment": { body: { paymentId: "P1", transactionStatus: "Completed", amount: "10.00", currency: "BDT", intent: "sale" } },
      }),
    );
    const c = new BkashClient({ ...creds, fetch: f.impl });
    await c.queryPayment("P1");
    await c.queryPayment("P1");
    expect(f.calls.filter((x) => x.url.endsWith("/auth/grant-token"))).toHaveLength(1);
    const grant = f.calls[0];
    expect(grant.headers.username).toBe("u");
    expect(grant.body).toEqual({ app_key: "k", app_secret: "s" });
    const q = f.calls[1];
    expect(q.headers.Authorization).toBe("Bearer ID1");
    expect(q.headers["X-App-Key"]).toBe("k");
    expect(q.body).toEqual({ paymentId: "P1" });
  });

  it("supports the raw token header used in bKash's cURL samples", async () => {
    const f = fakeFetch(route({ "/auth/grant-token": { body: token }, "/query/payment": { body: { transactionStatus: "Initiated" } } }));
    const c = new BkashClient({ ...creds, authScheme: "raw", fetch: f.impl });
    await c.queryPayment("P1");
    expect(f.calls[1].headers.Authorization).toBe("ID1");
  });

  it("shares one token request between concurrent calls", async () => {
    const f = fakeFetch(route({ "/auth/grant-token": { body: token }, "/query/payment": { body: { transactionStatus: "Initiated" } } }));
    const c = new BkashClient({ ...creds, fetch: f.impl });
    await Promise.all([c.queryPayment("A"), c.queryPayment("B"), c.queryPayment("C")]);
    expect(f.calls.filter((x) => x.url.endsWith("/auth/grant-token"))).toHaveLength(1);
  });

  it("refreshes at minute 55 with the refresh_token", async () => {
    let now = 0;
    const f = fakeFetch(
      route({
        "/auth/grant-token": { body: token },
        "/auth/refresh-token": { body: { ...token, id_token: "ID2", refresh_token: "R2" } },
        "/query/payment": { body: { transactionStatus: "Initiated" } },
      }),
    );
    const c = new BkashClient({ ...creds, fetch: f.impl, now: () => now });
    await c.queryPayment("P"); // grant
    now = 54 * 60 * 1000;
    await c.queryPayment("P"); // still cached
    expect(f.calls.filter((x) => x.url.includes("/auth/"))).toHaveLength(1);
    now = 56 * 60 * 1000;
    await c.queryPayment("P"); // refresh
    const refresh = f.calls.find((x) => x.url.endsWith("/auth/refresh-token"))!;
    expect(refresh.body).toEqual({ app_key: "k", app_secret: "s", refresh_token: "R1" });
    expect(f.calls.at(-1)!.headers.Authorization).toBe("Bearer ID2");
  });

  it("refuses a 3rd grant/refresh within an hour (bKash would block the app)", async () => {
    // Short-lived tokens (6 min) force token calls quickly.
    const short = { ...token, expires_in: 360 };
    const f = fakeFetch(route({ "/auth/grant-token": { body: short }, "/auth/refresh-token": { body: short }, "/query/payment": { body: { transactionStatus: "Initiated" } } }));
    let now = 0;
    const c = new BkashClient({ ...creds, fetch: f.impl, now: () => now });
    await c.queryPayment("P"); // token call 1
    now = 2 * 60 * 1000;
    await c.queryPayment("P"); // token call 2 (inside the 5-minute refresh margin)
    now = 4 * 60 * 1000;
    await expect(c.queryPayment("P")).rejects.toThrow(/2 times in the last hour/);
    expect(f.calls.filter((x) => x.url.includes("/auth/"))).toHaveLength(2);
    now = 61 * 60 * 1000; // first call left the window
    await expect(c.queryPayment("P")).resolves.toBeDefined();
  });

  it("parses V2 errors (externalCode) into BkashError with a kind", async () => {
    const f = fakeFetch(
      route({
        "/auth/grant-token": { body: token },
        "/payment/execute": { status: 400, body: { internalCode: "x", externalCode: "2023", errorMessageEn: "Insufficient Balance", errorMessageBn: null } },
      }),
    );
    const c = new BkashClient({ ...creds, fetch: f.impl });
    const err = await c.executePayment("P").catch((e) => e);
    expect(err).toBeInstanceOf(BkashError);
    expect(err.code).toBe("2023");
    expect(err.kind).toBe("customer");
  });

  it("parses token errors (statusCode != 0000)", async () => {
    const f = fakeFetch(route({ "/auth/grant-token": { body: { statusCode: "9999", statusMessage: "Invalid credentials" } } }));
    const c = new BkashClient({ ...creds, fetch: f.impl });
    await expect(c.getToken()).rejects.toMatchObject({ code: "9999" });
  });

  it("creates payments with V2 fields and validates input", async () => {
    const f = fakeFetch(route({ "/auth/grant-token": { body: token }, "/payment/create": (call) => ({ body: { paymentId: "P1", bKashURL: "https://x", ...call.body } }) }));
    const c = new BkashClient({ ...creds, fetch: f.impl });
    await c.createPayment({ amount: 150.5, payerReference: "cust1", merchantInvoiceNumber: "INV-1", callbackURL: "https://shop.test/cb" });
    expect(f.calls[1].body).toEqual({
      payerReference: "cust1",
      callbackURL: "https://shop.test/cb",
      amount: "150.50",
      currency: "BDT",
      intent: "sale",
      merchantInvoiceNumber: "INV-1",
    });
    expect(f.calls[1].body).not.toHaveProperty("mode");
    await expect(c.createPayment({ amount: "1.234", payerReference: "a", merchantInvoiceNumber: "b", callbackURL: "https://x" })).rejects.toThrow(/2 decimal/);
    await expect(c.createPayment({ amount: 10, payerReference: "a<b", merchantInvoiceNumber: "b", callbackURL: "https://x" })).rejects.toThrow(/<, > or &/);
    await expect(c.createPayment({ amount: 10, payerReference: "a", merchantInvoiceNumber: "b", callbackURL: "/relative" })).rejects.toThrow(/absolute/);
  });

  it("executePaymentSafely: returns paid on Completed", async () => {
    const f = fakeFetch(route({ "/auth/grant-token": { body: token }, "/payment/execute": { body: { paymentId: "P", trxId: "T1", transactionStatus: "Completed" } } }));
    const r = await new BkashClient({ ...creds, fetch: f.impl }).executePaymentSafely("P");
    expect(r).toMatchObject({ paid: true, trxId: "T1", source: "execute" });
  });

  it("executePaymentSafely: on timeout, queries instead of retrying execute", async () => {
    const f = fakeFetch(
      route({
        "/auth/grant-token": { body: token },
        "/payment/execute": () => "hang",
        "/query/payment": { body: { paymentId: "P", trxId: "T9", transactionStatus: "Completed" } },
      }),
    );
    const r = await new BkashClient({ ...creds, fetch: f.impl, timeoutMs: 20 }).executePaymentSafely("P");
    expect(r).toMatchObject({ paid: true, trxId: "T9", source: "query" });
    expect(f.calls.filter((x) => x.url.endsWith("/payment/execute"))).toHaveLength(1);
  });

  it("executePaymentSafely: Initiated after timeout means start a new payment", async () => {
    const f = fakeFetch(
      route({ "/auth/grant-token": { body: token }, "/payment/execute": () => "hang", "/query/payment": { body: { paymentId: "P", transactionStatus: "Initiated" } } }),
    );
    const r = await new BkashClient({ ...creds, fetch: f.impl, timeoutMs: 20 }).executePaymentSafely("P");
    expect(r.paid).toBe(false);
    expect(r.nextStep).toMatch(/Create Payment/);
  });

  it("executePaymentSafely: 'already completed' (2062) falls back to query", async () => {
    const f = fakeFetch(
      route({
        "/auth/grant-token": { body: token },
        "/payment/execute": { status: 400, body: { externalCode: "2062", errorMessageEn: "The payment has already been completed" } },
        "/query/payment": { body: { paymentId: "P", trxId: "T2", transactionStatus: "Completed" } },
      }),
    );
    const r = await new BkashClient({ ...creds, fetch: f.impl }).executePaymentSafely("P");
    expect(r).toMatchObject({ paid: true, source: "query" });
  });

  it("executePaymentSafely: customer errors are thrown, not hidden", async () => {
    const f = fakeFetch(route({ "/auth/grant-token": { body: token }, "/payment/execute": { status: 400, body: { externalCode: "2014", errorMessageEn: "Wrong PIN" } } }));
    await expect(new BkashClient({ ...creds, fetch: f.impl }).executePaymentSafely("P")).rejects.toMatchObject({ code: "2014" });
  });

  it("plain timeouts raise BkashTimeoutError", async () => {
    const f = fakeFetch(route({ "/auth/grant-token": { body: token }, "/query/payment": () => "hang" }));
    await expect(new BkashClient({ ...creds, fetch: f.impl, timeoutMs: 20 }).queryPayment("P")).rejects.toBeInstanceOf(BkashTimeoutError);
  });

  it("sends refunds with V2 field names", async () => {
    const f = fakeFetch(route({ "/auth/grant-token": { body: token }, "/refund/payment/transaction": { body: { refundTransactionStatus: "Completed" } } }));
    await new BkashClient({ ...creds, fetch: f.impl }).refund({ paymentId: "P", trxId: "T", refundAmount: "10", sku: "SKU1", reason: "Wrong product" });
    expect(f.calls[1].body).toEqual({ paymentId: "P", trxId: "T", refundAmount: "10.00", sku: "SKU1", reason: "Wrong product" });
  });

  it("refuses to guess a production URL", () => {
    expect(() => new BkashClient({ ...creds, environment: "production" })).toThrow(/explicit baseUrl/);
    expect(() => new BkashClient({ ...creds, baseUrl: "https://live.example.com/v2" })).toThrow(/live URL/);
  });
});

describe("formatAmount", () => {
  it("formats valid amounts and rejects bad ones", () => {
    expect(formatAmount(10)).toBe("10.00");
    expect(formatAmount("2.9")).toBe("2.90");
    for (const bad of ["0", "-1", "abc", "1.001", ""]) expect(() => formatAmount(bad)).toThrow();
  });
});
