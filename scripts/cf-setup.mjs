// Used by .github/workflows/office.yml: makes sure the "flowerman" D1 database exists
// and writes its id into wrangler.jsonc for this deploy.
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const sh = (c) => execSync(c, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
let dbs = JSON.parse(sh("npx wrangler d1 list --json"));
let db = dbs.find((d) => d.name === "flowerman");
if (!db) {
  console.log("Creating the flowerman database…");
  sh("npx wrangler d1 create flowerman");
  dbs = JSON.parse(sh("npx wrangler d1 list --json"));
  db = dbs.find((d) => d.name === "flowerman");
}
if (!db) throw new Error("Could not create the flowerman database");
const f = "wrangler.jsonc";
writeFileSync(f, readFileSync(f, "utf8").replace(/"database_id": "[^"]*"/, `"database_id": "${db.uuid}"`));
console.log("Database id", db.uuid);
