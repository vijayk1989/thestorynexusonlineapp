# The Story Nexus Web

The Story Nexus is a browser-based writing workspace built with React, Lexical, and Vite. Phase 1 starts from desktop tag `1.2.13` (`dcc3ada`). The workspace opens directly to an editable example story in a fresh browser. Use **Story actions** beside the story selector to create a story, import an existing JSON export, or export the selected story.

Stories, chapters, and drafts autosave to IndexedDB in the current browser profile and site origin. Clearing site data removes those drafts. Use **Backup & Delete → Create Site Backup** to keep a separate copy or move your workspace to another browser. Importing a Site Backup creates new records alongside your current data. Desktop story JSON and Site Backup formats remain supported. Use Site Backup to transfer saved Brainstorm image attachments. Story-only exports carry image metadata, and other gallery images can be downloaded from the **Images** panel.

The preview supports manual writing, SceneBeat planning, and browsing saved AI material. AI generation and provider setup are disabled, including LM Studio and ComfyUI. Hosting, app login, cloud persistence, sync, and hosted AI are decisions for the next milestone.

## Develop and verify

Use a supported Node.js release, such as Node.js 24, with npm. In Windows PowerShell, use `npm.cmd` and `npx.cmd` if script execution is restricted.

```sh
npm ci
npm run dev
```

Run the Postgres verification from a clean checkout.

```sh
npm ci
npm run build:postgres
npm run test:unit
npx playwright install chromium
docker compose -f compose.postgres.yml up -d --wait postgres
npm run test:postgres
```

Playwright starts a local Worker with Docker Postgres. The Chromium suite uses deterministic AI fixtures. The live lane, `npm run test:postgres:llm`, requires a loaded LM Studio model. [Playwright editor testing](docs/PLAYWRIGHT_EDITOR_TESTING.md)

## Local Postgres workspace

The Postgres workspace runs on Docker and a local Cloudflare Worker for development. See [Postgres setup and tests](docs/POSTGRES_WORKSPACE.md) and the [web migration tracker](docs/WEB_MIGRATION.md) for hosted preview progress and remaining work.

## Serve the HTTPS preview

Build with `npm ci` and `npm run build`, then publish the contents of `dist/` at the root of a stable HTTPS origin. Configure the host in this order.

1. Require hosting-level sign-in or an access gateway for a shared preview. Apply it to documents, direct routes, and static assets.
2. Serve files that exist in `dist/` normally. Preserve their content types and return HTTP 404 for missing assets, including missing files under `/assets/`.
3. For browser document requests to app paths such as `/stories`, internally serve `dist/index.html` with HTTP 200. The browser router sends legacy paths to `/`, where the last edited chapter reopens. Keep `index.html` revalidated on deployment and cache fingerprinted assets under `/assets/` as immutable.

`npm run preview` serves the bundle locally for a quick check. To verify a shared preview, use a fresh browser profile on the HTTPS origin. Open the workspace, create or import a story, edit a chapter, and wait for **Saved**. Reload, open an app path directly, and export the story again. Confirm that the chapter edit appears in the exported JSON and that missing assets return 404. A different scheme, hostname, or port starts a separate workspace.

## Contributor references

- [Repository working rules](AGENTS.md)
- [Playwright editor testing](docs/PLAYWRIGHT_EDITOR_TESTING.md)
- [Agent and pipeline reference](docs/AGENTS.md)
