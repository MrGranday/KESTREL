import { formatBytes, formatMoneyCents } from "../lib/format.ts";
import type { StudioMode } from "../lib/i18n.ts";
import { copyForMode } from "../lib/i18n.ts";
import { usagePercent, usageSeverity } from "../lib/telemetry-views.ts";
import type { UsageMetric } from "../lib/telemetry-views.ts";

interface UsageViewProps {
  readonly mode: StudioMode;
  readonly metrics: readonly UsageMetric[];
  readonly spendCents: number;
  readonly spendCapCents: number;
}

function formatMetricValue(value: number, unit: UsageMetric["unit"]): string {
  if (unit === "bytes") {
    return formatBytes(value);
  }
  return `${value.toLocaleString("en-US")} ${unit}`;
}

export function UsageView({
  mode,
  metrics,
  spendCents,
  spendCapCents,
}: UsageViewProps): React.JSX.Element {
  const copy = copyForMode(mode);
  const spendPct = usagePercent(spendCents, spendCapCents);
  const spendSev = usageSeverity(spendCents, spendCapCents);

  return (
    <section className="card" aria-label={copy.usageLabel}>
      <h2>{copy.usageLabel}</h2>

      <div className="card">
        <h3>Hard Spend Cap</h3>
        <p>
          Current period:{" "}
          <strong>
            {formatMoneyCents(spendCents)} of {formatMoneyCents(spendCapCents)}
          </strong>{" "}
          <span className={`chip chip-${spendSev}`}>{spendPct}%</span>
        </p>
      </div>

      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Dimension</th>
            <th scope="col">Used</th>
            <th scope="col">Limit</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map((m) => {
            const pct = usagePercent(m.used, m.limit);
            const sev = usageSeverity(m.used, m.limit);
            return (
              <tr key={m.id}>
                <td>{m.label}</td>
                <td className="mono">{formatMetricValue(m.used, m.unit)}</td>
                <td className="mono">{formatMetricValue(m.limit, m.unit)}</td>
                <td>
                  <span className={`chip chip-${sev}`}>{pct}%</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
