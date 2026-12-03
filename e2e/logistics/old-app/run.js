/* Runs the old-app harness once: node run.js <input.json> <output.json>
 * Returns the parsed output when required as a module: await require("./old-app/run").run(input) */
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawnSync } = require("child_process");

const MOBILE = process.env.OLD_APP_DIR || path.resolve(__dirname, "../../../../sibmba-tasker-mobile-app");
const JEST = path.join(MOBILE, "node_modules/jest/bin/jest.js");

function run(input) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "old-app-"));
  const inFile = path.join(dir, "in.json");
  const outFile = path.join(dir, "out.json");
  fs.writeFileSync(inFile, JSON.stringify(input));
  const p = spawnSync(process.execPath, [JEST, "--config", path.join(__dirname, "jest.config.js"), "--silent", "--runInBand"], {
    cwd: MOBILE,
    env: { ...process.env, OLD_APP_IN: inFile, OLD_APP_OUT: outFile },
    encoding: "utf8",
    timeout: 240000,
  });
  if (!fs.existsSync(outFile)) {
    throw new Error(`old-app harness failed (exit ${p.status}):\n${(p.stderr || "").slice(-3000)}`);
  }
  const out = JSON.parse(fs.readFileSync(outFile, "utf8"));
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

module.exports = { run, MOBILE };

if (require.main === module) {
  const [inp, outp] = process.argv.slice(2);
  const res = run(JSON.parse(fs.readFileSync(inp, "utf8")));
  if (outp) fs.writeFileSync(outp, JSON.stringify(res, null, 2));
  else console.log(JSON.stringify(res, null, 2));
}
