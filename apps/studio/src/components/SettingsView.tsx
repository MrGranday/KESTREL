import type { StudioMode } from "../lib/i18n.ts";
import { copyForMode } from "../lib/i18n.ts";
import type { KeyMetadataView } from "../lib/telemetry-views.ts";

interface SettingsViewProps {
  readonly mode: StudioMode;
  readonly projectRef: string;
  readonly region: string;
  readonly keys: readonly KeyMetadataView[];
}

export function SettingsView({
  mode,
  projectRef,
  region,
  keys,
}: SettingsViewProps): React.JSX.Element {
  const copy = copyForMode(mode);

  return (
    <section className="card" aria-label={copy.settingsLabel}>
      <h2>{copy.settingsLabel}</h2>
      <p>
        Project ref: <code className="mono">{projectRef}</code> · Region:{" "}
        <code className="mono">{region}</code>
      </p>

      <h3>API Keys (Metadata Only)</h3>
      <p>Secret material is never stored or re-displayed after initial creation (SEC-SEC-01).</p>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Kind</th>
            <th scope="col">Prefix</th>
            <th scope="col">Status</th>
            <th scope="col">Created</th>
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => (
            <tr key={k.id}>
              <td>{k.name}</td>
              <td className="mono">{k.kind}</td>
              <td className="mono">{k.prefix}…</td>
              <td>
                <span className={k.status === "active" ? "chip chip-ok" : "chip chip-warn"}>
                  {k.status}
                </span>
              </td>
              <td className="mono">{k.createdAtIso}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
