# Repository Working Rules

These rules apply to all coding work in this repository.

## Default Workflow

1. Read the relevant code before changing it.
2. Keep changes scoped to the user request.
3. Prefer existing patterns, stores, components, and helper APIs.
4. Do not revert unrelated user changes.
5. Document important behavior, setup, or testing changes as part of the same task.
6. Finish with verification: run the smallest useful test set, plus broader tests when the change has wider risk.

## Sandbox Approval Preferences

The user is comfortable with Codex running non-destructive local git inspection commands, including:

- `git status`
- `git diff`
- `git log`
- `git branch`
- `git rev-parse`
- `git show`

The user is also comfortable with Codex running routine npm project commands, including:

- `npm.cmd ci`
- `npm.cmd install`
- `npm.cmd run build:postgres`
- `npm.cmd run test:unit`
- `npm.cmd run test:postgres`
- `npm.cmd run test:postgres:llm`
- `npm.cmd run dev:postgres`

If one of these commands fails because of sandbox restrictions, rerun it with escalation and request an appropriate persistent prefix rule when useful.

Do not escalate destructive git commands such as `git reset`, `git checkout`, `git clean`, branch deletion, or file removal unless the user explicitly requests them. Remote/network commands such as `git fetch`, `git pull`, `git push`, package downloads, or dependency installs may still require approval because they contact external services.

## Testing Expectations

Run enough tests for the risk of the change. Do not leave testing as an afterthought.

Use Postgres for routine verification. Run the archived IndexedDB suites only when the user explicitly requests them.

### Always Consider

- `npm.cmd run build:postgres`
  - Run after TypeScript, Vite, dependency, routing, AI service, database, or shared component changes.
- `npm.cmd run test:unit`
  - Run after changes to the Postgres Worker, parsers, or shared logic such as response rules and stream filtering.
- `npm.cmd run test:postgres`
  - Run after editor, database, Lexical, chapter content, SceneBeat insertion/removal, autosave, backup, or editor layout changes.
- `npm.cmd run test:postgres:llm`
  - Run after local AI generation, prompt selection/defaults, SceneBeat generation, summary generation, streaming parsing, or model/provider routing changes.

### Local LLM Tests

The local LLM lane must never spend paid API credits.

- The test health check uses LM Studio at `http://localhost:1234/api/v1/models`.
- The app generation API base defaults to `http://localhost:1234/v1`.
- Tests must abort if LM Studio is unreachable or has no loaded model.
- Tests must block paid-provider hosts, including OpenAI, OpenRouter, NanoGPT, and Google AI endpoints.
- If local LLM tests cannot run because LM Studio is not available, say that explicitly in the final result.

### What To Report

In the final response, include:

- what changed
- which tests were run
- whether any tests could not be run and why
- important warnings that remain, such as existing bundle-size or Browserslist warnings
- Do not report the known `npm.cmd run build` warnings for Lexical Rollup pure-comment annotations or the existing large chunk size unless they change or become relevant to the task.

## Editor And Lexical Rules

- Prefer testing serialized Lexical state over brittle caret DOM assumptions.
- Use the Playwright E2E bridge only behind `VITE_E2E=true`.
- Preserve autosave behavior and save-status UX.
- When changing SceneBeat behavior, cover insertion, generation, acceptance, deletion/backspace behavior, and persisted chapter content when relevant.
- Do not introduce test-only runtime behavior into production mode.

## AI And Provider Safety

- In the local LLM test lane, generation should use the configured local model.
- Do not silently fall back from local tests to paid providers.
- Do not add API keys, secrets, or real user data to the repo.
- Keep prompt/model defaults explicit when tests depend on them.
- Use OpenAI-compatible local routes for test generation and the LM Studio native route for health checks.

## Documentation Rules

Update docs when adding or changing:

- commands
- setup steps
- test strategy
- local LLM behavior
- editor architecture
- non-obvious debugging or recovery workflows

Use `docs/PLAYWRIGHT_EDITOR_TESTING.md` for Playwright/editor/LLM test notes.

## Web Preview

- Build static files with `npm.cmd run build` and serve `dist/` over HTTPS using the route fallback in `README.md`. Keep shared previews behind hosting-level access controls.
- Keep the IndexedDB schema, serialized Lexical chapter content, and JSON import/export compatible with desktop backups. Tell users their drafts are saved in the current browser.
- Keep generation, provider setup, and automatic provider discovery disabled in the web app. Enable the browser regression controls only in Vite development with `VITE_E2E=true`. The Chromium lane uses deterministic fixtures.

## UI Rules

- Keep the app editor-first.
- Avoid landing-page or marketing-style layouts inside the app.
- Use existing UI primitives and Lucide icons.
- Add stable `data-testid` attributes only where role/name selectors are not stable enough for important E2E coverage.
- Do not add visible explanatory text just for tests.

## Code Hygiene

- Keep comments sparse and useful.
- Avoid broad refactors during bug fixes.
- Prefer structured parsing and typed data over ad hoc string manipulation.
- Keep generated artifacts, reports, and caches out of git.
- If a test exposes a real app bug, fix the app instead of weakening the test.

## Current Useful Commands

```powershell
npm.cmd ci
npm.cmd run build:postgres
npm.cmd run test:unit
npx.cmd playwright install chromium
docker compose -f compose.postgres.yml up -d --wait postgres
npm.cmd run test:postgres
npm.cmd run test:postgres:llm
```
