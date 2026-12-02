# Local Postgres workspace

This workspace starts with Postgres 17 and two local test writers. Each writer can create stories and chapters, edit them in Lexical, and reopen saved content from another browser. The standard Vite preview continues to serve the existing IndexedDB workspace.

## Start locally

Start Docker Desktop, then run these commands from the repository root. The database binds to `127.0.0.1:55432` using disposable local credentials.

```powershell
npm.cmd ci
docker compose -f compose.postgres.yml up -d --wait postgres
npm.cmd run db:migrate
npm.cmd run dev:postgres
```

Open `http://127.0.0.1:8787` and choose **Writer One** or **Writer Two**. Create a story and a chapter, write a paragraph, and wait for **Saved**. The URL identifies the selected story and chapter. To reopen it in a fresh browser, open that URL and choose the same writer.

`dev:postgres` builds the editor into `dist-postgres/` and serves it with Wrangler. Restart the command after editing the browser code. Wrangler connects straight to Docker Postgres through the local Hyperdrive binding. The test sign-in is enabled by the local command and accepted only on a loopback hostname. Keep this workspace local until Neon Auth and the preview binding are configured.

If the running workspace returns a 404 after `test:postgres` or `test:postgres:llm`, restart `dev:postgres`. Both test lanes rebuild `dist-postgres/`.

## Save behavior

Lexical sends the serialized chapter after a one-second pause. Postgres increments the revision only if the editor saved against the current revision. **Saved** indicates that Postgres confirmed the latest draft. On a failed request, the text stays in the open editor and **Retry save** sends it again. A stale revision leaves the text available to copy and prompts the writer to reload the saved chapter when ready. Unconfirmed drafts live in the open tab.

Use **Edit Story** under the story selector to change story details and the pencil beside a chapter to rename it. Open a chapter's menu to move it up or down or delete it. The trash button beside the story selector deletes the entire story and its chapters. Both deletions require confirmation and are available when the open draft is saved. Deleting a chapter renumbers the ones after it.

Renaming and reordering leave the manuscript and its save revision intact. If another tab changes the chapter list before your move, use **Refresh chapters** and try again. If a chapter is deleted while you have it open elsewhere, you can copy unsaved text before reloading the workspace.

## Write with a SceneBeat

Choose **Insert → Scene Beat** or press **Alt+S** in the editor. The instruction is saved in the Lexical chapter. **Remove SceneBeat** removes the instruction block and leaves any accepted prose in the chapter. Backspace from the empty paragraph immediately after a SceneBeat also removes the block.

For local generation, start LM Studio's server on `127.0.0.1:1234` and load a model. On the loopback Postgres workspace, fill in the instruction, choose a prompt, and select **Generate**. The Worker sends the resolved messages in order to the first loaded local model. **Stop** keeps the prose already received. **Accept response** inserts it as editable prose and saves it with model and prompt attribution. Reload after **Saved** to reopen the response or accepted prose. Your saved SceneBeat response rules apply to completed and stopped responses.

SceneBeat instructions, saved responses, and accepted prose travel with the chapter's serialized state in story JSON. Chapters with unsupported image blocks continue to open as read-only previews.

## Manage prompts

Open **Prompts** in the Postgres workspace sidebar. You can view the built-in text prompts or clone them into your own library. Use **New Prompt** or **Edit Prompt** to set the name, type, ordered messages, temperature, and response token limit. A Universal System prompt contains a single System message and replaces the first System message during generation. The SceneBeat default applies when a block uses **Default**. Choose a different prompt inside a SceneBeat to save an override with that chapter. Brainstorm uses the writer's defaults unless a chat has its own prompt choices.

In the IndexedDB editor, open **Prompts**, choose **Expand Prompts**, and use **Export prompts**. In the Postgres editor, **Import JSON** accepts that file as a batch and skips names already in your library and image prompts. **Export JSON** downloads your custom prompts in the same format. Set your defaults in the workspace after import. Imported model selections and additional sampling settings are preserved for transfer. Local generation uses the loaded LM Studio model, temperature, and token limit.

SceneBeat templates can resolve `{{scenebeat}}`, `{{user_input}}`, `{{story_title}}`, `{{story_language}}`, `{{story_synopsis}}`, `{{chapter_title}}`, `{{chapter_content}}`, `{{pov}}`, `{{scenebeat_context}}`, `{{previous_words}}`, and `{{after_words}}`. The word variables also accept a count, for example `{{previous_words(300)}}`. Variables whose data is still being migrated resolve to empty text. The editor appends the SceneBeat instruction when a prompt has no User message containing the instruction variable.

## Brainstorm, prompt drafts, and response rules

Open **Brainstorm** with a story selected. Create a chat, name it, and choose a Brainstorm prompt and Universal System prompt. The workspace autosaves chat history, prompt choices, and unsent input to Postgres. Wait for **Chat saved** before reloading or exporting. The local model can send responses through the same LM Studio connection as SceneBeat. Brainstorm prompts can use `{{user_input}}`, `{{chat_history}}`, `{{brainstorm_context}}`, `{{story_title}}`, `{{story_language}}`, and `{{story_synopsis}}`. **Retry response** continues from a saved user message after a failure. **Stop** keeps any response text received so far.

In SceneBeat or Brainstorm, open **Prompt drafts** to save the current input as a named draft for the story. Load a draft to replace or append to the current input. The picker also lets you rename or delete a saved draft. Story JSON round-trips text chat history, unsent chat input, and named prompt drafts. Imports remap chapter links and create new records for the receiving writer.

In Brainstorm, open **Manage Templates** to create or edit reusable text snippets, restore the bundled writing templates, or transfer legacy template JSON files. Import skips invalid entries and duplicate names. The template library is private to the signed-in writer and available across their stories. **Insert template** appends the selected text to the current input, where it autosaves with the chat.

Open **Response Rules** to add, reorder, preview, and save your own rules for either surface. The saved rules run in order when a response finishes or is stopped. Save an empty list to keep responses as received. **Import rules** can read the rule list from an IndexedDB Site Backup or a response-rules JSON download. Review the imported list and use **Save rules** to apply it. **Export rules** downloads the saved list.

## Saved prose drafts

After generating a SceneBeat response, choose **Save Prose Draft** and give it a name. Open **Prose Drafts** in the sidebar to read, copy, or delete drafts for the story. Drafts keep the source chapter and available generation details. Deleting a chapter keeps its prose drafts in the story.

Postgres story JSON includes saved prose drafts and remaps their chapter links on import. Previous-app individual story exports omit saved prose drafts. Templates travel through their own JSON export.

## Story context

Open **Story Context** to edit chapter outlines and notes, manage lorebook entries, or record timeline events. Timeline events can link to a chapter, a location, participants, and other lorebook entries. Use **Save Story Context** to apply edits. The chapter editor continues to autosave manuscript changes independently.

SceneBeat and Brainstorm can use `{{chapter_outline}}`, `{{chapter_notes}}`, `{{lorebook Entry Name}}`, `{{character Character Name}}`, `{{all_entries}}`, and category variables such as `{{all_locations}}`. The standard context variables include the chapter outline, notes, matched lorebook entries, and timeline up to the current chapter. `{{timeline_current_chapter}}` limits events to the linked chapter. Disabled entries and events are omitted from generation. Brainstorm uses the chat’s linked chapter when available, or the chapter selected in the workspace.

## Import and export a story

In the IndexedDB workspace, export the story as JSON. In the Postgres workspace, choose **Import Story** and select that file. The import creates a new story for the signed-in writer with fresh record IDs. It keeps story details, chapter titles and order, the serialized Lexical manuscript, chapter outlines and notes, lorebook entries, timeline events, text chats, and prompt drafts. Chapter and lorebook links point to the new records. Imported note formatting stays in the JSON until the writer edits the note in the plain-text editor. If a chapter contains legacy blocks the editor cannot yet open, it shows a read-only text preview and keeps the original JSON. Keep the original backup for linked SceneBeat records and attachments. The import accepts up to 16 MiB of story data and up to 2 million characters of serialized content per chapter.

After the editor shows **Saved**, use **Export JSON** to download the selected story and its chapters in the Story Nexus 1.0 JSON format. This file can be imported again. Postgres exports the current saved chapter order and content, including serialized legacy blocks.

## Test and reset

```powershell
npx.cmd playwright install chromium
npm.cmd run test:unit
npm.cmd run test:postgres
npm.cmd run test:postgres:llm
```

The suite applies the SQL migrations to local Docker Postgres before starting a Worker on port `1436`. It checks API ownership, competing saves and reorders, chapter creation during deletion, and story deletion with cascading chapter removal. The JSON transfer tests exercise old backups, retries, and downloads. The suite adds sample stories to the local database. `npm.cmd run test:unit` runs the Postgres unit suite, including hosted sessions against a simulated Neon Auth endpoint, and shared response processing tests. [Editor testing notes](PLAYWRIGHT_EDITOR_TESTING.md)

The live lane checks LM Studio at `http://localhost:1234/api/v1/models` before starting. It uses the loaded model through the local Worker. SceneBeat verifies that a response streams, can be accepted, and reopens as saved prose after reload. Brainstorm verifies that a template starts a conversation, the follow-up request includes the first exchange, and both replies reopen after reload. Browser requests are limited to the local workspace.

Use `docker compose -f compose.postgres.yml stop` to pause Postgres and keep the data. To reset this disposable workspace and erase all of its stories, run `docker compose -f compose.postgres.yml down --volumes`, then repeat the start and migration commands.

## Set up the private HTTPS preview

Use the `production` branch of the dedicated `story-nexus-preview` project in Singapore. The hosted Worker uses Google sign-in through Neon Auth. The Worker stores the OAuth challenge and the resulting session in secure, HTTP-only cookies on the preview domain. It checks the session with Neon before each workspace request. The verified Neon user ID owns the stories. The editor saves chapters to Postgres. AI provider keys remain on the user's device, and this preview has no AI credential form.

1. Choose a hostname in your Cloudflare zone, such as `preview.example.com`. Create a Cloudflare Access policy for the full hostname that allows only invited testers. Add the exact HTTPS origin under **Auth → Configuration → Trusted Domains** in Neon and enable **Google** under **OAuth providers**. Use Neon's shared Google credentials for private testing. For a public launch, create a Google OAuth Web application client, register `{NEON_AUTH_BASE_URL}/callback/google` as its authorized redirect URI, and enter the client ID and secret in Neon. [Cloudflare Access setup](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) · [Neon Google OAuth setup](https://neon.com/docs/auth/guides/setup-oauth)
2. Set `STORY_NEXUS_DATABASE_URL` privately in your shell to the direct TLS connection string for the preview database migration role and run `npm.cmd run db:migrate`. Clear the variable after the command. Confirm the target database before running the migrations.
3. Create a dedicated database role for Hyperdrive with `USAGE` on `public`, `SELECT`, `INSERT`, and `DELETE` on both workspace tables, `UPDATE (title, author, language, synopsis)` on `public.stories`, and `UPDATE (title, position, content, revision)` on `public.chapters`. In Cloudflare, create a preview Hyperdrive configuration using that role's direct, unpooled Neon connection string. Disable query caching so a reload sees recent saves. Enter the connection string directly in Cloudflare. [Connect Hyperdrive to Neon](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/neon/) · [Manage Hyperdrive query caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/)
4. Copy `wrangler.postgres-preview.example.jsonc` to `wrangler.postgres-preview.local.jsonc`. Set the preview hostname and the Hyperdrive configuration ID. The template already contains the Auth Base URL and disables alternate Worker URLs so the app is reached through the Access-protected hostname.

For an existing preview database provisioned for story creation and chapter autosave, apply the pending migrations using `npm.cmd run db:migrate` before deploying story and chapter management and JSON import. Then run the following SQL as the database owner. Use the role name bound to Hyperdrive if it differs.

```sql
GRANT UPDATE (author, language, synopsis) ON public.stories TO story_nexus_preview_app;
GRANT UPDATE (title, position) ON public.chapters TO story_nexus_preview_app;
GRANT DELETE ON public.stories, public.chapters TO story_nexus_preview_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_prompts, public.workspace_prompt_defaults TO story_nexus_preview_app;
GRANT SELECT, INSERT, UPDATE ON public.workspace_response_rules TO story_nexus_preview_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_brainstorm_chats, public.workspace_prompt_drafts TO story_nexus_preview_app;
GRANT SELECT, INSERT, UPDATE ON public.workspace_story_context TO story_nexus_preview_app;
GRANT SELECT, INSERT, DELETE ON public.workspace_prose_drafts TO story_nexus_preview_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_templates TO story_nexus_preview_app;
```

```powershell
npm.cmd run build:postgres
npx.cmd wrangler deploy --config wrangler.postgres-preview.local.jsonc
```

Open the preview in two clean browser profiles. Verify Access denies an uninvited browser. Pass the Access prompt in each browser and select **Continue with Google** using two different Google accounts. With the first account, create a disposable story and two chapters. Edit the story details, rename and move a chapter while writing, wait for **Saved**, and refresh the direct chapter URL to check the title, order, and text. In the second profile, verify the other account cannot open that URL or load, rename, reorder, or delete the first writer's records through the API. With the first account, delete one chapter and check the surviving chapter's position. Delete the story and check that its remaining chapter URL no longer opens it. Sign out and reload to check that the editor requires a session again.
