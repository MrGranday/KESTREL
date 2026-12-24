import { useEffect, useState } from "react";
import { fetchHealth, parseBaseUrl } from "./lib/health.ts";

type HealthState =
  | { readonly kind: "loading" }
  | { readonly kind: "ok"; readonly requestId: string }
  | { readonly kind: "error"; readonly detail: string };

const DEFAULT_API_BASE = "http://127.0.0.1:3001";

function apiBase(): URL {
  const raw: unknown = import.meta.env["VITE_API_BASE_URL"];
  return parseBaseUrl(typeof raw === "string" && raw !== "" ? raw : DEFAULT_API_BASE);
}

/**
 * Project home placeholder (P1-E07 scaffold): backend health card with the
 * loading / ok / error states docs/standards/DESIGN_SYSTEM.md §4 requires of every
 * component. Real sections arrive per docs/phases/PHASE-1.md E07.
 */
export function App(): React.JSX.Element {
  // Parse once at mount: a misconfigured base becomes the error state
  // without a cascading setState-in-effect (react-hooks/set-state-in-effect).
  const [base] = useState<URL | null>(() => {
    try {
      return apiBase();
    } catch {
      return null;
    }
  });
  const [health, setHealth] = useState<HealthState>(() =>
    base === null
      ? { kind: "error", detail: "The API address is misconfigured." }
      : { kind: "loading" },
  );

  useEffect(() => {
    if (base === null) {
      return;
    }
    const controller = new AbortController();
    fetchHealth(base)
      .then((status) => {
        if (controller.signal.aborted) {
          return;
        }
        if (status.ok) {
          setHealth({ kind: "ok", requestId: status.requestId });
        } else {
          setHealth({ kind: "error", detail: "The backend did not answer as expected." });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setHealth({ kind: "error", detail: "The backend could not be reached." });
        }
      });
    return () => controller.abort();
  }, [base]);

  return (
    <main>
      <h1>Kestrel Studio</h1>
      {health.kind === "loading" && <p role="status">Checking backend health…</p>}
      {health.kind === "ok" && (
        <p role="status">
          Backend healthy. Request <code>{health.requestId}</code>
        </p>
      )}
      {health.kind === "error" && (
        <div role="alert">
          <p>What happened: {health.detail}</p>
          <p>What to do: start the control plane and reload this page.</p>
        </div>
      )}
    </main>
  );
}
