import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { BkashClient } from "./client.js";
import { BkashError, explainError } from "./errors.js";
import { parseCallback } from "./callback.js";
import { GUIDE_TOPICS, guide } from "./guide.js";

const VERSION = "0.1.0";

type Env = Record<string, string | undefined>;

/** Builds a client from environment variables, or explains what is missing. */
export function clientFromEnv(env: Env): BkashClient | string {
  const missing = ["BKASH_USERNAME", "BKASH_PASSWORD", "BKASH_APP_KEY", "BKASH_APP_SECRET"].filter((k) => !env[k]);
  if (missing.length) {
    return `bKash credentials are not configured (missing: ${missing.join(", ")}). Get sandbox credentials from bKash (https://developer.bka.sh) and set them as environment variables in your MCP client config. Offline tools (bkash_guide, bkash_explain_error, bkash_parse_callback) still work.`;
  }
  const environment = env.BKASH_ENV === "production" ? "production" : "sandbox";
  if (environment === "production" && env.BKASH_ALLOW_PRODUCTION !== "yes") {
    return "BKASH_ENV is production, but BKASH_ALLOW_PRODUCTION is not \"yes\". This MCP server moves real money in production, so it refuses unless you opt in explicitly.";
  }
  try {
    return new BkashClient({
      username: env.BKASH_USERNAME!,
      password: env.BKASH_PASSWORD!,
      appKey: env.BKASH_APP_KEY!,
      appSecret: env.BKASH_APP_SECRET!,
      environment,
      baseUrl: env.BKASH_BASE_URL || undefined,
      authScheme: env.BKASH_AUTH_SCHEME === "raw" ? "raw" : "bearer",
    });
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
});

const fail = (err: unknown) => {
  if (err instanceof BkashError) {
    const info = explainError(err.code);
    return { ...text({ error: err.message, code: err.code, kind: err.kind, advice: info.advice, response: err.raw }), isError: true };
  }
  return { ...text({ error: err instanceof Error ? err.message : String(err) }), isError: true };
};

export function createServer(env: Env = process.env): McpServer {
  const server = new McpServer({ name: "bkash-agent-kit", version: VERSION });
  let client: BkashClient | string | undefined;
  const getClient = () => (client ??= clientFromEnv(env));

  const live = <A>(fn: (c: BkashClient, args: A) => Promise<unknown>) => async (args: A) => {
    const c = getClient();
    if (typeof c === "string") return { ...text(c), isError: true };
    try {
      return text({ environment: c.environment, ...((await fn(c, args)) as object) });
    } catch (err) {
      return fail(err);
    }
  };

  // ---------- offline knowledge ----------

  server.registerTool(
    "bkash_guide",
    {
      title: "bKash integration guide",
      description:
        "Correct, current rules for integrating bKash Tokenized Checkout V2. Call this BEFORE writing bKash code. Topics: " +
        GUIDE_TOPICS.join(", "),
      inputSchema: { topic: z.enum(GUIDE_TOPICS as [string, ...string[]]).default("overview") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ topic }) => text(guide(topic)),
  );

  server.registerTool(
    "bkash_explain_error",
    {
      title: "Explain a bKash error code",
      description: "Look up a bKash error code (externalCode or statusCode) and get what it means and how the integration should react.",
      inputSchema: { code: z.string().describe("e.g. 2023, 2062, 2117") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ code }) => text(explainError(code)),
  );

  server.registerTool(
    "bkash_parse_callback",
    {
      title: "Parse a bKash callback URL",
      description: "Read the paymentId and status from the URL bKash redirected to, and say what the server must do next.",
      inputSchema: { url: z.string().describe("Full callback URL including the query string") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ url }) => {
      try {
        return text(parseCallback(url));
      } catch (err) {
        return fail(err);
      }
    },
  );

  // ---------- live sandbox API ----------

  server.registerTool(
    "bkash_create_payment",
    {
      title: "Create a bKash payment",
      description:
        "Create a payment (sandbox by default). Returns paymentId and bKashURL. Open bKashURL to complete the test payment with a sandbox wallet, then call bkash_execute_payment.",
      inputSchema: {
        amount: z.string().describe('BDT, max 2 decimals, e.g. "150.50"'),
        payerReference: z.string().max(255),
        merchantInvoiceNumber: z.string().max(255).describe("Your unique order id"),
        callbackURL: z.string().describe("Absolute base URL bKash returns the customer to"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    live((c, a: { amount: string; payerReference: string; merchantInvoiceNumber: string; callbackURL: string }) => c.createPayment(a)),
  );

  server.registerTool(
    "bkash_execute_payment",
    {
      title: "Execute a bKash payment (safe)",
      description:
        "Finalize a payment after the success callback. Each paymentId can be executed only once. Automatically falls back to Query Payment on timeout or 'already completed'. Returns paid: true only when bKash says Completed.",
      inputSchema: { paymentId: z.string() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    live((c, a: { paymentId: string }) => c.executePaymentSafely(a.paymentId)),
  );

  server.registerTool(
    "bkash_query_payment",
    {
      title: "Query a bKash payment",
      description: "Get the real current status of a payment by paymentId. Use after timeouts or before telling a customer anything.",
      inputSchema: { paymentId: z.string() },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    live((c, a: { paymentId: string }) => c.queryPayment(a.paymentId)),
  );

  server.registerTool(
    "bkash_search_transaction",
    {
      title: "Search a bKash transaction",
      description: "Look up a completed transaction by trxId (for support and reconciliation).",
      inputSchema: { trxId: z.string() },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    live((c, a: { trxId: string }) => c.searchTransaction(a.trxId)),
  );

  server.registerTool(
    "bkash_refund",
    {
      title: "Refund a bKash payment",
      description:
        "Refund all or part of a completed payment. Up to 10 partial refunds within 60 days, never more than maxRefundableAmount. Do not repeat the same refund within 10 minutes; on timeout call bkash_refund_status first.",
      inputSchema: {
        paymentId: z.string(),
        trxId: z.string().describe("Original transaction id"),
        refundAmount: z.string(),
        sku: z.string().max(255),
        reason: z.string().max(255),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    live((c, a: { paymentId: string; trxId: string; refundAmount: string; sku: string; reason: string }) => c.refund(a)),
  );

  server.registerTool(
    "bkash_refund_status",
    {
      title: "bKash refund history",
      description: "List every refund made against a transaction.",
      inputSchema: { paymentId: z.string(), trxId: z.string() },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    live((c, a: { paymentId: string; trxId: string }) => c.refundStatus(a.paymentId, a.trxId)),
  );

  return server;
}

export async function runStdio(env: Env = process.env): Promise<void> {
  await createServer(env).connect(new StdioServerTransport());
}
