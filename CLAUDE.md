# CLAUDE.md — instructions for Claude Code in this project

A toolkit for building **Pipefy + n8n automations** faster (scaffolds, inspection
scripts, and a quirks cheat-sheet). Also read `GOTCHAS.md` (technical detail),
`CONTRIBUTING.md` (process), and `README.md` (usage).

## Before building any flow
1. **Read `GOTCHAS.md`.** Don't trust memory/theory about Pipefy/n8n — those quirks cost hours.
2. **Run discovery before coding:** `node discovery.js --env <.env> --pipe|--phase|--card|--mutations …`
   to confirm field types, slugs, options, and the REAL shape of the responses.
3. **Start from a scaffold** in `scaffold/` instead of building from scratch.

## Rules that break things most (summary — detail in GOTCHAS)
- **Pipefy GraphQL returns errors with HTTP 200** (the body has `errors`). Always check
  `response.data`/`errors`; never trust the node status or `success:true` — confirm on the card.
- **`updateCardField` vs `updateFieldsValues`:** 1 field / mutually exclusive branches →
  `updateCardField` (`new_value` is a **list**); ≥2 fields on the same path → `updateFieldsValues`.
  Use `node n8n.js --lint <WF_ID>`.
- **`findCards` wants the FORMATTED value**; **field ids vary per pipe**; empty fields are
  omitted by `card(id){fields}`.
- **n8n Code node = sandbox:** `URL`, `fetch` **don't exist**. Use `split`. **Don't use
  regex with `\`** in code written via the API (the backslashes vanish in transport).
- **n8n 2.0 (Save & Publish):** production and calls via `executeWorkflow`/webhook run the
  **PUBLISHED** version; the editor is a draft. After editing, **Publish**. **API PUT already
  publishes** and accepts only `{name,nodes,connections,settings}` — filter `settings`.
- **`pinData` hijacks the node's output** (returns a fixed value, doesn't execute). Suspect it
  when the test ignores your parameters.
- **Conditionals (`createFieldCondition`) NEVER in bulk on the parent of a PRODUCTION pipe.**
  Only in a test environment. Before creating, run the gate:
  `node discovery.js --check-cond --pipe <id> --fields <ids>`.

## Pipefy environments (where to run each thing)
- **Reads** → any pipe, including production. Safe.
- **Writes/actions** → **never directly in production**. Small/one-off → a test pipe;
  large/risky/disposable (bulk, phase duplication, conditionals, delete) → a disposable
  training pipe. Configure the ids in `PIPEFY_TEST_PIPES` (`.env`).

## Test = validate in the real environment (not "looks right")
- **Dry-run first:** disable the write nodes and run. If the flow is called via
  `executeWorkflow`, **publish** the version with them disabled.
- **Real run:** enable, run, and **confirm on the card** with `node discovery.js --card <id>`.

## NEVER
- Commit secrets (`.env`, tokens). They're in `.gitignore` — keep it that way.
- Trust `success:true` / the node status without checking the card.
- Use `new URL()` in an n8n Code node.
- Create conditionals / duplicate a phase / run a bulk action on the parent of a production pipe.

## Tools
- `discovery.js` — Pipefy inspection (fields, mutations, report, card, automations, `--dump`, `--check-cond`).
- `n8n.js` — n8n inspection (`--creds`, `--workflows`, `--get`, `--exec`, `--lint`, `--snapshot`).
- `timing.js` — measures real automated run time and generates the ⏰ field text.
- `time-in-phase.js` — time a card spent in a phase, counted over business hours.
- `pipe-sandbox.js` — create/delete disposable pipes for risky tests.
