# pipefy-n8n-toolkit

Reusable assets that make building **reliable Pipefy + n8n automations** faster and
safer — discovery scripts, workflow scaffolds, run-time metrics, and a hard-won
gotchas cheat-sheet.

> **About this repo.** This is a **sanitized, open-source version of an internal
> toolkit** I built and my team adopted. Company-specific data, internal API docs,
> real IDs, and names have been removed; the engineering patterns are intact.

## Why this exists

Teams rebuild the same fragile automations and hit the same **silent failure modes**:
a pinned test node returning stale data so the test "lies"; draft-vs-published
confusion (production runs the published version, not the editor); native Pipefy
automations overwriting a field n8n just wrote; report reindex lag; GraphQL calls
returning **HTTP 200 with an `errors` body**. Each costs hours and recurs.

This toolkit turns that pain into reusable guardrails: **inspect before you build,
start from a battle-tested scaffold, lint for anti-patterns, and measure real ROI.**

## What's inside

- **[`GOTCHAS.md`](./GOTCHAS.md)** — the cheat-sheet of Pipefy/n8n quirks. **Read before building.**
- **`discovery.js`** — inspect Pipefy before building: field types/options, mutation
  introspection, reports, cards, native automations, full pipe `--dump`, and a
  `--check-cond` **safety gate** for conditionals.
- **`n8n.js`** — inspect n8n: credentials, executions, workflow structure,
  publish/draft state, and a **write-linter** (`--lint`).
- **`timing.js`** — measure real automated run time from actual executions and
  generate the ROI text for the card.
- **`time-in-phase.js`** — measure the business-hours time a card spent in a phase.
- **`pipe-sandbox.js`** — create/destroy **disposable pipes** to test risky
  operations (bulk actions, conditionals, phase duplication) without touching prod.
- **`scaffold/`** — importable n8n workflow templates, each with **Error Trigger → Slack**:
  - `report-scheduler` — *Schedule → report (poll **with a guard**) → loop → per-card action.*
  - `webhook-entry` — *Webhook (Pipefy calls) → per-card action.* The most common entry.
  - `presigned-upload` — sub-workflow to attach a file to a card (4-step presigned recipe).
  - `error-slack.snippet` — just the Error Trigger → Slack pair, to paste into a flow.
  - `timing-notify.snippet` — measure **in-flow** duration + notify success on Slack.

## Setup

1. `cp .env.example .env` and fill in `PIPEFY_TOKEN`, `N8N_BASE_URL`, `N8N_API_KEY`
   (and optionally `PIPEFY_TEST_PIPES`, `SLACK_ERROR_TRIGGER_URL`).
2. **Requirements:** Node.js + `curl` on PATH (`unzip` only for `discovery.js --report`).
   On **Windows**, use **Git Bash**.
3. Targets **n8n 2.0+** (Save & Publish model). Never commit `.env` (already gitignored).
4. No runtime dependencies — the scripts shell out to `curl` and print their own
   usage in the file header (open any script).

## Build a flow (in short)

1. **Read `GOTCHAS.md`.**
2. **Discover before coding:** `node discovery.js --env .env --dump --pipe <ID>` —
   confirm real field types/ids/options (don't trust memory).
3. **Start from a `scaffold/`** — replace placeholders (`__PIPE_ID__`, the `pipe`
   credential, the Slack URL) and the per-card action node.
4. **Test = validate in a real test pipe** — dry-run (write nodes disabled) → real run
   → check the card. On **n8n 2.0**, click **Publish** (production and webhook/parent
   calls run the *published* version, not the draft).

## Patterns worth reusing

- **Idempotency via report filter:** filter by phase / empty field → processed cards
  drop out of the selection on their own.
- **Config node when an ID is reused:** an ID that appears in ≥2 nodes → centralize it
  in a `Config` node; single use can stay inline.
- **Error Trigger → Slack in every workflow** (see `scaffold/error-slack.snippet.json`).

## Stack

Node.js · Pipefy GraphQL API · n8n public API · `curl`.

## License

[MIT](./LICENSE) © Matheus Travassos
