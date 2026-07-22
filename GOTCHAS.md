# Pipefy + n8n — Gotchas / cheat-sheet

Quirks learned building triage/billing automations in production. Read before building
a new flow. *(Every "real case" below was lived in production; IDs, names, and internal
data have been removed from this public version.)*

## Pipefy GraphQL

- **CNPJ/ZIP must be a TEXT field (`short_text`), NEVER numeric.** A numeric field
  **eats the leading zero** (ZIP `01310-100`, a CNPJ starting with `0`) → corrupted value
  and the automation breaks. When **duplicating/creating a flow, check the type** of these
  fields (`discovery.js --dump` shows it). If you can't change the field type (it's bound to
  another flow), return the value **already formatted in a text field** to copy/paste.
- **Alphanumeric CNPJ (new Brazilian tax-ID format) breaks `cnpj.replace(/\D/g,'')`** — the
  `\D` strips the letters of the new format (`AB.123.CDE/4567-89`). Sanitize with
  `String(x||'').replace(/[^0-9A-Za-z]/g,'').toUpperCase()` and only `.padStart(14,'0')`
  when `/^\d+$/` (numeric) — that keeps the alphanumeric case and **doesn't break** the
  existing numeric CNPJ (check digit / leading zero intact). ⚠️ `\D` on
  **phone/CPF/CNAE/ZIP** is fine (they stay numeric) — only change the CNPJ line.
- **`findCards` needs the FORMATTED value** of the field (e.g. CNPJ `12.345.678/0001-90`,
  not just digits). With digits → 0 results.
- **Field ids vary per pipe** (e.g. `cnpj` in one pipe, `cnpj2` in another). Always confirm per pipe.
- **There is no `setCardLabels`** → use `updateCard(input:{ id, label_ids })`;
  `label_ids:[]` clears them. ⚠️ The `updateCard` *response* may echo the OLD labels —
  confirm with a separate `query { card(id){ labels{ name } } }`.
- **`updateFieldsValues` is ATOMIC** — one invalid value drops the write of ALL fields.
  And a GraphQL error comes back with **HTTP 200** (the body has `errors`); n8n marks the
  node "ok". Always check `response.data` / `errors`.
  - ⚠️ **But a PARTIAL error ≠ unusable `data`.** In a **read query** that pulls many
    fields, Pipefy sometimes returns **HTTP 200 with intact `data` + `errors[]`** where each
    error nulls only the `value` of **one** field (`INTERNAL_SERVER_ERROR` in a specific
    resolver; that `field.id` comes back `null`). **Do NOT `throw` just because `errors`
    exists** — that discards every card over a field you don't even use. Check the
    **usability of `data`** (e.g. `data.phase.cards.edges`), process what came through, and
    treat `errors` as a warning. Defensive guard: `fields.find(f => f.field && f.field.id === id)`.
    *(Real case: an entire run was aborted — 30 good cards discarded — over partial errors in
    unused fields; the same blind `throw` existed in a 2nd copied flow.)*
- **Field values are strict:** radio/select require the **exact string** of the option.
  **Connector** fields store card ids, not text.
- **Some fields come back as an OBJECT** (e.g. registration status `{codigo, data, motivo}`),
  not a string — map by `codigo`. Always look at the REAL API response, not the doc example.
- **`updateCardField`: `field_id` is `ID!` and `new_value` is a LIST type** (`[UndefinedInput]`).
  A typed `String!` variable fails ("Type mismatch"). Fix: inline a string literal (GraphQL
  coerces it to a list of 1) via `JSON.stringify(text)`, or type the variable correctly.
- **`options` (createPhaseField) and `fields` (create/updatePipeReport) are `[String]`**,
  even though a 1-level introspection shows "String". Pass an array (`["Yes","No"]`), not a
  JSON string. Confirm `kind: LIST` on the argument type.
- **Choosing the write mutation (a rule, not a preference):**
  - **1 field, or fields on mutually exclusive branches** → `updateCardField(input:{ card_id, field_id, new_value:[...] })`.
  - **≥2 fields on the SAME card, on the SAME path** → `updateFieldsValues` (1 call).
    Inside a loop this is a strong rule: each extra `updateCardField` per card multiplies the
    ~1-call-per-card bottleneck. Use `n8n.js --lint <WF_ID>` to find sequential
    `updateCardField` calls (candidates to merge).
  - A clickable link only renders in a **long_text** field (HTML `<a href>`); short_text shows raw text.
- **Attach a file to a card (presigned URL) — 4-step recipe**
  (scaffold: `scaffold/presigned-upload.subflow.json`):
  1. `createPresignedUrl(input:{ organizationId, fileName }){ url }` — **requires `organizationId`** (get it with `discovery.js`).
  2. Extract the object key from the URL (in a Code node):
     `url.split('?')[0].split('://')[1].split('/').slice(1).join('/')` — no bucket/domain
     hardcoded. ⚠️ **Do NOT use `new URL(url).pathname`** — the `URL` global **doesn't exist
     in the Code node sandbox**; ⚠️ **avoid regex with `\`** if you write the code **via the
     API** (backslashes vanish in the JSON→curl→n8n transport). Plain `split` survives both.
  3. **PUT** the binary directly to the `url` (S3), header `Content-Type` = mimetype. ⚠️
     httpRequest/Code **don't forward the binary** — reference the binary from the node that had it.
  4. `updateCardField(... new_value:["<file_key>"])` — `field_id` is the slug of the
     **attachment** field; `new_value` is a **LIST**.
- **`card(id){ fields }` only returns FILLED fields** (empty ones are omitted). Good for a
  "== Yes" gate (empty → skip), but be careful assuming presence.
- **`field.internal_id` ≠ a report column token.** The report token is `field_<N>_string`
  (N = an opaque sequential pipe counter). But the **field slug works directly** as
  `fields`/`field` in the report — you rarely need N.

## Pipefy — Reports via API

- **Read config:** `pipe(id){ reports{ id name filter fields } }` — `filter` comes as
  **Json (a string)**, `fields` is a list of column tokens.
- **Edit:** `updatePipeReport(input:{ id, name, filter, fields })` (filter is a
  `ReportCardsFilter` input, NOT the Json string). **Always read the current filter, convert
  it, and re-send the whole thing** (the update replaces, it doesn't merge). Back up first.
- **The `filter` Json uses `last_id` (snake); the `ReportCardsFilter` input uses `lastId` (camel).**
- ⚠️⚠️ **A FLAT-format filter via the API breaks the reports screen (BLANK page), even though
  the export still works.** `updatePipeReport` accepts `filter:{ queries:[...], operator }`
  (flat, **no `groups`**) and the API export comes out fine — but the new UI does
  `filter.groups.map(...)` and without `groups` it throws `Cannot read properties of undefined
  (reading 'map')` → blank screen. **Fix:** write the filter **nested** (the input is
  recursive — `groups: [ReportCardsFilter!]`, `operator` required at each level), mirroring a
  report that opens. Diagnosis: F12 → Console shows the `.map of undefined`.
- ⚠️ **LIMIT: ~50 `exportPipeReport` per 24h, PER PIPE** (confirmed in the official docs; it
  used to be 25). The reset is **24h from the LAST request**, not midnight. **Calls that FAIL
  count too** → blowing it breaks the report flows of the whole pipe. Mitigations: (a) in
  tests, **don't re-export every round** — pin the output and iterate from it (⚠️ `pinData` is
  a trap — unpin afterward); (b) when you can, **prefer phase pagination**
  (`phase(id){ cards(first:50, after) }` with a cursor) over re-exporting.
- The report has **reindex LAG** (seconds to ~1-2 min). Fine for hourly scheduling; **don't**
  rely on an instant re-read. ⚠️ **Asymmetric lag:** a **filter** change reflects instantly;
  a **field value** change takes minutes → do NOT validate a field-based gate in real time via
  the report (do it in n8n).
- ⚠️ **In n8n: poll, don't blind-Wait.** Correct pattern (in
  `scaffold/report-scheduler.workflow.json`): export → **short Wait (~15s)** → query
  `pipeReportExport{ finishedAt fileURL }` → **IF `finishedAt` set?** → false loops back to
  Wait, true goes to Download. A fixed Wait without checking → if the report isn't done,
  `fileURL` comes back null and the Download breaks silently. The `id` query must reference the
  **export node by name** (`$('export').item.json…id`), not `$json`.
- ⚠️ **An iteration GUARD is MANDATORY in every poll loop**, not optional. A loop that goes
  back on the "false" branch (not ready) **runs forever and does NOT hit the error tracker**
  ("false" isn't an error). *(Real case: a poll loop ran for ~48h burning quota until someone
  noticed.)* Pattern: the **`attempt` counter travels in the item**, recovered via
  `$('<node>').item.json.attempt` (survives the httpRequest, which wipes `$json`); when it
  exceeds the cap → **`throw new Error(...)`** (becomes a real error → Error Trigger → Slack).
- **Columns (`fields`) accept the field slug** directly — no need for the opaque token.
  ⚠️ **But the slug does NOT always resolve — the column can come out EMPTY.** *(Real case: 3
  columns by slug came out blank in the export, while `card_id`/`due_date` worked.)* Fix: use
  the **`field_<N>_string`** token (find N by exporting a superset of columns and reading the
  raw xlsx). If a column is empty but the card has a value, this is it.
- ⚠️ **A DATE column in the export comes as an Excel SERIAL** (e.g. `46219.77083`), not a date.
  Convert: `new Date(Math.round((serial - 25569) * 86400 * 1000))` = a UTC instant.
- **Phone for WhatsApp dispatch (BR pattern) = `55 + area code(2) + 9 + 8` (13 digits)**, all
  required. **Sanitize, don't just validate:** insert the `9` for an old-format mobile (area
  code + 8 digits starting 6–9); landlines and junk don't get WhatsApp → flag them. ⚠️
  Trade-off: inserting the 9 into a typo-truncated number can hit the wrong number — only
  recover the clear old-mobile pattern.

## Pipefy — NATIVE automations (careful, they overwrite n8n!)

- Pipefy automations can **erase/overwrite fields n8n just wrote**. *(Real case: an
  `update_card_field` automation on `card_moved` copied an empty source field over the
  destination → zeroed the link right after n8n wrote it.)* Symptom: "n8n wrote it, but the
  field went empty seconds later".
- **List/inspect:** `automations(organizationId:<org>, repoId:<pipeId>, first:80){ edges{ node{ id name active event_id action_id } } }`
  and `automation(id){ ... action_params{ field_map{ fieldId value } } event_params{ inPhaseId } }`.
  Get the `org` from `pipe(id){ organizationId }`. (`pipe.automations` does NOT exist — it's a
  top-level `automations` query.) `discovery.js --automations --pipe <id>` does this.

## Pipefy — Operations by risk (test environments)

Rule: **read on any pipe; never write directly in production.** Pick the environment by the
size of the action. The "risk" almost always comes from a **wrong/nonexistent field id**.

| Operation | Risk | Where to run | Mitigation |
|---|---|---|---|
| Read fields/context, `discovery.js` | low | any (incl. prod) | — |
| `updateCardField`/`updateFieldsValues` (1 card) | medium | test (disposable card) | confirm on the card (HTTP 200 w/ error) |
| `moveCardToPhase`, `createCard`, attach | medium | test | confirm `current_phase`/card |
| **BULK action** (loop over many cards) | high | test/training | dry-run, idempotency, export limit |
| **Duplicate phase / bulk `createPhaseField`** | high | training (disposable) | confirm real ids with `discovery.js --dump` |
| **`createFieldCondition` (conditionals)** | **critical** | **training only** + `--check-cond` | never on the production parent |
| `deletePhase` / `deletePipe` (destructive) | **critical** | disposable training only | — |

- ⚠️ **NEVER create conditionals (`createFieldCondition`) in bulk on the PARENT of a
  PRODUCTION pipe.** Wrong or **nonexistent** `phaseFieldId`/`field_address` leave the pipe
  **inconsistent**: the parent won't open, or opens with **blank cards** — across the WHOLE
  pipe. Worse: the **conditionals screen itself may not open**, making it impossible to delete
  the bad ones. **Mandatory gate:** `node discovery.js --check-cond --pipe <id> --fields <ids>`
  — blocks if the pipe isn't in `PIPEFY_TEST_PIPES` and flags ❌ nonexistent ids. Contingency:
  `deleteFieldCondition(input:{id})`.
- **Disposable pipe on demand:** `pipe-sandbox.js --clone <TEMPLATE>` clones, renames to
  `[SANDBOX] …`, **disables the automations**, and warns about connectors; `--delete <id> --yes`
  only deletes `[SANDBOX]` pipes from its own ledger. `clonePipes`/`deletePipe` require an ADMIN token.

## n8n

- **n8n 2.0 — Save & Publish model:** the editor works on a **draft** (autosaved); the
  **PUBLISHED version** is what runs in production and in cross-workflow calls
  (webhook/schedule/`executeWorkflow`). Editing in the editor **doesn't go live** until **Publish**.
  - ⚠️ A parent that calls the sub-workflow runs the **PUBLISHED** version, not your draft.
    After editing, **Publish** before testing via the parent (or use the editor's "Execute
    workflow", which runs the draft).
  - ⚠️ **A sub-workflow dry-run via `executeWorkflow` does NOT work by disabling nodes in the
    editor** — the parent runs the published version. For a real dry-run: **publish** the
    version with the write nodes disabled, or test the sub in isolation.
  - **The public API PUT PUBLISHES directly** (`PUT /workflows/{id}` keeps
    `versionId === activeVersionId`). Detect a pending draft: `GET /workflows/{id}` →
    `versionId !== activeVersionId`. `n8n.js --get <id>` shows this.
  - ⚠️ **Changing a scheduleTrigger's cron via API PUT does NOT re-register the scheduler** —
    n8n keeps firing at the OLD times (the scheduler holds the cron from the last
    **activation**). **Fix: deactivate + reactivate** forces the re-registration.
- ⚠️ **`pinData` HIJACKS the node's output.** A "pinned" node returns the pinned output and
  **doesn't actually execute**. Classic symptom: the test always returns the same fixed values
  **ignoring** your parameters. **Before debugging parameters, check `pinData`:**
  `GET /workflows/{id}` → `.pinData`. **Remove it only in the editor** (Unpin) + save; the
  public API PUT does NOT clear pinData.
- **PUT `/workflows/{id}`** accepts only `{name, nodes, connections, settings}` (pinData/active
  are rejected → 400).
  - ⚠️ **`settings` itself gained subfields the PUT REJECTS** (`availableInMCP`, `binaryMode`)
    — the GET returns them and re-sending gives 400. **Filter `settings`** by an allowlist
    before the PUT (`executionOrder`, `saveDataSuccessExecution`, `saveDataErrorExecution`,
    `saveManualExecutions`, `saveExecutionProgress`, `timezone`, `errorWorkflow`,
    `executionTimeout`, `callerPolicy`).
  - ⚠️ **The PUT also rejects EXTRA props in `nodes`** (e.g. `placeholder:true` from editor
    nodes) → 400. Remove non-standard node keys before the PUT.
- **Code node = sandbox:** `URL`, `fetch`, and friends **don't exist** (`URL is not defined`).
  Use `split`. **Don't use regex with `\`** in code written via the API (backslashes vanish in
  transport) — prefer `split`.
- **Gate inside a loop (splitInBatches):** to skip an item, use an **IF** routing the "false"
  branch **back to the loop node**. Do NOT return `[]` from a node mid-loop (it stalls the
  loop). splitInBatches v3: output 0 = "done", output 1 = "loop".
- **Production executions (webhook/schedule) only save data** if
  `settings.saveDataSuccessExecution = "all"`. Manual executions always save.
- **Webhook response: `responseMode` `lastNode` vs `responseNode`.** A *Respond to Webhook*
  only sets the **HTTP status** (e.g. 429) when the webhook is in **`responseNode`** mode. In
  `lastNode` (always 200) the Respond is inert. ⚠️ When switching to `responseNode`, **EVERY
  terminal path needs a Respond** — a branch without one hangs **with no response → the client
  times out**. `respondWith: allIncomingItems` reproduces the `lastNode` shape.
- **Client IP in a webhook called by a backend (server-to-server).** If the webhook is called
  by a backend/gateway (signals: `user-agent: node`, an API-key header, **no** `origin`/`referer`),
  the **end user's IP does NOT arrive**: `x-real-ip`, `cf-connecting-ip`, and the first item of
  `x-forwarded-for` are all the **gateway's** IP. So a "per-IP" rate limit in n8n becomes
  **global per gateway**. ⚠️ And **it's no use for the gateway to forward the IP in
  `X-Forwarded-For`**: the **Cloudflare** at the n8n.cloud edge **overwrites** that header.
  **Solution:** the backend sends the client IP in a **custom header** (e.g. `X-Client-IP`),
  set **authoritatively** from the trusted hop (never from a value the browser controls), and
  n8n reads that header. **Diagnosis:** inspect the headers of a real execution
  (`includeData=true`) and the distribution of the IP source — if it concentrates on a few
  server IPs, this is it. *(Validated live with an "echo" webhook: the injected
  `X-Forwarded-For` was stripped by CF, the `X-Client-IP` arrived intact. Behind a CDN/API
  Gateway, the client IP may not even reach the backend — infra may need to expose it in a
  dedicated header that the backend reads and forwards.)*
- **Cursor pagination (GraphQL) with the HTTP Request node's NATIVE pagination** (Pipefy caps
  `first` at **50** → without paginating you lose cards beyond 50 **silently**): keep the
  `phase id` **inline** in the query (if it becomes a variable and you inject `variables`, the
  cursor overwrites the id); `options.pagination` = `updateAParameterInEachRequest`, body param
  `variables` = `={{ {after: $response.body.data.phase.cards.pageInfo.endCursor} }}`;
  `paginationCompleteWhen` = `hasNextPage === false`. The node emits **1 item per page** → use
  `$input.all()` in the following Code node.
- ⚠️ **`$('Node').item` (paired-item) BREAKS when a Code node AGGREGATES many items into 1**
  (e.g. building 1 CSV from N rows): it throws `Paired item data ... unavailable`. It's
  **intermittent** — passes with 1 item, breaks with many. **Solution:** to reference a node
  that always has 1 item (`Config`, `Token`), use **`$('Node').first().json.X`** (or
  `$items('Node')[0].json.X`) instead of `$('Node').item.json.X`.
- **`moveCardToPhase` also suffers the "HTTP 200 with error"**: the node looks "ok" but may not
  move. Confirm with `query{ card(id){ current_phase{ id name } } }`.
- **A `disabled` node PASSES THROUGH the input (doesn't execute)** and still shows in `runData`.
  If the output is identical to the input (no API response body), the node was disabled — handy
  for a dry-run.

## Credentials

- **Pipefy** = Bearer token → `httpBearerAuth` (`Authorization: Bearer <token>`), endpoint
  `https://api.pipefy.com/graphql`.
- ⚠️ **A workflow created/edited via the API can't access another workflow/owner's credential**
  — it can fail with `"Node <X> does not have access to the credential"`. Workaround: add the
  nodes to a workflow that **already** has that credential, or share the credential.
- ⚠️ **A *user* OAuth credential shared across many flows = a single point of failure.** One
  credential (e.g. a user Google OAuth2) used by N workflows **logs out every so often** →
  `403 "caller does not have permission"` and **every node that uses it and is fatal-on-error
  breaks the whole flow**. *(Real case: a credential logged out for ~1h40 and took down a
  form's CNPJ validation; a scan found dozens of fatal nodes across ~40 active workflows
  depending on the SAME credential.)* Mitigations, in layers:
  - **(a) Logging/recording nodes** → make them **non-fatal** (`onError: "continueErrorOutput"`
    + a Slack alert). A secondary record must not take down the main flow.
  - **(b) Nodes that read a reference base** (the flow needs the data) → do **NOT** make
    non-fatal (proceeding without the data does harm).
  - **(c) Root fix:** migrate the credential to a **service account** (server-to-server,
    doesn't log out) — fixes all flows at once.
  - **Find who depends on a credential:** scan `GET /workflows?limit=250` and filter nodes
    whose `credentials.*.id` matches, flagging `active && connected && onError != "continue*"`.

## Process

- **Validate the spec early** with the owner — specs/cards can be stale/wrong.
- **Front-load discovery:** run `discovery.js` (field types/options + mutation introspection +
  a sample response) BEFORE building.
