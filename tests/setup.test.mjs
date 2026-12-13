import test from "node:test";
import assert from "node:assert/strict";
import { buildSupabaseEnv } from "../scripts/configure-supabase.mjs";
import { evaluateEnvironment, expandPublicReferences, findUnsafePublicSettings, nodeVersionSupported, parseDoctorArguments, probeSupabase, validateSupabaseSettings } from "../scripts/doctor.mjs";

const localUrl = "http://127.0.0.1:54321";
const publicKey = "sb_publishable_0123456789abcdefghijklmnop";
const jwt = (role, extra = {}) => [
  Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url"),
  Buffer.from(JSON.stringify({ role, exp: 4102444800, ...extra })).toString("base64url"),
  "test_signature_not_a_real_credential",
].join(".");

test("setup accepts only public formats and normalizes an origin", () => {
  assert.deepEqual(validateSupabaseSettings(`${localUrl}/`, publicKey), { url: localUrl, keyType: "publishable" });
  assert.equal(validateSupabaseSettings("https://real-project.supabase.co", jwt("anon")).keyType, "anon");
});

test("setup rejects privileged, expired, malformed and user-token keys without echoing them", () => {
  for (const key of ["sb_secret_0123456789abcdefghijklmnop", jwt("service_role"), jwt("authenticated"), jwt("anon", { exp: 1 }), "not-a-key"]) {
    assert.throws(() => validateSupabaseSettings(localUrl, key), (error) => !error.message.includes(key));
  }
});

test("URL validation refuses insecure remote, credentials, paths and placeholders", () => {
  for (const url of ["http://remote.supabase.co", "https://user:password@remote.supabase.co", "https://remote.supabase.co/rest/v1", "https://remote.supabase.co/?key=value", "https://example.com", "https://your-project.supabase.co", "file:///tmp/config", ""]) {
    assert.throws(() => validateSupabaseSettings(url, publicKey));
  }
  assert.equal(validateSupabaseSettings("http://localhost:54321", publicKey).keyType, "publishable");
  assert.equal(validateSupabaseSettings("http://[::1]:54321", publicKey).keyType, "publishable");
});

test("all public settings are scanned for privileged keys and dangerous names", () => {
  assert.deepEqual(findUnsafePublicSettings({ NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey, SERVER_SECRET: "sb_secret_private" }), []);
  const env = { NEXT_PUBLIC_OTHER: jwt("service_role"), NEXT_PUBLIC_SECRET: "nonempty", NEXT_PUBLIC_VALUE: "sb_secret_private", NEXT_PUBLIC_EMPTY_SECRET: "" };
  assert.deepEqual(findUnsafePublicSettings(env).sort(), ["NEXT_PUBLIC_OTHER", "NEXT_PUBLIC_SECRET", "NEXT_PUBLIC_VALUE"]);
});

test("public dollar references resolve for secret checks, including cycle detection", () => {
  const expanded = expandPublicReferences({ PRIVATE_ROLE: jwt("service_role"), NEXT_PUBLIC_ALIAS: "${PRIVATE_ROLE}", NEXT_PUBLIC_URL: "$ORIGIN", ORIGIN: localUrl });
  assert.equal(expanded.NEXT_PUBLIC_URL, localUrl);
  assert.deepEqual(findUnsafePublicSettings(expanded), ["NEXT_PUBLIC_ALIAS"]);
  assert.throws(() => expandPublicReferences({ NEXT_PUBLIC_A: "$B", B: "$NEXT_PUBLIC_A" }), /circular/);
});

test("unconfigured doctor fails by default and explicit local mode never bypasses secret rejection", () => {
  assert(evaluateEnvironment({}).some((check) => check.level === "error"));
  assert(!evaluateEnvironment({}, { allowUnconfigured: true }).some((check) => check.level === "error"));
  assert(evaluateEnvironment({ NEXT_PUBLIC_SECRET: "sb_secret_private" }, { allowUnconfigured: true }).some((check) => check.level === "error"));
});

test("environment rewrite preserves unrelated values, removes duplicates and keeps CRLF", () => {
  const original = "# existing\r\nSERVER_SETTING=keep-me\r\nNEXT_PUBLIC_SUPABASE_URL=\r\nNEXT_PUBLIC_SUPABASE_ANON_KEY=\r\nNEXT_PUBLIC_SUPABASE_ANON_KEY=stale\r\n";
  const result = buildSupabaseEnv(original, localUrl, publicKey);
  assert(result.includes("SERVER_SETTING=keep-me\r\n"));
  assert.equal(result.match(/NEXT_PUBLIC_SUPABASE_ANON_KEY=/g).length, 1);
  assert(result.includes(`NEXT_PUBLIC_SUPABASE_URL=${localUrl}\r\n`));
  assert(!result.includes("stale"));
});

test("environment rewrite rejects multiline targets and unsafe unrelated public values", () => {
  assert.throws(() => buildSupabaseEnv('NEXT_PUBLIC_SUPABASE_URL="first\nsecond"\n', localUrl, publicKey), /multiple lines/);
  assert.throws(() => buildSupabaseEnv("NEXT_PUBLIC_SECRET=sb_secret_private\n", localUrl, publicKey), /privileged/);
  assert.throws(() => buildSupabaseEnv("", localUrl, jwt("service_role")), /service-role/);
});

test("doctor arguments and Node runtime requirements are strict", () => {
  assert.equal(parseDoctorArguments(["--offline", "--mode", "production", "--timeout-ms", "15000", "--json"]).timeoutMs, 15000);
  for (const args of [["--timeout-ms", "0"], ["--mode", "unsafe"], ["--key", "anything"], ["--force"]]) assert.throws(() => parseDoctorArguments(args));
  assert.equal(nodeVersionSupported("22.18.0"), true);
  assert.equal(nodeVersionSupported("24.13.0"), true);
  assert.equal(nodeVersionSupported("22.17.0"), false);
  assert.equal(nodeVersionSupported("20.19.0"), false);
});

test("live-probe logic uses only health and zero-row requests, without exposing key output", async () => {
  const calls = [];
  const checks = await probeSupabase(localUrl, publicKey, { fetchImpl: async (url, options) => {
    calls.push({ url: String(url), options });
    if (url.pathname.endsWith("editor_projects")) return new Response(JSON.stringify({ code: "42501" }), { status: 401 });
    return new Response("[]", { status: 200 });
  } });
  assert.equal(calls.length, 4);
  assert(calls.every(({ options }) => !options.method && options.headers.apikey === publicKey && !options.headers.Authorization));
  assert(calls.filter(({ url }) => url.includes("/rest/v1/")).every(({ url }) => new URL(url).searchParams.get("limit") === "0"));
  assert(!checks.some((check) => check.level === "error"));
  assert(!JSON.stringify(checks).includes(publicKey));
});

test("probe catches absent cloud schema, unexpectedly public cloud access and network errors", async () => {
  for (const cloudResponse of [new Response(JSON.stringify({ code: "PGRST205" }), { status: 404 }), new Response("[]", { status: 200 })]) {
    const checks = await probeSupabase(localUrl, publicKey, { fetchImpl: async (url) => url.pathname.endsWith("editor_projects") ? cloudResponse : new Response("[]", { status: 200 }) });
    assert(checks.some((check) => check.code === "schema-cloud" && check.level === "error"));
  }
  const unavailable = await probeSupabase(localUrl, publicKey, { fetchImpl: async () => { throw new Error("simulated network failure"); } });
  assert.equal(unavailable[0].code, "auth-health");
  assert.equal(unavailable[0].level, "error");
});
