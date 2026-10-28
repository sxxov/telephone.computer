#!/usr/bin/env python3
"""rec-ui.py <ios|android> <find|list> [regex] < dump : reads a screen dump on stdin (iOS: the XCTest runner's
/viewHierarchy JSON; Android: `uiautomator dump` XML) and answers from the elements that are on screen.
  find REGEX [N]  prints "x y" (the centre, device pixels on Android, points on iOS) of the N-th (default first) on-screen element whose
               label, value, title, identifier or text matches REGEX (re.search); exit 1 when none does
  list         prints every on-screen label, one per line (what a wrong screen shows)"""
import json, re, sys, xml.etree.ElementTree as ET

def ios(raw):
    root = json.loads(raw)["axElement"]
    out = []
    screen = [0, 0, 402, 874]
    def box(f):
        return (f["X"], f["Y"], f["X"] + f["Width"], f["Y"] + f["Height"])
    def walk(n, depth=0):
        f = n.get("frame")
        if f and depth == 1 and "Width" in f:
            screen[2], screen[3] = f["Width"], f["Height"]
        if f and "Width" in f:
            b = box(f)
            cx, cy = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
            on = 0 <= cx < screen[2] and 0 <= cy < screen[3] and f["Width"] > 0 and f["Height"] > 0
            if on:
                for k in ("label", "value", "title", "identifier", "placeholderValue"):
                    v = n.get(k)
                    if isinstance(v, str) and v:
                        out.append((v, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2))
        for c in n.get("children") or []:
            walk(c, depth + 1)
    walk(root)
    return out

def android(raw):
    # `uiautomator dump /dev/tty` appends a status line after the XML
    raw = raw[raw.index("<?xml"):] if "<?xml" in raw else raw
    raw = raw[:raw.rindex(">") + 1]
    out = []
    for n in ET.fromstring(raw).iter("node"):
        m = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", n.get("bounds", ""))
        if not m:
            continue
        x1, y1, x2, y2 = map(int, m.groups())
        if x2 <= x1 or y2 <= y1:
            continue
        for k in ("text", "content-desc", "resource-id"):
            v = n.get(k)
            if v:
                out.append((v, (x1 + x2) / 2, (y1 + y2) / 2))
    return out

def main():
    plat, mode = sys.argv[1], sys.argv[2]
    raw = sys.stdin.read()
    if not raw.strip():
        print("rec-ui: empty screen dump", file=sys.stderr)
        return 2
    items = (ios if plat == "ios" else android)(raw)
    if mode == "list":
        seen = set()
        for v, _, _ in items:
            v = v.replace("\n", " ")
            if v not in seen:
                seen.add(v)
                print(v)
        return 0
    rx = re.compile(sys.argv[3])
    nth = int(sys.argv[4]) if len(sys.argv) > 4 else 1
    seen = 0
    for v, x, y in items:
        if rx.search(v):
            seen += 1
            if seen == nth:
                print(round(x, 1), round(y, 1))
                return 0
    return 1

sys.exit(main())
