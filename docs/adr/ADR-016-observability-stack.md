# ADR-016 — Observability stack

- **Status:** PROPOSED (human acceptance required; note: no vendor lock-in per §9.3)
- **Date:** 2026-10-13
- **Deciders:** (human owners)
- **Context:** SRS §9.3 prescribes OpenTelemetry everywhere, VictoriaMetrics/Prometheus metrics, ClickHouse for logs/traces, Grafana internal — chosen for low cost per GB of logs (§14.4 cost lever 5) and OTel vendor neutrality. NFR-OBS-001 already mandates `x-request-id` + trace propagation; the gateway stub and SDK already emit/propagate request IDs. ARCHITECTURE.md §12 sets the OTel baseline.
- **Options:**
  1. **Documented stance (recommended): OTel SDKs/collector + Prometheus-compatible metrics + ClickHouse logs/traces + Grafana dashboards.** Matches §9.3; keeps SaaS-vendor spend at zero in MVP.
  2. **SaaS observability (Datadog-class).** Rejected for MVP: cost and lock-in contradict §14.4; revisit only on measured pain.
- **Decision:** Option 1, pending human acceptance. Collector/dashboard configs live in `infra/observability/` when P1-E01-T02 unblocks (needs ADR-009 for where they run).
- **Consequences:** Easier: trace-per-request with cost attribution (FR-OB-010..014), SLO dashboards. Harder: the team operates the pipeline (retention/sampling discipline from day one, or log volume becomes a cost incident).
- **Verification:** End-to-end trace test (failed request → clickable trace, FR-OB-011); log-volume budget in CI; audit-log separation test (SEC-LOG-02).
