#!/usr/bin/env node
import { startSimulator } from "./simulator.js";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
};

const port = Number(arg("--port") ?? process.env.PORT ?? 4099);
const sim = await startSimulator({ port, log: !process.argv.includes("--quiet") });

console.log(`
bKash V2 simulator running (NOT real bKash - no money moves)

  API base URL : ${sim.baseUrl}
  username     : ${sim.credentials.username}
  password     : ${sim.credentials.password}
  app_key      : ${sim.credentials.appKey}
  app_secret   : ${sim.credentials.appSecret}

Use them as environment variables:
  BKASH_BASE_URL=${sim.baseUrl}
  BKASH_USERNAME=${sim.credentials.username}
  BKASH_PASSWORD=${sim.credentials.password}
  BKASH_APP_KEY=${sim.credentials.appKey}
  BKASH_APP_SECRET=${sim.credentials.appSecret}

Open the bKashURL from Create Payment in a browser to pick an outcome.
Press Ctrl+C to stop.
`);

const stop = () => sim.close().then(() => process.exit(0));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
