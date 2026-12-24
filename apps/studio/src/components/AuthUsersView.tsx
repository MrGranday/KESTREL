import { useState } from "react";
import type { StudioMode } from "../lib/i18n.ts";
import { copyForMode } from "../lib/i18n.ts";
import { filterAuthUsers } from "../lib/telemetry-views.ts";
import type { AuthUserRecord } from "../lib/telemetry-views.ts";

interface AuthUsersViewProps {
  readonly mode: StudioMode;
  readonly users: readonly AuthUserRecord[];
}

export function AuthUsersView({ mode, users }: AuthUsersViewProps): React.JSX.Element {
  const copy = copyForMode(mode);
  const [query, setQuery] = useState("");
  const visible = filterAuthUsers(users, query);

  return (
    <section className="card" aria-label={copy.authLabel}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "8px",
          flexWrap: "wrap",
        }}
      >
        <h2>{copy.authLabel}</h2>
        <div>
          <label htmlFor="auth-user-search">Search users</label>{" "}
          <input
            id="auth-user-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by email or ID…"
          />
        </div>
      </header>

      {visible.length === 0 ? (
        <p>No matching users found.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">ID</th>
              <th scope="col">Email</th>
              <th scope="col">Role</th>
              <th scope="col">MFA</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((u) => (
              <tr key={u.id}>
                <td className="mono">{u.id}</td>
                <td>{u.email}</td>
                <td className="mono">{u.role}</td>
                <td>
                  <span className={u.mfaEnabled ? "chip chip-ok" : "chip chip-warn"}>
                    {u.mfaEnabled ? "Enabled" : "Off"}
                  </span>
                </td>
                <td>
                  <span className={u.status === "active" ? "chip chip-ok" : "chip chip-danger"}>
                    {u.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
