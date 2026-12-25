// Full bKash payment through the MCP server, against the local simulator.
// Run: npm run build && npm run demo
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { startSimulator } from "../dist/index.js";

const sim = await startSimulator({ port: 0 });
const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const client = new Client({ name: "demo", version: "0" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [cli],
    env: {
      PATH: process.env.PATH ?? "",
      BKASH_BASE_URL: sim.baseUrl,
      BKASH_USERNAME: sim.credentials.username,
      BKASH_PASSWORD: sim.credentials.password,
      BKASH_APP_KEY: sim.credentials.appKey,
      BKASH_APP_SECRET: sim.credentials.appSecret,
    },
  }),
);
const call = async (name, args) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);

console.log("bKash agent kit demo (simulator, no real money)\n");
const p = await call("bkash_create_payment", { amount: "250", payerReference: "cust-7", merchantInvoiceNumber: "ORD-77", callbackURL: "https://shop.test/cb" });
console.log("1. create payment :", p.paymentId);
console.log("   customer opens :", p.bKashURL);

// Act as the customer pressing "Pay" on the bKash page.
const res = await fetch(p.bKashURL + "/complete?outcome=success", { redirect: "manual" });
const cb = await call("bkash_parse_callback", { url: res.headers.get("location") });
console.log("2. callback       :", cb.status, "-", cb.nextStep);

const ex = await call("bkash_execute_payment", { paymentId: cb.paymentId });
console.log("3. execute        : paid =", ex.paid, "| trxId =", ex.trxId);

const rf = await call("bkash_refund", { paymentId: cb.paymentId, trxId: ex.trxId, refundAmount: "50", sku: "S1", reason: "demo" });
console.log("4. refund         :", rf.refundTransactionStatus, rf.refundAmount, "BDT");

await client.close();
await sim.close();
if (!ex.paid || rf.refundTransactionStatus !== "Completed") process.exit(1);
console.log("\nOK");
