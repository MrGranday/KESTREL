# Studio (`@kestrel/studio`, private)

React + TypeScript dashboard (ADR-001). **Partial scaffold (P1-E07):** app shell, backend-health card (loading/ok/error states per docs/standards/DESIGN_SYSTEM.md §4), pure lib helpers with tests. Real sections (Data, Auth, Storage, …) arrive per `docs/phases/PHASE-1.md` E07.

## Run / test (Node ≥ 24.19.0)

```sh
npm install
npm run typecheck
npm test            # node --test for src/lib (no DOM runner yet; component tests arrive with first screens)
npm run lint
npm run format:check
npm run build       # vite production bundle into dist/
npm run dev         # vite dev server on 127.0.0.1:5173
```

Configure the API address with `VITE_API_BASE_URL` (default `http://127.0.0.1:3001`); https required except loopback.

## Security notes

- No tokens in web storage (DESIGN_SYSTEM §12): this scaffold keeps no credentials at all — the health probe is unauthenticated.
- No inline scripts in `index.html`; CSP/`frame-ancestors` headers are a deployment concern (documented here, enforced at the edge).
- Server data is untrusted until narrowed (`src/lib/health.ts` validates shape; failures show generic messages, never server text).
- Money uses integer cents; units always shown (DESIGN_SYSTEM §7).
- AuthN/Z: none yet — routing guards later are UX-only; the server enforces (CODING_STANDARDS §3).
