import { lstat, open, readFile, rename, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { parseEnv } from "node:util";
import { findUnsafePublicSettings, PROJECT_ROOT, validateSupabaseSettings } from "./doctor.mjs";

export function buildSupabaseEnv(existing, urlValue, keyValue) {
  const { url } = validateSupabaseSettings(urlValue, keyValue);
  const values = { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: keyValue.trim() };
  const newline = existing.includes("\r\n") ? "\r\n" : "\n";
  const seen = new Set();
  const lines = existing.split(/\r?\n/).flatMap((line) => {
    const match = line.match(/^\s*(?:export\s+)?(NEXT_PUBLIC_SUPABASE_URL|NEXT_PUBLIC_SUPABASE_ANON_KEY)\s*=(.*)$/);
    if (!match) return [line];
    const raw = match[2].trim();
    if ((raw.startsWith('"') && !/^"(?:[^"\\]|\\.)*"\s*(?:#.*)?$/.test(raw)) || (raw.startsWith("'") && !/^'[^']*'\s*(?:#.*)?$/.test(raw))) throw new Error("An existing public setting spans multiple lines. Edit that setting manually before running setup again.");
    if (seen.has(match[1])) return [];
    seen.add(match[1]);
    return [`${match[1]}=${values[match[1]]}`];
  });
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  if (!existing.trim()) lines.push("# Browser-safe Supabase settings. Never place a secret or service-role key here.");
  for (const [name, value] of Object.entries(values)) if (!seen.has(name)) lines.push(`${name}=${value}`);
  const content = lines.join(newline) + newline;
  if (findUnsafePublicSettings(parseEnv(content)).length) throw new Error("The environment file contains another privileged NEXT_PUBLIC_ setting. Remove it before saving configuration.");
  return content;
}

/** Existing content is a compare-and-swap guard, not an implicit overwrite flag. */
export async function writeSupabaseEnv(content, { root = PROJECT_ROOT, expectedContents = null } = {}) {
  const target = join(root, ".env.local");
  let existing = null;
  try {
    const info = await lstat(target);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error("The environment target is not a regular file.");
    existing = await readFile(target, "utf8");
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (existing !== expectedContents) throw new Error("The environment file changed during setup. Run the setup command again; no file was overwritten.");
  if (expectedContents === null) {
    const handle = await open(target, "wx", 0o600);
    try { await handle.writeFile(content, "utf8"); await handle.sync(); } finally { await handle.close(); }
    return;
  }
  const temporary = join(root, `.env.local.setup-${process.pid}-${crypto.randomUUID()}`);
  try {
    const handle = await open(temporary, "wx", 0o600);
    try { await handle.writeFile(content, "utf8"); await handle.sync(); } finally { await handle.close(); }
    if (await readFile(target, "utf8") !== expectedContents) throw new Error("The environment file changed during setup. Run setup again.");
    await rename(temporary, target);
  } finally { await unlink(temporary).catch((error) => { if (error.code !== "ENOENT") throw error; }); }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) { console.log("Usage: node scripts/configure-supabase.mjs\nInteractive only. Prompts for a real Project URL and publishable/legacy anon key. Existing .env.local requires typing REPLACE; unrelated values are preserved. No credentials are invented and no remote resources are created."); return; }
  if (args.length) throw new Error("Use --help for usage. URL/key command-line flags are intentionally not supported.");
  if (!stdin.isTTY || !stdout.isTTY) throw new Error("Run setup from an interactive terminal. Nothing was written.");
  let existing = null;
  try { existing = await readFile(join(PROJECT_ROOT, ".env.local"), "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    console.log("Create a Supabase project first, then copy its Project URL and publishable key. Do not paste a secret/service-role key. This command saves local settings only.");
    const url = await rl.question("Project URL: ");
    const key = await rl.question("Publishable key (or legacy anon key): ");
    const content = buildSupabaseEnv(existing || "", url, key);
    if (existing !== null) {
      const confirm = await rl.question(".env.local already exists. Type REPLACE to update only its two public Supabase settings: ");
      if (confirm !== "REPLACE") { console.log("Cancelled. Existing configuration was preserved."); return; }
    }
    await writeSupabaseEnv(content, { expectedContents: existing });
    console.log("Saved .env.local. Restart the development server; for production, configure matching public build values and rebuild. Apply both migrations, configure auth redirects/SMTP, then run npm run doctor.");
  } finally { rl.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) void main().catch((error) => { console.error(error.code ? "Configuration was not saved. Check file permissions and try again." : error.message); process.exitCode = 1; });
