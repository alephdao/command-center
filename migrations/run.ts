import "dotenv/config";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { config } from "../server/config";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const run = async (): Promise<void> => {
  const migrationFiles = readdirSync(__dirname)
    .filter((file) => /^\d+_.*\.sql$/.test(file))
    .sort((a, b) => a.localeCompare(b));

  const client = new Client({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    database: config.db.database,
    password: config.db.password,
    ssl: config.db.ssl ? { rejectUnauthorized: false } : undefined,
  });

  await client.connect();
  try {
    await client.query("begin");
    for (const file of migrationFiles) {
      const sql = readFileSync(path.join(__dirname, file), "utf8");
      await client.query(sql);
      console.log(`Applied ${file}`);
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    await client.end();
  }
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
