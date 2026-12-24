# DESIGN_SYSTEM.md — Studio (Dashboard) Design and UX Rules

> Goal: a dashboard that a complete beginner can use safely and an expert can use fast. Calm, clear, fast, accessible, and hard to misuse.
> Implemented in `packages/ui` (components) and `apps/studio` (screens). All user-visible strings come from the i18n catalogue (never hard-coded).

## 1. Design principles
1. **Clarity over density.** One primary action per screen; progressive disclosure; advanced options behind "Show technical details".
2. **Safe by design.** Dangerous actions are slow and explicit; safe actions are fast. Risk is shown before commitment (diff, cost, who-gains-access).
3. **Say what happened, why, and what next.** Every error and empty state has these three parts.
4. **Two depths, one system.** Simple Mode (plain words, visual tools) and Developer Mode (SQL, config, logs) operate on the same objects; switching loses nothing.
5. **Everything is explainable.** Cost, limits, security score, access, and errors have "why?" affordances with evidence.
6. **Fast and light.** Perceived performance matters: skeletons, optimistic UI where safe, virtualised tables, no layout shift.
7. **Accessible by default (WCAG 2.2 AA).** Keyboard complete, visible focus, screen-reader labels, colour is never the only signal, respects reduced motion and zoom.

## 2. Design tokens (semantic; define once in `packages/ui/tokens`)
Use semantic names, not raw colours, in components. Provide light and dark themes with equal quality and tested contrast.

| Token group | Tokens (examples) | Rules |
|---|---|---|
| Color roles | `bg.canvas`, `bg.surface`, `bg.raised`, `fg.primary`, `fg.secondary`, `fg.inverse`, `border.subtle`, `border.strong`, `accent.primary`, `status.success`, `status.warning`, `status.danger`, `status.info`, `focus.ring` | Text contrast ≥ 4.5:1 (3:1 for large text and UI boundaries); verify both themes with automated checks. Brand accent suggestion: deep navy + teal + amber (matches SRS), adjust after usability tests. |
| Typography | `font.sans`, `font.mono`; scale: 12, 14 (base), 16, 20, 24, 32 | System-safe font stack with fallbacks; mono for code/IDs; max line length ~ 70–80 chars for prose; no text below 12 px. |
| Spacing | 4-pt grid: 4, 8, 12, 16, 24, 32, 48 | Consistent density modes: comfortable (default) and compact (Developer Mode). |
| Radius/elevation | `radius.sm/md/lg`, `shadow.1/2/3` | Elevation conveys layering, not decoration. |
| Motion | durations 100–200 ms; easing standard | Respect `prefers-reduced-motion`; no motion required to understand state. |
| Breakpoints | 360, 768, 1024, 1440 | Studio supports phones for critical tasks (view data, approve changes, restore, usage). |

## 3. Layout and navigation
- **App shell:** left navigation (collapsible), top bar (organisation/project switcher, search/command palette, notification bell, help, user menu), main content, optional right-hand details panel.
- **Command palette** (`Ctrl/Cmd+K`): navigate, run actions, search docs/tables/policies; every Studio action is also available via CLI/API (SRS FR-AG-007), shown as "Copy CLI command".
- **Project home:** health, safety score, usage vs cap, recent changes, quick actions, next recommended step.
- **Primary sections:** Data, Authentication, Storage, Functions, Realtime, Jobs/Automations, Notifications, Security (policies, advisors), Logs & Traces, Usage & Billing, Branches & Deployments, Time Machine (history/restore), Settings (keys, team, domains, integrations).
- Breadcrumbs and consistent page headers (title, status chip, primary action, secondary menu).

## 4. Core components (each with loading, empty, error, permission-denied states)
| Component | Requirements |
|---|---|
| Button | Variants: primary, secondary, tertiary, destructive. Disabled states explain why (tooltip/inline text). Loading state prevents double-submit. |
| Form fields | Visible labels (never placeholder-only), help text, inline validation on blur/submit, error summary with focus management, autocomplete attributes, password managers supported, no paste blocking. |
| Data table | Server-side pagination/sorting/filtering with keyset cursors; virtualised rows; column resize/hide; keyboard navigation; row selection with bulk actions; empty/error states; export. Spreadsheet-style editing in Simple Mode with undo/redo. |
| Code/SQL editor | Syntax highlighting, autocompletion, run with `Ctrl/Cmd+Enter`, **read-only default on production**, explain plan, query history, row-count guard before UPDATE/DELETE. |
| Dialog/confirm | Plain-language consequence summary; for destructive actions show **what will be affected (counts), restore point, who approves**, and require typing the resource name. Never auto-focus the destructive button. |
| Diff viewer | Side-by-side for migrations, policies, config; highlights "who gains access" and "data loss risk". |
| Toast/inline alerts | Non-blocking for success; persistent for errors needing action; ARIA live regions. |
| Status chips | Text + icon + colour; statuses: healthy, degraded, provisioning, hibernating, suspended, capped, failed. |
| Charts | Accessible (labels, table alternative), colour-blind-safe palettes, units and time zone shown. |
| Empty states | Explain the value, show the next step, offer a template/sample. |
| Skeletons | For anything > 200 ms; no spinners-only for page loads. |
| Notification center | See §8. |

## 5. Simple Mode (non-technical users)
- Plain-language vocabulary: "Table" → "List of things", "Row" → "Item", "RLS policy" → "Who can see or change this" (with a link to the technical view). Maintain the glossary in the i18n catalogue.
- **Describe your app** wizard: input → proposed plan (what will be created, who can see what, cost estimate, what can be undone) → approve → apply with restore point → success screen with "what next".
- **Visual rules builder** compiles to policies; always shows the plain-language sentence and the technical SQL behind a toggle; runs the simulator before apply.
- **Safety Score** card with ranked, one-click fixes; each fix previews its effect and is reversible.
- **Spreadsheet editor**, forms builder, admin-panel generator, templates gallery, "Time Machine" with human-readable restore preview ("This brings back 143 items and changes 12").
- Guardrails: spend cap is on by default; destructive operations require approval; public exposure of data triggers a clear warning with example of who can see it.

## 6. Developer Mode
- Compact density, keyboard-first, SQL/CLI parity, request explorer with trace waterfall, policy simulator with explanation of the responsible clause, migration risk report, config diff across environments (secrets redacted), copy-as-curl/CLI/SDK snippets.

## 7. Content and tone
- Voice: calm, direct, respectful. No blame, no jargon without explanation, no humour in errors.
- Error pattern: **What happened** (one sentence) → **Why** (when evidence exists; never guess) → **What to do** (action button) → **Details** (expander with raw code and request ID).
- Numbers: show units and period ("2.3 GB of 5 GB this month"); money with currency; dates localised with time zone.
- Never expose another user's data in messages; never confirm whether an account exists on auth screens.

## 8. Notification UX (see docs/NOTIFICATIONS.md for backend)
- Bell with unread count (accessible name includes the count); panel groups by severity: **Needs action**, **Warnings**, **Info**; each item has title, plain-language body, timestamp, source, and one primary action; mark read/unread, snooze, and archive.
- Preferences page: per channel (in-app, email, chat webhook, SMS where allowed) × per category (security, billing/caps, deployments, incidents, product updates). **Security and billing-critical categories cannot be fully disabled** (at least one channel remains).
- Never include secrets or sensitive data in notification text; deep link to the authenticated page for details.
- Rate-limit and de-duplicate: group repeated events ("12 failed logins in 10 minutes"); no notification storms.

## 9. Accessibility checklist (per screen)
Keyboard-only walkthrough; logical focus order; focus visible and not obscured; skip link; landmarks and headings hierarchy; form labels/errors programmatically associated; ARIA only when native elements cannot do it; target size ≥ 24×24 CSS px (prefer 44 on touch); no keyboard traps; reflow at 320 px width; text spacing and zoom to 200%; captions/transcripts for media; screen-reader smoke test; automated checks in CI plus manual audit per release.

## 10. Internationalisation
All strings via message catalogue with ICU-style plurals; locale-aware dates/numbers/currency; RTL support using logical CSS properties; no string concatenation for sentences; test pseudo-locale and an RTL locale in CI. Initial locales per SRS FR-SM-010.

## 11. Performance budgets (Studio; to measure and enforce in CI)
Initial route JS budget and Largest Contentful Paint target set in Phase 1 after baselining (record in docs/agent/MEMORY.md); route-level code splitting; virtualised lists; debounce search; web-worker for heavy parsing; avoid blocking main thread > 50 ms; images optimised; no layout shift on data load.

## 12. Front-end security rules (Studio)
Strict Content-Security-Policy (no inline script; nonces/hashes if needed), `frame-ancestors` none, Trusted Types where supported, sanitise any rendered rich text, no tokens in web storage (use secure, HttpOnly cookies or in-memory with refresh via cookie), CSRF protection, SRI for any third-party asset (prefer none), dependency allow-list, no secrets in bundle (CI bundle scan), error boundaries that never print raw server errors, clickjacking protection, secure `postMessage` handling.

## 13. Design process rules for the AI
1. Build the component in `packages/ui` with stories/tests (states, a11y) before using it in a screen.
2. Never hard-code colours, spacing, or strings; use tokens and the i18n catalogue.
3. Every new screen: wireframe note in the PR (purpose, primary action, states), keyboard flow, copy reviewed for plain language.
4. Visual regression tests for key screens (light/dark, LTR/RTL).
5. If a UX decision is unclear, propose 2 options with trade-offs and ask; do not invent flows that touch security, billing, or deletion.
