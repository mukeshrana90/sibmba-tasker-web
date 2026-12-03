"""Emulator scenario runner for the OLD app (release 1.0.1).
python3 -I scen.py <phase> <setting> <role> <mode>
  phase   : label (before|after) — which backend is on :4099 (only used in names)
  setting : off | block | maint | maint-android | maint-ios | versions   (applied via emu-ctl.js)
  role    : cust | prov | corp | owner | guest
  mode    : login  (fresh install → sign in while the setting is on)
            reopen (sign in while OFF, then the setting goes on, app is reopened)
Appends one JSON line per scenario to emu-results.jsonl; screenshots in emu-shots/.
"""
import json, os, re, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import ui  # noqa: E402  (ui.py next to this file)

E2E = os.path.abspath(os.path.join(HERE, "..", ".."))
ACC = {
    "cust": ("Service Seeker", "tinotenda.musoni4925@yopmail.com"),
    "prov": ("Service Provider", "kelvin.zinyemba2925@yopmail.com"),
    "corp": ("Corporate", "beauty.matongo2925@yopmail.com"),
    "owner": ("Equipment Owner", "chipo.mutendi4925@yopmail.com"),
}
TABS = ["Home", "Bookings", "Community", "Messages", "Profile", "Leads", "Products", "Dashboard", "Jobs", "My Jobs",
        "Fleet", "Vehicles", "My Vehicles", "Units", "Operators", "Account", "Me", "More", "Hub", "Availability",
        "Earnings", "Tasks", "Services", "Chats", "Post Job", "Quotes", "Equipment", "Home Hub"]


def setting(name):
    env = dict(os.environ, DB_URL="mongodb://localhost:27017/SimbaTasker_e2e")
    out = subprocess.run(["node", os.path.join(HERE, "emu-ctl.js"), name], cwd=E2E, env=env, capture_output=True, text=True).stdout
    return name in out and "true" in out


def adb(*a):
    return subprocess.run([ui.ADB, *a], capture_output=True, text=True).stdout


def alive():
    return bool(adb("shell", "pidof", ui.PKG).strip())


def crash_line():
    log = adb("logcat", "-d", "-b", "crash")
    m = re.search(r"JavascriptException: ([^\n]+)", log) or re.search(r"FATAL EXCEPTION[^\n]*\n[^\n]*\n[^\n]*?: ([^\n]+)", log)
    at = re.search(r"This error is located at:\s*\n[^\n]*?at (\w+)", log)
    if not m:
        return None
    return f"{m.group(1).strip()} @ {at.group(1) if at else '?'}"


def texts():
    seen = []
    for n in ui.nodes():
        v = n["text"] or n["desc"]
        if v and v not in seen:
            seen.append(v)
    return seen


def fresh():
    adb("shell", "am", "force-stop", ui.PKG)
    adb("shell", "pm", "clear", ui.PKG)
    for p in ["POST_NOTIFICATIONS", "ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "CAMERA", "RECORD_AUDIO"]:
        adb("shell", "pm", "grant", ui.PKG, "android.permission." + p)


def launch():
    adb("logcat", "-c"); adb("logcat", "-b", "crash", "-c")
    adb("shell", "monkey", "-p", ui.PKG, "-c", "android.intent.category.LAUNCHER", "1")
    time.sleep(12)


def tap(label, exact=True):
    n = ui.find(label, exact=exact)
    if not n:
        return False
    adb("shell", "input", "tap", str(n["cx"]), str(n["cy"]))
    return True


def edit(i, value):
    eds = [n for n in ui.nodes() if n["cls"] == "android.widget.EditText"]
    if i >= len(eds):
        return False
    adb("shell", "input", "tap", str(eds[i]["cx"]), str(eds[i]["cy"]))
    time.sleep(0.4)
    adb("shell", "input", "keyevent", "KEYCODE_MOVE_END")
    for _ in range(40):
        adb("shell", "input", "keyevent", "KEYCODE_DEL")
    adb("shell", "input", "text", value.replace("@", "\\@").replace("!", "\\!"))
    return True


def shot(name):
    p = os.path.join(ui.OUT, name + ".png")
    with open(p, "wb") as f:
        f.write(subprocess.run([ui.ADB, "exec-out", "screencap", "-p"], capture_output=True).stdout)
    return p


def sign_in(role, tag):
    label, email = ACC[role]
    if not tap("Log in"):
        # logistics hub / other shells: Profile tab leads to login
        tap("Profile")
        time.sleep(2)
        tap("Log in", exact=False)
    time.sleep(2.5)
    tap(label)
    time.sleep(3)
    if role == "owner" and not ui.find("Password", exact=False):
        tap("Sign in", exact=False); time.sleep(3)
    edit(0, email); edit(1, "Passw0rd!")
    adb("shell", "input", "keyevent", "111")
    time.sleep(1)
    tap("Login") or tap("Sign in") or tap("Sign In")
    time.sleep(1.0)
    toast = shot(f"{tag}-login-toast")
    time.sleep(6)
    after = shot(f"{tag}-login-after")
    t = texts()
    on_login = any(x in t for x in ["Welcome Back!", "Forgot Password?"])
    return {"toast_shot": toast, "after_shot": after, "still_on_login": on_login, "screen": t[:12]}


def walk(tag):
    steps = []
    if not alive():
        return [{"step": "start", "alive": False, "crash": crash_line()}]
    steps.append({"step": "first screen", "alive": True, "screen": texts()[:14]})
    shot(f"{tag}-first")
    visited = set()
    for _ in range(2):  # tabs may appear late
        names = [t for t in texts() if t in TABS and t not in visited]
        for name in names:
            visited.add(name)
            if not tap(name):
                continue
            time.sleep(4.5)
            ok = alive()
            st = {"step": f"tab {name}", "alive": ok}
            if not ok:
                st["crash"] = crash_line()
                shot(f"{tag}-crash-{name}")
                steps.append(st)
                launch()  # reopen and keep going
                if not alive():
                    return steps
                continue
            shot(f"{tag}-tab-{name}")
            st["screen"] = texts()[:10]
            steps.append(st)
    return steps


def main():
    phase, sett, role, mode = sys.argv[1:5]
    tag = f"{phase}-{sett}-{role}-{mode}"
    res = {"phase": phase, "setting": sett, "role": role, "mode": mode}
    if role == "guest":
        fresh(); setting(sett); launch()
        res["walk"] = walk(tag)
    elif mode == "login":
        fresh(); setting(sett); launch()
        res["login"] = sign_in(role, tag)
        res["walk"] = walk(tag)
    else:  # reopen
        setting("off"); fresh(); launch()
        res["login_off"] = sign_in(role, tag + "-pre")
        setting(sett)
        adb("shell", "am", "force-stop", ui.PKG)
        launch()
        res["walk"] = walk(tag)
    res["crashes"] = [s for s in res.get("walk", []) if not s.get("alive")]
    with open(os.path.join(HERE, "emu-results.jsonl"), "a") as f:
        f.write(json.dumps(res) + "\n")
    print(json.dumps({"tag": tag, "still_on_login": res.get("login", {}).get("still_on_login"),
                      "steps": [(s["step"], s["alive"], s.get("crash")) for s in res.get("walk", [])]}))


if __name__ == "__main__":
    main()
