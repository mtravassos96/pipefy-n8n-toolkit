# Contributing

Contributions (scaffolds, gotchas, scripts) are welcome.

## Flow
- **GitHub Flow:** branch → PR against `main` → review → merge.
- Conventional Commits for messages (`feat:`, `fix:`, `docs:`, `chore:`…).

## Ground rules
- **Never commit secrets.** `.env`, tokens, and real IDs stay out of the repo (see `.gitignore`).
- Since the toolkit touches things that run in production, changes are expected to be
  **validated in a real test/training pipe** (dry-run → real run → check the card) before merge.
- When you edit `GOTCHAS.md`, mark each item as **"validated live (YYYY-MM-DD)"** or
  **"not tested"**, with evidence — a gotcha nobody verified is a guess.

## Scaffolds
- Build workflow JSON via a script/builder (object → JSON), not by hand-editing JSON
  (GraphQL-in-JSON escaping breaks easily).
- Use placeholders (`__PIPE_ID__`, `REPLACE_PIPE_CRED_ID`, `REPLACE_SLACK_TRIGGER_URL`);
  every workflow gets an **Error Trigger → Slack** pair.
- If an ID appears in ≥2 nodes, centralize it in a `Config` node.
