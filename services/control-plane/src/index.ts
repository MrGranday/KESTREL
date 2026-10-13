/**
 * Control-plane entrypoint. Listens only when run directly
 * (`node src/index.ts`); tests import {@link buildApp} instead.
 */

import { fileURLToPath } from "node:url";
import { buildApp } from "./app.ts";

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw === "") return 3001;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer in 1..65535.");
  }
  return port;
}

export async function start(): Promise<void> {
  const app = buildApp();
  const port = parsePort(process.env["PORT"]);
  await app.listen({ port, host: process.env["HOST"] ?? "127.0.0.1" });
}

const invokedDirectly = process.argv[1] === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  start().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
