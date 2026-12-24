import { useState } from "react";
import type { PaletteCommand } from "../lib/command-palette.ts";
import { filterCommands, stepSelection } from "../lib/command-palette.ts";
import { STUDIO_STRINGS } from "../lib/i18n.ts";

interface CommandPaletteProps {
  readonly open: boolean;
  readonly commands: readonly PaletteCommand[];
  readonly onClose: () => void;
  readonly onSelect: (command: PaletteCommand) => void;
}

export function CommandPalette({
  open,
  commands,
  onClose,
  onSelect,
}: CommandPaletteProps): React.JSX.Element | null {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);

  if (!open) {
    return null;
  }

  const matches = filterCommands(commands, query);
  const clampedIndex = matches.length === 0 ? 0 : Math.min(selectedIndex, matches.length - 1);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex(stepSelection(clampedIndex, 1, matches.length));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex(stepSelection(clampedIndex, -1, matches.length));
      return;
    }
    if (event.key === "Enter") {
      const chosen = matches.at(clampedIndex);
      if (chosen !== undefined) {
        event.preventDefault();
        onSelect(chosen);
        onClose();
      }
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={STUDIO_STRINGS.commandPaletteTrigger}
      onKeyDown={handleKeyDown}
    >
      <div className="modal-panel">
        <label htmlFor="studio-cmd-input" className="mono">
          {STUDIO_STRINGS.commandPaletteTrigger}
        </label>
        <input
          id="studio-cmd-input"
          type="search"
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedIndex(0);
          }}
          placeholder={STUDIO_STRINGS.commandPalettePlaceholder}
          style={{ width: "100%", padding: "8px", marginTop: "8px", marginBottom: "12px" }}
        />
        {matches.length === 0 ? (
          <p>{STUDIO_STRINGS.commandPaletteEmpty}</p>
        ) : (
          <ul
            role="listbox"
            aria-label={STUDIO_STRINGS.commandPaletteTrigger}
            style={{ listStyle: "none", padding: 0, margin: 0 }}
          >
            {matches.map((cmd, idx) => (
              <li key={cmd.id} style={{ marginBottom: "4px" }}>
                <button
                  type="button"
                  role="option"
                  aria-selected={idx === clampedIndex}
                  className="btn"
                  style={{ width: "100%", justifyContent: "space-between" }}
                  onClick={() => {
                    onSelect(cmd);
                    onClose();
                  }}
                >
                  <span>
                    <strong>{cmd.label}</strong> ({cmd.category})
                  </span>
                  <code className="mono">{cmd.cliEquivalent}</code>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div style={{ marginTop: "12px", textAlign: "right" }}>
          <button type="button" className="btn" onClick={onClose}>
            {STUDIO_STRINGS.sqlCancelAction}
          </button>
        </div>
      </div>
    </div>
  );
}
