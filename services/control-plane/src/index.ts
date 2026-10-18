/**
 * Control-plane entrypoint. Listens only when run directly
 * (`node src/index.ts`); tests import {@link buildRuntime} / {@link buildApp}.
 *
 * With `DATABASE_URL` set the composition root migrates the control database
 * and serves the durable Postgres stores; otherwise it serves the in-memory
 * stand-ins. SIGINT/SIGTERM close the server and release the pool.
 */

import { fileURLToPath } from "node:url";
import { buildRuntime, parsePort } from "./server.ts";

export async function start(): Promise<void> {
  const runtime = await buildRuntime(process.env);
  const port = parsePort(process.env["PORT"]);
  const host = process.env["HOST"] ?? "127.0.0.1";
  await runtime.app.listen({ port, host });

  let closing = false;
  const shutdown = (): void => {
    if (closing) return;
    closing = true;
    void runtime
      .close()
      .catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : error);
      })
      .finally(() => {
        process.exit(0);
      });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

const invokedDirectly = process.argv[1] === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  start().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
