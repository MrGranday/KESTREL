import { useState } from "react";
import type { StudioMode } from "../lib/i18n.ts";
import { copyForMode } from "../lib/i18n.ts";
import { filterRequestLogs } from "../lib/telemetry-views.ts";
import type { RequestLogEntry } from "../lib/telemetry-views.ts";

interface LogsTracesViewProps {
  readonly mode: StudioMode;
  readonly logs: readonly RequestLogEntry[];
}

export function LogsTracesView({ mode, logs }: LogsTracesViewProps): React.JSX.Element {
  const copy = copyForMode(mode);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);

  const visible = filterRequestLogs(logs, onlyErrors, query);
  const selected = visible.find((l) => l.requestId === selectedRequestId) ?? null;

  return (
    <section className="card" aria-label={copy.logsLabel}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "8px",
          flexWrap: "wrap",
        }}
      >
        <h2>{copy.logsLabel}</h2>
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          <label>
            <input
              type="checkbox"
              checked={onlyErrors}
              onChange={(e) => setOnlyErrors(e.target.checked)}
            />{" "}
            Errors only
          </label>
          <input
            aria-label="Filter request logs"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Request ID, path, or code…"
          />
        </div>
      </header>

      {visible.length === 0 ? (
        <p>No matching request logs.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Request ID</th>
              <th scope="col">Method</th>
              <th scope="col">Path</th>
              <th scope="col">Status</th>
              <th scope="col">Duration</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((entry) => (
              <tr key={entry.requestId}>
                <td>
                  <button
                    type="button"
                    className="btn mono"
                    onClick={() => setSelectedRequestId(entry.requestId)}
                  >
                    {entry.requestId}
                  </button>
                </td>
                <td className="mono">{entry.method}</td>
                <td className="mono">{entry.path}</td>
                <td>
                  <span className={entry.statusCode >= 400 ? "chip chip-danger" : "chip chip-ok"}>
                    {entry.statusCode}
                    {entry.errorCode !== undefined ? ` (${entry.errorCode})` : ""}
                  </span>
                </td>
                <td className="mono">{entry.durationMs} ms</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {selected !== null && (
        <div className="card" style={{ marginTop: "16px" }} aria-label="Trace waterfall">
          <h3>
            Trace <code className="mono">{selected.traceId}</code> ({selected.requestId})
          </h3>
          <ul>
            {selected.spans.map((span) => (
              <li key={span.spanId} className="mono">
                [{span.service}] {span.operation} — {span.durationMs} ms ({span.status})
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
