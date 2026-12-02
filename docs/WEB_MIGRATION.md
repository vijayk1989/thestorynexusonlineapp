# Story Nexus web migration

This file tracks the migration from the desktop app to the hosted, editor-first workspace. Read it first when resuming the work in a new chat. The starting desktop version is `1.2.13` at `dcc3ada`.

## Decisions

- The web app uses React, Lexical, and Vite. Keep the existing editor experience and serialized chapter format.
- Start with a fresh Postgres workspace. Writers can bring over individual stories through JSON export and import. Bulk transfer of existing saved data and full account backup and restore are deferred.
- Develop against Docker Postgres and a local Worker. The private preview at [preview.thestorynexusapp.com](https://preview.thestorynexusapp.com) uses Cloudflare Access, a Worker with Hyperdrive, and Neon Postgres in Singapore. Neon Auth uses Google sign-in and the verified Neon user ID for story ownership.
- Use the private preview for the first release. When moving to `thestorynexusapp.com`, verify that writers retain access to stories, drafts, and writer settings through their Neon user IDs.
- Personal AI provider credentials stay in the browser profile. Keep them out of Postgres, Worker requests, logs, and backups. Hosted generation stays disabled while the provider flow is being designed.
- Prompts are the first feature priority for the Postgres editor. Image generation and image storage buckets are deferred.
- Postgres is the default verification target for unit, Chromium, and live-model tests.

## Progress

- [x] Remove Tauri, desktop packaging, and the desktop updater. Build and test the standalone browser workspace.
- [x] Build the local Postgres writing slice with two test writers, story and chapter creation, and version-checked chapter autosave.
- [x] Deploy the private hosted slice. A manual smoke test confirmed Cloudflare Access, Google sign-in, chapter persistence after refresh, and isolation between two Google accounts.
- [ ] Complete story and chapter management.
  - [x] Implement and verify editing story title, author, language, and synopsis and renaming chapters on local Postgres.
  - [x] Implement and verify chapter reordering and confirmed story and chapter deletion on local Postgres. Cover concurrent saves and ordering changes.
  - [x] Apply Neon migrations through 007 and verify the preview Worker role's grants.
  - [x] Deploy the updated preview Worker at `preview.thestorynexusapp.com`.
  - [ ] Repeat the hosted two-account smoke test against the updated release.
- [x] Bring story JSON import and export to the local Postgres workspace for stories, chapters, and serialized Lexical content. Expand coverage when each related feature moves.
- [x] Save manual SceneBeats and accepted prose in Postgres chapters. Verify editor nodes across reload and export.
- [x] Move the text prompt library, prompt JSON transfer, writer defaults, and per-SceneBeat prompt selection to local Postgres. Keep built-in prompts versioned in the app.
- [x] Move editable response rules and prompt drafts. Connect Brainstorm to the Postgres prompt library and preserve text chat history, unsent input, and named drafts in story JSON.
- [x] Verify the local SceneBeat-to-response workflow against a loaded LM Studio model. A live response streamed, was accepted, and reopened as saved chapter prose.
- [x] Move chapter outlines, notes, lorebook, and timeline to local Postgres. Resolve their prompt variables in SceneBeat and Brainstorm, and preserve linked records across reload and story JSON transfer.
- [x] Move Brainstorm templates and saved prose drafts to local Postgres. Verify template transfer, autosaved insertion, and prose draft links in story JSON.
- [ ] Migrate agents and pipelines (deferred).
- [ ] Re-enable text generation provider by provider with browser-local keys. Verify streaming, cancel and retry behavior, and browser compatibility for remote providers and local model tools.
- [ ] Finish account content deletion and verify account isolation.
- [ ] Before cutover, import a representative story JSON export from the previous app into a fresh Postgres workspace. Verify chapter order, editable manuscript content, and linked records for features that have moved.
- [ ] Make the Postgres workspace the default and retire the Dexie writing path. Prepare a separate production database, a branded Google OAuth client, monitoring, and a rehearsed deployment rollback.

## Verification

Use the commands in [Postgres workspace setup](POSTGRES_WORKSPACE.md) to run the local Worker and Playwright tests. For each slice, exercise the new behavior against Docker Postgres and test at least one attempted cross-account operation. Keep verification local until the complete SceneBeat-to-response workflow works locally. After that, apply the pending Neon changes, deploy the preview, and run the two-account hosted smoke test. Record which checks ran and which are pending in this tracker.

## Latest local verification

On 2026-12-02, the local build, 190 unit tests, 16 Postgres tests, and 23 Chromium editor tests passed. `npm.cmd run test:postgres:llm` verified live SceneBeat generation and acceptance with LM Studio. A separate live Brainstorm check streamed a reply and reopened it after reload. The deterministic Postgres lane verifies chat retries, custom response rules, draft and history persistence, transfer, and owner isolation.

After switching the test defaults to Postgres, 30 unit tests, 16 Chromium Postgres tests, and the live LM Studio SceneBeat test passed through the default commands. IndexedDB test coverage is archived under the explicit legacy commands.

After migrating story context, the Postgres build, 31 unit tests, and 16 Chromium Postgres tests passed. The browser suite verified context in SceneBeat and Brainstorm requests, linked record import and export, owner isolation, stale edit rejection, and chapter reorder and deletion. The live LM Studio SceneBeat test also passed after the migration.

After migrating templates and prose drafts, the Postgres build, 31 unit tests, 18 Chromium Postgres tests, and the live LM Studio SceneBeat regression passed. The browser suite verified template import and export, writer isolation, inserting templates into autosaved chat input, and saving and reopening formatted prose drafts.

The live LM Studio suite now covers SceneBeat and Brainstorm. Both tests passed. Brainstorm generated two replies from a template and a follow-up, sent the first exchange as context, and restored both replies from Postgres after reload.

On 2026-12-02, preview database migrations 002 through 007 and the Worker grants were applied. The Postgres build, 31 unit tests, and 18 Chromium tests passed before the updated Worker was deployed. The signed-in two-account check against that release remains pending.
