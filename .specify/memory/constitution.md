<!--
Sync Impact Report
- Version change: template (unversioned) → 1.0.0 (initial ratification)
- Modified principles:
  - [PRINCIPLE_1_NAME] → I. Container-Only Toolchain
  - [PRINCIPLE_2_NAME] → II. Strict TypeScript & Shared Contracts
  - [PRINCIPLE_3_NAME] → III. Local-First, Cloud-Ready
  - [PRINCIPLE_4_NAME] → IV. Free-Tier & Budget Discipline
  - [PRINCIPLE_5_NAME] → V. Verification & Safe Deploys
- Added sections:
  - Technology Stack & Operational Constraints
  - Development Workflow & Quality Gates
- Removed sections: None
- Follow-up TODOs: None
-->

# metr-by Constitution

## Core Principles

### I. Container-Only Toolchain
Node.js MUST NOT be installed on the host operating system. All `npm`, `tsc`, `wrangler`, build,
lint, and test commands MUST execute inside the VS Code Dev Container (Node 22) or an equivalent
Docker container. Installed packages (`node_modules`) MUST remain isolated inside a Docker named
volume so host filesystems stay clean and native Linux binaries remain consistent.

### II. Strict TypeScript & Shared Contracts
All workspaces (`packages/shared`, `collector`, `worker`, `web`) MUST use strict TypeScript and
Zod validation. Domain types, lenient external-payload parsers, shared calculations, and
inter-service API contracts MUST live in `packages/shared` as the single source of truth so
collector, worker, and frontend cannot drift.

### III. Local-First, Cloud-Ready
Every component MUST run end-to-end locally inside the Dev Container with zero cloud credentials
required (local D1 SQLite via Wrangler, local filesystem warehouse sink, optional/skippable AI and
notification keys). Promotion to Cloudflare (Workers, D1, Static Assets) and GCP (GCS staging +
BigQuery batch loads) MUST be controlled solely through environment configuration without
architectural rewrites.

### IV. Free-Tier & Budget Discipline
All storage, query, and compute designs MUST stay within Cloudflare Free Tier ($0/mo) and a hard
GCP cap of ≤ $10/mo. D1 schemas MUST minimize secondary indexes, batch writes efficiently, and
serve dashboard traffic from edge-cached snapshots. GCP warehouse ingestion MUST use free Batch
Load jobs from staged files rather than paid streaming inserts.

### V. Verification & Safe Deploys
Every change MUST pass `npm run typecheck` and automated tests (`npm test`) inside Docker before
being considered complete. Agents and contributors MUST NOT push to `main`, deploy to Cloudflare,
apply remote D1 migrations, or perform destructive cloud changes without explicit user
confirmation.

## Technology Stack & Operational Constraints

- **Monorepo:** npm workspaces on Node 22 (`packages/shared`, `collector`, `worker`, `web`).
- **Runtime Targets:** Dev Container / Docker for `collector`; Cloudflare Workers + D1 + Workers
  Static Assets for `worker` and `web`; GCP GCS + BigQuery for historical warehousing.
- **Data Collection Compliance:** External requests MUST be politely throttled and MUST NOT bypass
  WAFs, rate limits, or CAPTCHAs.

## Development Workflow & Quality Gates

- **Type & Test Gate:** Run `npm run typecheck` and `npm test` inside Docker before committing.
- **Clean Repository Hygiene:** Never commit `node_modules/`, `dist/`, `.wrangler/`, `data/`,
  `.env`, or `.dev.vars`.
- **Release Approval Gate:** Explicit user confirmation is required prior to any `git push`,
  production Worker deployment, remote database migration, or cloud billing/resource change.

## Governance

This constitution supersedes ad-hoc conventions across the `metr-by` repository. All feature
specifications, plans, and pull requests MUST verify compliance with these principles, and any
introduced complexity MUST be explicitly justified against them.

- **Amendment Procedure:** Propose changes via `/speckit-constitution`, document the rationale in
  the Sync Impact Report, and obtain user approval before committing.
- **Versioning Policy:** Follow semantic versioning (`MAJOR.MINOR.PATCH`) — `MAJOR` for
  incompatible principle removals or redefinitions, `MINOR` for new principles or materially
  expanded guidance, and `PATCH` for clarifications or editorial fixes.
- **Runtime Guidance:** Operational workspace rules and command guardrails are maintained in
  `AGENTS.md` and MUST remain aligned with this constitution.

**Version**: 1.0.0 | **Ratified**: 2026-12-06 | **Last Amended**: 2026-12-06
