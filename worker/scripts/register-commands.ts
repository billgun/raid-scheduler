// Registers the slash commands with Discord (global commands; they can take a minute to appear).
// Usage: npm run register            (reads DISCORD_TOKEN and DISCORD_APP_ID from .dev.vars)
//        npm run register -- --dry   (prints the JSON, sends nothing)
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { COMMANDS } from "../src/discord/commands";

function readDevVars(path: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    if (line.trimStart().startsWith("#")) continue;
    const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) vars[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return vars;
}

if (process.argv.includes("--dry")) {
  console.log(JSON.stringify(COMMANDS, null, 2));
  process.exit(0);
}

let vars: Record<string, string>;
try {
  vars = readDevVars(resolve(process.cwd(), ".dev.vars"));
} catch {
  console.error("Could not read worker/.dev.vars. Copy .dev.vars.example to .dev.vars and fill it in.");
  process.exit(1);
}
const { DISCORD_TOKEN, DISCORD_APP_ID } = vars;
if (!DISCORD_TOKEN || !DISCORD_APP_ID) {
  console.error("DISCORD_TOKEN and DISCORD_APP_ID must both be set in .dev.vars.");
  process.exit(1);
}

const res = await fetch(`https://discord.com/api/v10/applications/${DISCORD_APP_ID}/commands`, {
  method: "PUT",
  headers: { Authorization: `Bot ${DISCORD_TOKEN}`, "Content-Type": "application/json" },
  body: JSON.stringify(COMMANDS),
});
if (!res.ok) {
  console.error(`Discord returned ${res.status}: ${await res.text()}`);
  process.exit(1);
}
const registered = (await res.json()) as { name: string }[];
console.log(`Registered ${registered.length} commands: ${registered.map((c) => "/" + c.name).join(", ")}`);


