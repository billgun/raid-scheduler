# Instructions for AI agents working in this repo

Read `context.md` first for the current state, design and gotchas.

## Working agreements
- Test first. Write the failing test, watch it fail, then implement. Run the whole suite before calling anything done: `cd worker && npx vitest run && npx tsc`, and for the plugin `dotnet build plugin/RaidScheduler.sln -c Release` (0 warnings) and `dotnet test plugin/RaidScheduler.Tests`.
- Plugin logic that can be tested without Dalamud belongs in `RaidScheduler.Core`. The Dalamud project stays thin.
- Ask before outward or hard-to-reverse actions: pushing, remote D1 migrations, `npm run deploy`, `npm run register`. Check data counts before and after a migration. Push only when asked.
- Never print, log or commit secrets (Discord bot token, public key, OAuth client secret, `.dev.vars` values, session tokens, login codes). The user sets Wrangler secrets themselves; do not take them through chat.
- Keep the user's personal details (name, email) out of commits, code and any external request.
- Commits end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. PR descriptions end with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- Use they/them for anyone whose pronouns are unknown.

## Technical rules that have bitten us
- Never DROP or rebuild the `members` table (cascade wipes availability). Add columns or tables instead.
- All times are UTC-hour slots on the wire; convert to local only for display.
- Config lists in the plugin must start empty (Newtonsoft merges saved items into a pre-filled list).
- ImGui: use `Ui.ColoredText` and `Ui.Tooltip`. Network calls start from a user action via `Pending<T>`, and `Draw` never waits on them.
- Session and code security: store only hashes, compare in constant time, reserve a guess before comparing, keep HTML pages `no-store` with a strict CSP. Do not add an absolute session cap or a way to sign in without the type-back code; both were deliberate decisions.
- Files may have mixed or CRLF line endings. Check before scripted edits; prefer the Edit tool.
- On Windows here, never run `python` (the Store alias hangs). Use node or the dedicated tools.

## Process
- Larger work goes design, then plan (`docs/plans/`), then execution task by task with a ledger, then one fresh whole-branch review and a single fix pass. Record deviations from a plan as rulings and defer minor findings rather than expanding scope.
