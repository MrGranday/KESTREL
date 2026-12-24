import { useState } from "react";
import { buildTableSnippets } from "../lib/api-docs.ts";
import type { StudioMode } from "../lib/i18n.ts";
import { STUDIO_STRINGS, copyForMode } from "../lib/i18n.ts";
import type { TableMeta } from "../lib/table-browser.ts";

interface ApiDocsViewProps {
  readonly mode: StudioMode;
  readonly baseUrl: URL;
  readonly tables: readonly TableMeta[];
}

export function ApiDocsView({ mode, baseUrl, tables }: ApiDocsViewProps): React.JSX.Element {
  const copy = copyForMode(mode);
  const [selectedTable, setSelectedTable] = useState<string>(() => tables.at(0)?.name ?? "items");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const active = tables.find((t) => t.name === selectedTable) ?? tables.at(0);
  if (active === undefined) {
    return (
      <section className="card" aria-label={copy.apiDocsLabel}>
        <h2>{copy.apiDocsLabel}</h2>
        <p>{STUDIO_STRINGS.stateEmptyTitle}</p>
      </section>
    );
  }

  const snippets = buildTableSnippets(
    baseUrl,
    active.name,
    active.columns.map((c) => c.name),
  );

  const copyText = (id: string, text: string): void => {
    void navigator.clipboard?.writeText(text).then(() => setCopiedId(id));
  };

  return (
    <section className="card" aria-label={copy.apiDocsLabel}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "8px",
        }}
      >
        <h2>
          {copy.apiDocsLabel}: <span className="mono">{snippets.endpoint}</span>
        </h2>
        <select
          aria-label="Select table for API docs"
          value={active.name}
          onChange={(e) => setSelectedTable(e.target.value)}
        >
          {tables.map((t) => (
            <option key={t.name} value={t.name}>
              {t.schema}.{t.name}
            </option>
          ))}
        </select>
      </header>

      <h3>TypeScript SDK (@kestrel/sdk-js)</h3>
      <pre className="card mono" style={{ overflowX: "auto" }}>
        {snippets.sdk}
      </pre>
      <button type="button" className="btn" onClick={() => copyText("sdk", snippets.sdk)}>
        {copiedId === "sdk" ? STUDIO_STRINGS.copiedLabel : "Copy SDK snippet"}
      </button>

      <h3 style={{ marginTop: "16px" }}>HTTP / curl</h3>
      <pre className="card mono" style={{ overflowX: "auto" }}>
        {snippets.curl}
      </pre>
      <button type="button" className="btn" onClick={() => copyText("curl", snippets.curl)}>
        {copiedId === "curl" ? STUDIO_STRINGS.copiedLabel : "Copy curl"}
      </button>

      <h3 style={{ marginTop: "16px" }}>CLI</h3>
      <pre className="card mono" style={{ overflowX: "auto" }}>
        {snippets.cli}
      </pre>
      <button type="button" className="btn" onClick={() => copyText("cli", snippets.cli)}>
        {copiedId === "cli" ? STUDIO_STRINGS.copiedLabel : STUDIO_STRINGS.copyCliLabel}
      </button>
    </section>
  );
}
