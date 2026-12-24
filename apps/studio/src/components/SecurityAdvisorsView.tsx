import type { StudioMode } from "../lib/i18n.ts";
import { copyForMode } from "../lib/i18n.ts";
import type { TableMeta } from "../lib/table-browser.ts";

interface SecurityAdvisorsViewProps {
  readonly mode: StudioMode;
  readonly tables: readonly TableMeta[];
}

export function SecurityAdvisorsView({
  mode,
  tables,
}: SecurityAdvisorsViewProps): React.JSX.Element {
  const copy = copyForMode(mode);
  const unprotected = tables.filter((t) => !t.rlsEnabled);
  const score =
    tables.length === 0
      ? 100
      : Math.round(((tables.length - unprotected.length) / tables.length) * 100);

  return (
    <section className="card" aria-label={copy.advisorsLabel}>
      <h2>{copy.advisorsLabel}</h2>
      <p>
        Safety score: <strong>{score}%</strong> ({tables.length - unprotected.length} of{" "}
        {tables.length} tables protected by {copy.policyLabel.toLowerCase()}).
      </p>
      {unprotected.length === 0 ? (
        <p className="chip chip-ok">
          All exposed tables have Row Level Security enabled (FR-SD-001).
        </p>
      ) : (
        <ul>
          {unprotected.map((t) => (
            <li key={t.name} className="card">
              <strong className="chip chip-danger">
                {t.schema}.{t.name}: RLS disabled
              </strong>
              <p>Why: Any role with table grants can read or modify all rows without a policy.</p>
              <p>
                What to do: Run{" "}
                <code className="mono">
                  ALTER TABLE {t.schema}.{t.name} ENABLE ROW LEVEL SECURITY;
                </code>{" "}
                and add an explicit <code className="mono">TO</code> policy.
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
