import { useState } from "react";
import type { StudioMode } from "../lib/i18n.ts";
import { STUDIO_STRINGS, copyForMode } from "../lib/i18n.ts";
import { ALLOWED_PAGE_SIZES, addTableFilter, resolveTableState } from "../lib/table-browser.ts";
import type { TableFilter, TableMeta } from "../lib/table-browser.ts";

interface TableEditorProps {
  readonly mode: StudioMode;
  readonly tables: readonly TableMeta[];
}

const DEMO_ROWS: Readonly<Record<string, readonly Readonly<Record<string, string>>[]>> = {
  items: [
    { id: "019412a0-0001-7000-8000-000000000001", title: "Welcome checklist", status: "active" },
    { id: "019412a0-0002-7000-8000-000000000002", title: "RLS policy review", status: "draft" },
  ],
  audit_events: [],
};

export function TableEditor({ mode, tables }: TableEditorProps): React.JSX.Element {
  const copy = copyForMode(mode);
  const [selectedName, setSelectedName] = useState<string>(() => tables.at(0)?.name ?? "");
  const [pageSize, setPageSize] = useState<number>(ALLOWED_PAGE_SIZES[0]);
  const [filters, setFilters] = useState<readonly TableFilter[]>([]);
  const [filterValue, setFilterValue] = useState("");
  const [filterError, setFilterError] = useState<string | null>(null);
  const [simulateDenied, setSimulateDenied] = useState(false);

  const activeTable = tables.find((t) => t.name === selectedName) ?? tables.at(0);
  if (activeTable === undefined) {
    return (
      <section className="card" aria-label={copy.tablesLabel}>
        <h2>{copy.tablesLabel}</h2>
        <p>{STUDIO_STRINGS.stateEmptyTitle}</p>
      </section>
    );
  }

  const rawRows =
    activeTable.name === "items" ? (DEMO_ROWS["items"] ?? []) : (DEMO_ROWS["audit_events"] ?? []);

  const filteredRows = rawRows.filter((row) =>
    filters.every((f) => {
      const cell = Object.entries(row).find(([k]) => k === f.column)?.[1] ?? "";
      return cell.toLowerCase().includes(f.value.toLowerCase());
    }),
  );

  const state = resolveTableState({
    status: simulateDenied ? 403 : 200,
    rows: filteredRows.slice(0, pageSize),
    nextCursor: filteredRows.length > pageSize ? "cursor_next" : null,
  });

  const handleAddFilter = (event: React.FormEvent): void => {
    event.preventDefault();
    setFilterError(null);
    const firstCol = activeTable.columns.at(0)?.name;
    if (firstCol === undefined || filterValue.trim() === "") {
      return;
    }
    try {
      setFilters(
        addTableFilter(
          filters,
          { column: firstCol, op: "like", value: filterValue.trim() },
          activeTable,
        ),
      );
      setFilterValue("");
    } catch (err) {
      setFilterError(err instanceof Error ? err.message : "Could not add filter.");
    }
  };

  return (
    <section className="card" aria-label={copy.tablesLabel}>
      <header
        style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}
      >
        <div>
          <h2>
            {copy.tablesLabel}:{" "}
            <span className="mono">
              {activeTable.schema}.{activeTable.name}
            </span>
          </h2>
          <span className={activeTable.rlsEnabled ? "chip chip-ok" : "chip chip-danger"}>
            {copy.policyLabel}: {activeTable.rlsEnabled ? "RLS enabled" : "RLS disabled"}
          </span>
        </div>
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          <label htmlFor="table-select">Select {copy.tablesLabel.toLowerCase()}</label>
          <select
            id="table-select"
            value={activeTable.name}
            onChange={(e) => {
              setSelectedName(e.target.value);
              setFilters([]);
            }}
          >
            {tables.map((t) => (
              <option key={t.name} value={t.name}>
                {t.schema}.{t.name}
              </option>
            ))}
          </select>
          <label htmlFor="page-size-select">Page size</label>
          <select
            id="page-size-select"
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
          >
            {ALLOWED_PAGE_SIZES.map((sz) => (
              <option key={sz} value={sz}>
                {sz} {copy.rowPlural}
              </option>
            ))}
          </select>
          <button type="button" className="btn" onClick={() => setSimulateDenied((prev) => !prev)}>
            {simulateDenied ? "Restore role access" : "Preview denied state"}
          </button>
        </div>
      </header>

      <form onSubmit={handleAddFilter} style={{ display: "flex", gap: "8px", margin: "12px 0" }}>
        <label htmlFor="table-filter-input">
          Filter {activeTable.columns.at(0)?.name ?? "column"}
        </label>
        <input
          id="table-filter-input"
          type="text"
          value={filterValue}
          onChange={(e) => setFilterValue(e.target.value)}
          placeholder="Contains…"
        />
        <button type="submit" className="btn">
          Apply filter
        </button>
        {filters.length > 0 && (
          <button type="button" className="btn" onClick={() => setFilters([])}>
            Clear ({filters.length})
          </button>
        )}
      </form>
      {filterError !== null && (
        <p role="alert" className="chip chip-danger">
          {filterError}
        </p>
      )}

      {state.kind === "loading" && <p role="status">{STUDIO_STRINGS.stateLoading}</p>}
      {state.kind === "denied" && (
        <div role="alert" className="card">
          <h3>{STUDIO_STRINGS.stateDeniedTitle}</h3>
          <p>{state.reason}</p>
          <p>{STUDIO_STRINGS.stateDeniedNext}</p>
        </div>
      )}
      {state.kind === "error" && (
        <div role="alert" className="card">
          <h3>{STUDIO_STRINGS.stateErrorTitle}</h3>
          <p>{state.detail}</p>
          <p>{STUDIO_STRINGS.stateErrorNext}</p>
        </div>
      )}
      {state.kind === "empty" && (
        <div className="card">
          <h3>{STUDIO_STRINGS.stateEmptyTitle}</h3>
          <p>{STUDIO_STRINGS.stateEmptyNext}</p>
        </div>
      )}
      {state.kind === "ready" && (
        <table className="data-table">
          <thead>
            <tr>
              {activeTable.columns.map((col) => (
                <th key={col.name} scope="col">
                  {col.name} <span className="mono">({col.type})</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {state.rows.map((row, idx) => (
              <tr key={idx}>
                {activeTable.columns.map((col) => {
                  const val = Object.entries(row).find(([k]) => k === col.name)?.[1] ?? "—";
                  return (
                    <td key={col.name} className="mono">
                      {val}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
