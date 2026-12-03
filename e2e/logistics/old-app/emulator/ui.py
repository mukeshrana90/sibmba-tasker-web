"""Tiny adb driver for the old-app emulator run. python3 -I ui.py <cmd> [args]
cmds: dump | tap "<text>" | tapxy x y | type "<text>" | key <code> | shot <name> | alive | crash | texts | back | launch | stop | clear
"""
import os, re, subprocess, sys, time, xml.etree.ElementTree as ET

ADB = os.path.expanduser("~/Android/Sdk/platform-tools/adb")
PKG = "com.simbatasker.app"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "emu-shots")
os.makedirs(OUT, exist_ok=True)


def sh(*a, check=False):
    return subprocess.run([ADB, *a], capture_output=True, text=True, check=check).stdout


def dump():
    for _ in range(3):
        sh("shell", "uiautomator", "dump", "/sdcard/ui.xml")
        x = sh("exec-out", "cat", "/sdcard/ui.xml")
        if x.strip().startswith("<?xml"):
            return ET.fromstring(x)
        time.sleep(1)
    return None


def nodes():
    root = dump()
    if root is None:
        return []
    out = []
    for n in root.iter("node"):
        t = (n.get("text") or "").strip()
        d = (n.get("content-desc") or "").strip()
        b = n.get("bounds")
        m = re.findall(r"\d+", b or "")
        if len(m) == 4:
            x1, y1, x2, y2 = map(int, m)
            out.append({"text": t, "desc": d, "cx": (x1 + x2) // 2, "cy": (y1 + y2) // 2, "cls": n.get("class"), "focused": n.get("focused")})
    return out


def find(label, exact=False):
    ns = nodes()
    for n in ns:
        for v in (n["text"], n["desc"]):
            if v and ((v == label) if exact else (label.lower() in v.lower())):
                return n
    return None


def main():
    cmd, args = sys.argv[1], sys.argv[2:]
    if cmd == "texts":
        seen = []
        for n in nodes():
            v = n["text"] or n["desc"]
            if v and v not in seen:
                seen.append(v)
        print(" | ".join(seen))
    elif cmd == "tap":
        n = find(args[0], exact=len(args) > 1 and args[1] == "exact")
        if not n:
            print("NOTFOUND", args[0]); sys.exit(2)
        sh("shell", "input", "tap", str(n["cx"]), str(n["cy"]))
        print("tapped", args[0], n["cx"], n["cy"])
    elif cmd == "edit":
        eds = [n for n in nodes() if n["cls"] == "android.widget.EditText"]
        i = int(args[0])
        if i >= len(eds):
            print("NO EDIT", i, len(eds)); sys.exit(2)
        sh("shell", "input", "tap", str(eds[i]["cx"]), str(eds[i]["cy"]))
        time.sleep(0.5)
        sh("shell", "input", "keyevent", "KEYCODE_MOVE_END")
        for _ in range(40):
            sh("shell", "input", "keyevent", "KEYCODE_DEL")
        sh("shell", "input", "text", args[1].replace(" ", "%s").replace("@", "\\@").replace("!", "\\!"))
        print("edit", i, "ok")
    elif cmd == "tapxy":
        sh("shell", "input", "tap", args[0], args[1])
    elif cmd == "type":
        sh("shell", "input", "text", args[0].replace(" ", "%s").replace("@", "\\@").replace("!", "\\!"))
    elif cmd == "key":
        sh("shell", "input", "keyevent", args[0])
    elif cmd == "back":
        sh("shell", "input", "keyevent", "4")
    elif cmd == "shot":
        p = os.path.join(OUT, args[0] + ".png")
        with open(p, "wb") as f:
            f.write(subprocess.run([ADB, "exec-out", "screencap", "-p"], capture_output=True).stdout)
        print(p)
    elif cmd == "alive":
        pid = sh("shell", "pidof", PKG).strip()
        print("ALIVE " + pid if pid else "DEAD")
    elif cmd == "crash":
        print(sh("logcat", "-d", "-b", "crash")[-3000:] or "(no crash log)")
        js = sh("logcat", "-d", "-s", "ReactNativeJS:E", "AndroidRuntime:E")
        print(js[-3000:])
    elif cmd == "clearlog":
        sh("logcat", "-c")
        sh("logcat", "-b", "crash", "-c")
    elif cmd == "launch":
        sh("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1")
    elif cmd == "stop":
        sh("shell", "am", "force-stop", PKG)
    elif cmd == "clear":
        sh("shell", "pm", "clear", PKG)


if __name__ == "__main__":
    main()
