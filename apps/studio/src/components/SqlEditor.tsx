import { useState } from "react";
import type { StudioMode } from "../lib/i18n.ts";
import { STUDIO_STRINGS, copyForMode } from "../lib/i18n.ts";
import { evaluateSqlGate, pushQueryHistory } from "../lib/sql-guard.ts";
import type { QueryHistoryEntry, SqlClassification } from "../lib/sql-guard.ts";

interface SqlEditorProps {
  readonly mode: StudioMode;
  readonly isProduction: boolean;
  readonly readOnlyProd: boolean;
  readonly onToggleReadOnlyProd: () => void;
}

export function SqlEditor({
  mode,
  isProduction,
  readOnlyProd,
  onToggleReadOnlyProd,
}: SqlEditorProps): React.JSX.Element {
  const copy = copyForMode(mode);
  const [sql, setSql] = useState("SELECT id, title, status FROM public.items LIMIT 25;");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<SqlClassification | null>(null);
  const [confirmInput, setConfirmInput] = useState("");
  const [history, setHistory] = useState<readonly QueryHistoryEntry[]>([]);

  const executeStatement = (classification: SqlClassification): void => {
    setPendingConfirm(null);
    setConfirmInput("");
    setStatusMessage(
      `Validated ${classification.kind.toUpperCase()} query plan (ready for Data API executor).`,
    );
    setHistory((prev) =>
      pushQueryHistory(prev, {
        id: `${Date.now()}`,
        sql: sql.trim(),
        kind: classification.kind,
        ranAtIso: new Date().toISOString(),
      }),
    );
  };

  const handleRun = (): void => {
    const decision = evaluateSqlGate(sql, { isProduction, readOnlyProd });
    if (decision.decision === "block") {
      setPendingConfirm(null);
      setStatusMessage(decision.message);
      return;
    }
    if (decision.decision === "confirm") {
      setPendingConfirm(decision.classification);
      setConfirmInput("");
      setStatusMessage(null);
      return;
    }
    executeStatement(decision.classification);
  };

  const requiredTarget = pendingConfirm?.targetTable ?? "confirm";

  return (
    <section className="card" aria-label={copy.sqlLabel}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "8px",
        }}
      >
        <h2>{copy.sqlLabel}</h2>
        {isProduction && (
          <button type="button" className="btn" onClick={onToggleReadOnlyProd}>
            {readOnlyProd ? STUDIO_STRINGS.prodWriteToggle : "Lock production read-only"}
          </button>
        )}
      </header>

      {isProduction && readOnlyProd && (
        <p role="status" className="chip chip-warn" style={{ marginBottom: "12px" }}>
          {STUDIO_STRINGS.prodReadOnlyBanner}
        </p>
      )}

      <label htmlFor="sql-editor-textarea" style={{ display: "block", marginBottom: "4px" }}>
        SQL statement
      </label>
      <textarea
        id="sql-editor-textarea"
        className="sql-textarea"
        value={sql}
        onChange={(e) => setSql(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
            e.preventDefault();
            handleRun();
          }
        }}
      />

      <div style={{ display: "flex", gap: "8px", marginTop: "12px" }}>
        <button type="button" className="btn btn-primary" onClick={handleRun}>
          {STUDIO_STRINGS.sqlRunShortcut}
        </button>
      </div>

      {statusMessage !== null && (
        <p role="status" style={{ marginTop: "12px" }}>
          {statusMessage}
        </p>
      )}

      {pendingConfirm !== null && (
        <div
          role="alertdialog"
          aria-labelledby="sql-confirm-title"
          className="card"
          style={{ marginTop: "12px" }}
        >
          <h3 id="sql-confirm-title">{STUDIO_STRINGS.sqlConfirmTitle}</h3>
          <p>{pendingConfirm.reason ?? STUDIO_STRINGS.sqlMissingWhereDetail}</p>
          <label htmlFor="sql-confirm-input">
            {STUDIO_STRINGS.sqlConfirmPromptPrefix} <code className="mono">{requiredTarget}</code>
          </label>
          <div style={{ display: "flex", gap: "8px", marginTop: "8px" }}>
            <input
              id="sql-confirm-input"
              type="text"
              value={confirmInput}
              onChange={(e) => setConfirmInput(e.target.value)}
            />
            <button
              type="button"
              className="btn"
              onClick={() => {
                setPendingConfirm(null);
                setConfirmInput("");
              }}
            >
              {STUDIO_STRINGS.sqlCancelAction}
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={confirmInput.trim() !== requiredTarget}
              onClick={() => executeStatement(pendingConfirm)}
            >
              {STUDIO_STRINGS.sqlConfirmAction}
            </button>
          </div>
        </div>
      )}

      {history.length > 0 && (
        <div style={{ marginTop: "16px" }}>
          <h3>Recent queries</h3>
          <ul>
            {history.map((item) => (
              <li key={item.id}>
                <button type="button" className="btn mono" onClick={() => setSql(item.sql)}>
                  [{item.kind}] {item.sql}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
