import { readdir, readFile } from "node:fs/promises";
import { Client } from "pg";

const migrations = new URL("../migrations/", import.meta.url);
const localConnectionString = "postgresql://story_nexus:local-dev-only@127.0.0.1:55432/story_nexus";
const client = new Client({
    connectionString: process.argv.includes("--local") ? localConnectionString :
        (process.env.STORY_NEXUS_DATABASE_URL ?? localConnectionString),
});

try {
    await client.connect();
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(1764820101)");
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (filename text PRIMARY KEY)");

    const filenames = (await readdir(migrations)).filter((name) => /^\d+_.+\.sql$/.test(name)).sort();
    for (const filename of filenames) {
        const applied = await client.query("SELECT 1 FROM schema_migrations WHERE filename = $1", [filename]);
        if (applied.rowCount) continue;
        await client.query(await readFile(new URL(filename, migrations), "utf8"));
        await client.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [filename]);
        console.log(`Applied ${filename}`);
    }
    await client.query("COMMIT");
} catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
} finally {
    await client.end();
}
