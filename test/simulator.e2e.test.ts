import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BkashClient, BkashError, parseCallback, startSimulator, type Simulator } from "../src/index.js";

let sim: Simulator;

beforeAll(async () => {
  // Tests build several clients on purpose, so lift the 2-per-hour token limit here.
  // The real limit is exercised in "simulator token rate limit" below.
  sim = await startSimulator({ port: 0, slowExecuteDelayMs: 400, maxTokenCallsPerHour: 100 });
});
afterAll(() => sim.close());

const client = (extra: Partial<ConstructorParameters<typeof BkashClient>[0]> = {}) =>
  new BkashClient({ ...sim.credentials, baseUrl: sim.baseUrl, ...extra });

const order = (n: string, amount = "150.00") => ({
  amount,
  payerReference: "01770000000",
  merchantInvoiceNumber: "INV-" + n,
  callbackURL: "https://shop.test/bkash/callback",
});

describe("end to end against the simulator", () => {
  it("happy path: create -> customer pays -> callback -> execute -> query -> search", async () => {
    const c = client();
    const p = await c.createPayment(order("1"));
    expect(p.transactionStatus).toBe("Initiated");
    expect(p.bKashURL).toContain(`/checkout/${p.paymentId}`);

    // The customer's browser is sent to bKashURL. The page itself must load.
    expect((await fetch(p.bKashURL)).status).toBe(200);

    const cb = parseCallback(sim.completeCheckout(p.paymentId, "success"));
    expect(cb).toMatchObject({ status: "success", paymentId: p.paymentId });

    const r = await c.executePaymentSafely(cb.paymentId!);
    expect(r).toMatchObject({ paid: true, source: "execute", transactionStatus: "Completed" });
    expect(r.trxId).toMatch(/^SIM/);

    const q = await c.queryPayment(p.paymentId);
    expect(q.transactionStatus).toBe("Completed");
    expect(q.merchantInvoice).toBe("INV-1");

    const s = await c.searchTransaction(r.trxId!);
    expect(s).toMatchObject({ transactionStatus: "Completed", amount: "150.00" });
  });

  it("the checkout page redirects to the merchant callback", async () => {
    const p = await client().createPayment(order("2"));
    const res = await fetch(`${sim.url}/checkout/${p.paymentId}/complete?outcome=cancel`, { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(parseCallback(res.headers.get("location")!)).toMatchObject({ status: "cancel", paymentId: p.paymentId });
  });

  it("cancelled payments are never marked paid", async () => {
    const c = client();
    const p = await c.createPayment(order("3"));
    const cb = parseCallback(sim.completeCheckout(p.paymentId, "cancel"));
    expect(cb.status).toBe("cancel");
    expect((await c.queryPayment(p.paymentId)).transactionStatus).toBe("Initiated");
  });

  it("customer errors surface as BkashError with kind 'customer'", async () => {
    const c = client();
    const p = await c.createPayment(order("4"));
    sim.completeCheckout(p.paymentId, "insufficient_balance");
    const err = await c.executePaymentSafely(p.paymentId).catch((e) => e);
    expect(err).toBeInstanceOf(BkashError);
    expect(err).toMatchObject({ code: "2023", kind: "customer" });
  });

  it("a paymentId can be executed only once; the safe executor recovers via query", async () => {
    const c = client();
    const p = await c.createPayment(order("5"));
    sim.completeCheckout(p.paymentId, "success");
    await c.executePayment(p.paymentId);
    await expect(c.executePayment(p.paymentId)).rejects.toMatchObject({ code: "2117" });
    await expect(c.executePaymentSafely(p.paymentId)).resolves.toMatchObject({ paid: true, source: "query" });
  });

  it("execute timeout: payment completes at bKash, client finds it via query without re-executing", async () => {
    const c = client({ timeoutMs: 150 }); // simulator answers execute after 400 ms
    const p = await c.createPayment(order("6"));
    sim.completeCheckout(p.paymentId, "slow_execute");
    const r = await c.executePaymentSafely(p.paymentId);
    expect(r).toMatchObject({ paid: true, source: "query" });
    expect(r.executeError).toMatch(/did not respond/);
  });

  it("refunds: partial, over-limit, duplicate, status", async () => {
    const c = client();
    const p = await c.createPayment(order("7", "100"));
    sim.completeCheckout(p.paymentId, "success");
    const { trxId } = await c.executePaymentSafely(p.paymentId);
    const base = { paymentId: p.paymentId, trxId: trxId!, sku: "SKU-1", reason: "Wrong size" };

    const r1 = await c.refund({ ...base, refundAmount: "30" });
    expect(r1).toMatchObject({ refundTransactionStatus: "Completed", refundAmount: "30.00" });
    await expect(c.refund({ ...base, refundAmount: "30" })).rejects.toMatchObject({ code: "2029" }); // duplicate within 10 min
    await expect(c.refund({ ...base, refundAmount: "80" })).rejects.toMatchObject({ code: "2072" }); // only 70 left
    await c.refund({ ...base, refundAmount: "70" });

    const st = await c.refundStatus(p.paymentId, trxId!);
    expect(st.refundTransactions.map((x) => x.refundAmount)).toEqual(["30.00", "70.00"]);
    expect((await c.queryPayment(p.paymentId)).maxRefundableAmount).toBe("0.00");
  });

  it("rejects bad credentials and unpaid refunds", async () => {
    await expect(client({ password: "nope" }).getToken()).rejects.toMatchObject({ code: "9999" });
    const c = client();
    const p = await c.createPayment(order("8"));
    await expect(c.refund({ paymentId: p.paymentId, trxId: "X", refundAmount: "1", sku: "a", reason: "b" })).rejects.toMatchObject({ code: "2127" });
  });

  it("works with the raw token header too", async () => {
    const c = client({ authScheme: "raw" });
    await expect(c.createPayment(order("9"))).resolves.toHaveProperty("paymentId");
  });
});

describe("simulator token rate limit", () => {
  it("blocks the app after more than 2 token calls per hour, like bKash", async () => {
    const s = await startSimulator({ port: 0 });
    try {
      // Three separate clients (the classic mistake: one client per request) -> 3 grant calls.
      const mk = () => new BkashClient({ ...s.credentials, baseUrl: s.baseUrl });
      await mk().getToken();
      await mk().getToken();
      await expect(mk().getToken()).rejects.toMatchObject({ code: "9999" });
    } finally {
      await s.close();
    }
  });
});
