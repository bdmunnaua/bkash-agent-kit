import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { explainError, parseCallback } from "../src/index.js";
import { createServer, clientFromEnv } from "../src/mcp.js";
import { GUIDE_TOPICS, guide } from "../src/guide.js";

describe("explainError", () => {
  it("knows published codes and how to react", () => {
    expect(explainError("2023")).toMatchObject({ kind: "customer", known: true });
    expect(explainError("2062")).toMatchObject({ kind: "already_done" });
    expect(explainError("2117").advice).toMatch(/Query Payment/);
    expect(explainError("2072").message).toBe("Refund amount not valid");
    expect(explainError("9876").known).toBe(false);
  });
});

describe("parseCallback", () => {
  it("reads V2 and legacy parameter names", () => {
    expect(parseCallback("https://s.test/cb?paymentId=P1&status=success")).toMatchObject({ paymentId: "P1", status: "success" });
    expect(parseCallback("/cb?paymentID=P2&status=cancel")).toMatchObject({ paymentId: "P2", status: "cancel" });
    expect(parseCallback("/cb?paymentId=P3&status=failure").nextStep).toMatch(/Do not execute/);
    expect(parseCallback("/cb?status=success").paymentId).toBeUndefined();
  });
});

describe("guide", () => {
  it("has every topic", () => {
    for (const t of GUIDE_TOPICS) expect(guide(t).length).toBeGreaterThan(100);
    expect(guide("v1-vs-v2")).toMatch(/paymentId/);
  });
});

describe("clientFromEnv", () => {
  it("explains missing credentials and blocks production without opt-in", () => {
    expect(clientFromEnv({})).toMatch(/missing: BKASH_USERNAME/);
    const env = { BKASH_USERNAME: "u", BKASH_PASSWORD: "p", BKASH_APP_KEY: "k", BKASH_APP_SECRET: "s" };
    expect(clientFromEnv({ ...env, BKASH_ENV: "production" })).toMatch(/BKASH_ALLOW_PRODUCTION/);
    expect(clientFromEnv({ ...env, BKASH_ENV: "production", BKASH_ALLOW_PRODUCTION: "yes" })).toMatch(/explicit baseUrl/);
    expect(typeof clientFromEnv(env)).toBe("object");
  });
});

describe("MCP server", () => {
  async function connect(env: Record<string, string> = {}) {
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createServer(env).connect(a);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(b);
    return client;
  }

  it("lists all tools", async () => {
    const c = await connect();
    const names = (await c.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "bkash_create_payment",
      "bkash_execute_payment",
      "bkash_explain_error",
      "bkash_guide",
      "bkash_parse_callback",
      "bkash_query_payment",
      "bkash_refund",
      "bkash_refund_status",
      "bkash_search_transaction",
    ]);
  });

  it("offline tools work without credentials; live tools explain what's missing", async () => {
    const c = await connect();
    const g: any = await c.callTool({ name: "bkash_guide", arguments: { topic: "tokens" } });
    expect(g.content[0].text).toMatch(/2 grant\/refresh calls per hour/);
    const e: any = await c.callTool({ name: "bkash_explain_error", arguments: { code: "2023" } });
    expect(JSON.parse(e.content[0].text).kind).toBe("customer");
    const q: any = await c.callTool({ name: "bkash_query_payment", arguments: { paymentId: "P" } });
    expect(q.isError).toBe(true);
    expect(q.content[0].text).toMatch(/not configured/);
  });
});
