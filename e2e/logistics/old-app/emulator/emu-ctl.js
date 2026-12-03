// node emu-ctl.js users | off | block | maint | maint-android | maint-ios | user <email>
// Run from sibmba-tasker-web/e2e/logistics with DB_URL=…SimbaTasker_e2e (uses lib.js)
const L = require(process.cwd() + "/lib");
(async () => {
  const [cmd, arg] = process.argv.slice(2);
  const put = async (b) => { const t = await L.adminToken(); const r = await fetch(`${L.API}/api/admin/app-version`, { method: "PUT", headers: { "content-type": "application/json", authorization: t }, body: JSON.stringify(b) }); return (await r.json()).success; };
  const OFF = { block_legacy: false, maintenance: { enabled: false, platforms: [], until: null }, platforms: { android: { min_version: "1.1.0", latest_version: "1.1.0" }, ios: { min_version: "1.1.0", latest_version: "1.1.0" } } };
  const M = { title: "Under maintenance", message: "Simba Tasker is under maintenance until 18:00. Please try again later." };
  if (cmd === "users") {
    for (const [k, role] of [["emu-cust", 1], ["emu-prov", 2], ["emu-corp", 3], ["emu-owner", 4]]) {
      const u = await L.makeCustomer(k, role);
      console.log(k, role, u.email, "Passw0rd!");
    }
  } else if (cmd === "off") console.log("off", await put(OFF));
  else if (cmd === "block") console.log("block", await put({ ...OFF, block_legacy: true }));
  else if (cmd === "maint") console.log("maint", await put({ ...OFF, maintenance: { enabled: true, platforms: [], ...M } }));
  else if (cmd === "maint-android") console.log("maint-android", await put({ ...OFF, maintenance: { enabled: true, platforms: ["android"], ...M } }));
  else if (cmd === "maint-ios") console.log("maint-ios", await put({ ...OFF, maintenance: { enabled: true, platforms: ["ios"], ...M } }));
  else if (cmd === "versions") console.log("versions 2.0.0", await put({ ...OFF, platforms: { android: { min_version: "2.0.0", latest_version: "2.1.0" }, ios: { min_version: "2.0.0", latest_version: "2.1.0" } } }));
  else if (cmd === "user") { const d = await L.db(); const u = await d.collection("users").findOne({ email: arg }, { projection: { device_token: 1, app_block_push_at: 1, app_block_push_reason: 1, role: 1 } }); console.log(JSON.stringify(u)); }
  await L.done();
  process.exit(0);
})();
