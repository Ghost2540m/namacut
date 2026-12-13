import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Run browser modules against their real source without Node strip-only limits.
export function importTypeScript(url) {
  const cache = new Map();
  function compile(file) {
    if (cache.has(file)) return cache.get(file);
    const code = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
    const result = code.replace(/from\s+["'](\.[^"']+)["']/g, (_match, relative) => {
      const dependency = path.resolve(path.dirname(file), relative + (path.extname(relative) ? "" : ".ts"));
      return `from "${compile(dependency)}"`;
    });
    const encoded = `data:text/javascript;base64,${Buffer.from(result).toString("base64")}`;
    cache.set(file, encoded); return encoded;
  }
  return import(compile(fileURLToPath(url)));
}
