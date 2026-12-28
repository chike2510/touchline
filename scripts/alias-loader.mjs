// Node loader so headless scripts can import the TS engines directly:
// resolves the "@/..." path alias to src/ and adds .ts extensions.
// Usage: node --experimental-strip-types --loader ./scripts/alias-loader.mjs scripts/sim-styles.mjs
import { pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";

const SRC = path.resolve(process.cwd(), "src");

export async function resolve(specifier, context, nextResolve) {
  let spec = specifier;
  if (spec.startsWith("@/")) {
    spec = path.join(SRC, spec.slice(2));
  } else if (spec.startsWith("./") || spec.startsWith("../")) {
    const parent = context.parentURL ? new URL(context.parentURL).pathname : process.cwd();
    spec = path.resolve(path.dirname(parent), spec);
  } else {
    return nextResolve(specifier, context);
  }
  for (const candidate of [spec, spec + ".ts", spec + ".tsx", path.join(spec, "index.ts")]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return { url: pathToFileURL(candidate).href, shortCircuit: true };
    }
  }
  return nextResolve(specifier, context);
}
