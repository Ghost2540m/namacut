import { access, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

export const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const INITIAL_MIGRATION = "20261129000000_initial.sql";
const CLOUD_MIGRATION = "20261129010000_cloud_projects.sql";
const PUBLIC_URL = "NEXT_PUBLIC_SUPABASE_URL";
const PUBLIC_KEY = "NEXT_PUBLIC_SUPABASE_ANON_KEY";

function jwtPayload(value) {
  if (typeof value !== "string" || value.length > 4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const [header, payload] = value.split(".").slice(0, 2).map((part) => JSON.parse(Buffer.from(part, "base64url").toString("utf8")));
    if (!header || !payload || typeof header !== "object" || typeof payload !== "object" || typeof header.alg !== "string" || header.alg === "none") return null;
    return payload;
  } catch { return null; }
}

/** Never returns or includes the input key in an error message. */
export function validateSupabaseSettings(urlValue, keyValue, now = Date.now()) {
  if (typeof urlValue !== "string" || !urlValue.trim() || typeof keyValue !== "string" || !keyValue.trim()) throw new Error("Both public Supabase settings are required. Run npm run setup:supabase after creating a project.");
  const rawUrl = urlValue.trim();
  const key = keyValue.trim();
  let url;
  try { url = new URL(rawUrl); } catch { throw new Error("Supabase URL is invalid. Copy the Project URL, not a dashboard or database connection URL."); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!(["http:", "https:"].includes(url.protocol)) || (url.protocol !== "https:" && !loopback) || url.username || url.password || (url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) throw new Error("Use an HTTPS Supabase origin, or an HTTP loopback origin for the local stack. Do not include a path, password, query or fragment.");
  if (["example.com", "example.org", "example.net"].includes(url.hostname) || /(?:\.example|\.invalid)$/.test(url.hostname) || /^(?:your-project|project-ref|replace-me)\./.test(url.hostname)) throw new Error("Replace the placeholder URL with the Project URL from your own Supabase project.");
  if (key.length > 4096 || /\s/.test(key) || /sb_secret_/i.test(key)) throw new Error("Use only a publishable key or legacy anon key. Secret/service-role keys must never be placed in NEXT_PUBLIC_ settings.");
  if (/^sb_publishable_[A-Za-z0-9_-]{16,}$/.test(key)) return { url: url.origin, keyType: "publishable" };
  const payload = jwtPayload(key);
  if (payload?.role === "service_role") throw new Error("A service-role key bypasses row-level security. Remove it from public settings and rotate it if it was exposed.");
  if (payload?.role !== "anon") throw new Error("The public key format is not recognized. Copy a publishable key or the legacy anon key; never copy a secret key or user token.");
  if (payload.exp !== undefined && (!Number.isFinite(payload.exp) || payload.exp * 1000 <= now)) throw new Error("The legacy anon key has expired or has an invalid expiry. Replace it with the project's current publishable key.");
  return { url: url.origin, keyType: "anon" };
}

export function findUnsafePublicSettings(env) {
  return Object.entries(env).filter(([name, value]) => {
    if (!name.startsWith("NEXT_PUBLIC_") || typeof value !== "string" || !value.trim()) return false;
    if (/(?:SECRET|SERVICE_?ROLE|PRIVATE_?KEY|PASSWORD|ACCESS_?TOKEN)/i.test(name) || /sb_secret_/i.test(value)) return true;
    return value.split(/\s+/).some((token) => jwtPayload(token)?.role === "service_role");
  }).map(([name]) => name);
}

export function expandPublicReferences(env) {
  const result = { ...env };
  function expand(name, trail = new Set()) {
    if (trail.has(name)) throw new Error("An environment variable contains a circular reference. Use literal public project settings.");
    const next = new Set(trail); next.add(name);
    return String(env[name] ?? "").replace(/(\\)?\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g, (match, escaped, braced, plain) => escaped ? match.slice(1) : expand(braced || plain, next));
  }
  for (const name of Object.keys(result)) if (name.startsWith("NEXT_PUBLIC_")) result[name] = expand(name);
  return result;
}

/** Next-style precedence, without logging contents or importing application code. */
export async function readEnvironment(root = PROJECT_ROOT, mode = "development", inherited = process.env) {
  const order = [".env", `.env.${mode}`, ...(mode === "test" ? [] : [".env.local"]), `.env.${mode}.local`];
  let env = {};
  const files = [];
  const unsafe = new Set();
  for (const filename of order) {
    try {
      const parsed = parseEnv(await readFile(join(root, filename), "utf8"));
      files.push(filename);
      findUnsafePublicSettings(parsed).forEach((name) => unsafe.add(name));
      env = { ...env, ...parsed };
    } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  findUnsafePublicSettings(inherited).forEach((name) => unsafe.add(name));
  env = expandPublicReferences({ ...env, ...inherited });
  findUnsafePublicSettings(env).forEach((name) => unsafe.add(name));
  return { env, files, unsafePublicNames: [...unsafe] };
}

export function evaluateEnvironment(env, { allowUnconfigured = false, unsafePublicNames = [] } = {}) {
  const checks = [];
  const unsafe = new Set([...unsafePublicNames, ...findUnsafePublicSettings(env)]);
  for (const name of unsafe) checks.push({ level: "error", code: "unsafe-public-setting", message: `${name} may expose a privileged credential. Remove it; rotate any exposed secret.` });
  if (!env[PUBLIC_URL]?.trim() && !env[PUBLIC_KEY]?.trim() && allowUnconfigured) checks.push({ level: "warning", code: "backend-not-configured", message: "Supabase is not configured. Local editing works; accounts, journal writes and cloud backups stay disabled." });
  else {
    try {
      const settings = validateSupabaseSettings(env[PUBLIC_URL], env[PUBLIC_KEY]);
      checks.push({ level: "pass", code: "backend-settings", message: `Public Supabase settings have valid syntax (${settings.keyType} key). This does not authenticate the key.` });
    } catch (error) { checks.push({ level: "error", code: "backend-settings", message: error.message }); }
  }
  return checks;
}

/** Only health and zero-row schema requests; no account, row or object is created. */
export async function probeSupabase(url, key, { timeoutMs = 8000, fetchImpl = fetch } = {}) {
  const checks = [];
  const request = async (path) => {
    try {
      const response = await fetchImpl(new URL(path, url), { headers: { apikey: key, Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
      let code = null;
      if (!response.ok) { try { code = (await response.json())?.code || null; } catch { /* Error bodies are never printed. */ } }
      return { ok: response.ok, status: response.status, code };
    } catch { return { ok: false, status: 0, code: "network" }; }
  };
  const health = await request("/auth/v1/health");
  if (!health.ok) return [{ level: "error", code: "auth-health", message: health.status ? `Supabase Auth health failed (HTTP ${health.status}). Check the project URL/key and whether the project is paused.` : "Supabase Auth could not be reached before the timeout. Check connectivity and the configured origin." }];
  checks.push({ level: "pass", code: "auth-health", message: "Supabase Auth is reachable with the configured public API key." });
  for (const table of ["public_profiles", "community_posts"]) {
    const result = await request(`/rest/v1/${table}?select=id&limit=0`);
    checks.push({ level: result.ok ? "pass" : "error", code: `schema-${table}`, message: result.ok ? `Initial schema endpoint ${table} is available.` : `Initial schema endpoint ${table} is unavailable. Apply ${INITIAL_MIGRATION} and wait for the API schema cache to refresh.` });
  }
  const cloud = await request("/rest/v1/editor_projects?select=id,owner_id,local_id,revision,chunk_count,archive_bytes,name,clip_count,duration&limit=0");
  const privateTableDetected = [401, 403].includes(cloud.status) && cloud.code === "42501";
  checks.push({ level: privateTableDetected ? "pass" : "error", code: "schema-cloud", message: privateTableDetected ? "Cloud metadata schema was detected; anonymous reads are denied as intended." : cloud.ok ? "Cloud metadata unexpectedly allows anonymous SELECT. Review grants and RLS before enabling cloud backups." : `Cloud schema was not verified. Apply ${CLOUD_MIGRATION} after the initial migration, then retry.` });
  checks.push({ level: "warning", code: "signed-in-tests", message: "Public-key checks cannot verify email delivery, private storage uploads or cross-user RLS. Complete the signed-in tests in docs/DEPLOYMENT.md." });
  return checks;
}

export function nodeVersionSupported(version) {
  const [major, minor] = version.split(".").map(Number);
  return Number.isInteger(major) && (major > 22 || (major === 22 && minor >= 18));
}

export async function runDoctor({ root = PROJECT_ROOT, mode = "development", offline = false, allowUnconfigured = false, timeoutMs = 8000, inherited = process.env } = {}) {
  const checks = [{ level: nodeVersionSupported(process.versions.node) ? "pass" : "error", code: "node", message: nodeVersionSupported(process.versions.node) ? `Node.js ${process.versions.node} meets the project requirement.` : "Install Node.js 22.18 or newer; Node.js 24 is the recommended project runtime." }];
  try {
    const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
    const names = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
    const missing = [];
    for (const name of names) {
      try {
        const dependency = JSON.parse(await readFile(join(root, "node_modules", name, "package.json"), "utf8"));
        if (typeof dependency.version !== "string" || !/^\d+\.\d+\.\d+/.test(dependency.version)) missing.push(name);
      } catch { missing.push(name); }
    }
    checks.push({ level: missing.length ? "error" : "pass", code: "dependencies", message: missing.length ? `Missing or incomplete dependencies: ${missing.join(", ")}. Run npm ci.` : `All ${names.length} declared dependency manifests are installed. Run build/lint/tests to verify their runtime files.` });
  } catch { checks.push({ level: "error", code: "dependencies", message: "Could not validate package.json and installed dependencies. Restore the manifest and run npm ci." }); }
  for (const [code, filename, hint] of [
    ["dependency-lock", "package-lock.json", "The dependency lockfile is missing. Restore it before installing or building."],
    ["initial-migration", `supabase/migrations/${INITIAL_MIGRATION}`, "The initial database migration file is missing."],
    ["cloud-migration", `supabase/migrations/${CLOUD_MIGRATION}`, "The cloud backup migration file is missing."],
  ]) {
    try { await access(join(root, filename)); checks.push({ level: "pass", code, message: `${filename} is present.` }); }
    catch { checks.push({ level: "error", code, message: hint }); }
  }
  let config;
  try {
    config = await readEnvironment(root, mode, inherited);
    checks.push(...evaluateEnvironment(config.env, { allowUnconfigured, unsafePublicNames: config.unsafePublicNames }));
  } catch { checks.push({ level: "error", code: "env-files", message: "Could not read or resolve environment files. Check file access, dotenv syntax and circular references." }); }
  const ready = config && checks.some((check) => check.code === "backend-settings" && check.level === "pass") && !checks.some((check) => check.code === "unsafe-public-setting");
  if (ready && !offline) {
    const settings = validateSupabaseSettings(config.env[PUBLIC_URL], config.env[PUBLIC_KEY]);
    checks.push(...await probeSupabase(settings.url, config.env[PUBLIC_KEY].trim(), { timeoutMs }));
  } else checks.push({ level: "warning", code: "network-skipped", message: offline ? "Network checks skipped (--offline). Database migration application and live email delivery are not verified." : "Network checks skipped until valid public settings are available." });
  return { ok: !checks.some((check) => check.level === "error"), mode, offline, envFiles: config?.files || [], checks };
}

export function parseDoctorArguments(args) {
  const options = { offline: false, json: false, allowUnconfigured: false, mode: "development", timeoutMs: 8000, help: false };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--offline") options.offline = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--allow-unconfigured") options.allowUnconfigured = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--mode" && ["development", "production", "test"].includes(args[index + 1])) options.mode = args[++index];
    else if (arg === "--timeout-ms" && /^\d+$/.test(args[index + 1] || "") && Number(args[index + 1]) >= 1000 && Number(args[index + 1]) <= 30000) options.timeoutMs = Number(args[++index]);
    else throw new Error("Unknown or invalid option. Run node scripts/doctor.mjs --help.");
  }
  return options;
}

async function main() {
  const options = parseDoctorArguments(process.argv.slice(2));
  if (options.help) { console.log("Usage: node scripts/doctor.mjs [--offline] [--json] [--allow-unconfigured] [--mode development|production|test] [--timeout-ms 1000..30000]\nDefault: missing backend settings fail. --allow-unconfigured accepts explicit local-only mode. No key values are printed. No database data is written."); return; }
  const result = await runDoctor(options);
  if (options.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log("NamaCut setup checks (credential values are hidden)\n");
    for (const check of result.checks) console.log(`[${check.level === "pass" ? "OK" : check.level === "warning" ? "WARN" : "FAIL"}] ${check.message}`);
    console.log(result.ok ? "\nReadiness checks passed. Complete the signed-in checks before accepting users." : "\nSetup needs attention. Local editing can still work without Supabase.");
  }
  process.exitCode = result.ok ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) void main().catch(() => { console.error("Setup check failed. Use --help and check environment file access; credential values were not printed."); process.exitCode = 1; });
