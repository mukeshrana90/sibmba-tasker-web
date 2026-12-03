/* Every API path the OLD app calls, read from its source (read-only), sorted by what the gate
 * does with it for an old build: always open / sign-in (blocked for old builds while blocking or
 * maintenance is on) / checked.
 *   node old-app/endpoints.js            → prints the table
 *   require("./old-app/endpoints")()      → [{ path, sample, files, group }] */
const fs = require("fs");
const path = require("path");
const { MOBILE } = require("./run");

const BACKEND = path.resolve(__dirname, "../../../../sibmba-tasker-backend");

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".") || e.name === "android" || e.name === "ios") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(js|jsx|ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

function collect() {
  const gate = require(path.join(BACKEND, "src/middleware/appVersionGate.js"));
  const files = ["src", "services", "utils"].flatMap((d) => (fs.existsSync(path.join(MOBILE, d)) ? walk(path.join(MOBILE, d)) : []));
  const byPath = new Map();
  const re = /["'`]\/?(api\/[A-Za-z0-9_\-/${}.?=&:]+)["'`]/g;
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
    let m;
    while ((m = re.exec(src))) {
      let p = "/" + m[1];
      p = p.split("?")[0].replace(/\$\{[^}]*\}/g, ":id").replace(/\/+$/, "");
      if (!/^\/api\/[a-z]/i.test(p)) continue;
      const sample = p.replace(/^\/api/, "").replace(/:id/g, "66aa00000000000000000001");
      const rel = path.relative(MOBILE, f);
      if (!byPath.has(p)) byPath.set(p, { path: p, sample, files: new Set() });
      byPath.get(p).files.add(rel);
    }
  }
  return [...byPath.values()]
    .map((e) => ({
      ...e,
      files: [...e.files].slice(0, 3),
      group: gate.isAlwaysOpen(e.sample) ? "always-open" : gate.isSignIn(e.sample) ? "sign-in" : "checked",
    }))
    .sort((a, b) => a.group.localeCompare(b.group) || a.path.localeCompare(b.path));
}

module.exports = collect;

if (require.main === module) {
  const list = collect();
  const n = (g) => list.filter((e) => e.group === g).length;
  console.log(`${list.length} paths — always-open ${n("always-open")}, sign-in ${n("sign-in")}, checked ${n("checked")}`);
  for (const e of list) console.log(`${e.group.padEnd(12)} ${e.path}`);
}
