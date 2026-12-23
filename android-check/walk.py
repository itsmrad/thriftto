#!/usr/bin/env python3
"""Walk the real app on the booted emulator, by the labels a person sees.

Usage: walk.py <out-dir> light|dark|record
A step that finds nothing fails the run. Screens' labels go to <out>/screens-<mode>.txt.
"""
import json
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

out, mode = sys.argv[1], sys.argv[2]
record = mode == "record"
# Where each control was in the light walk; the recording taps there, at a person's pace.
spots = {}
# Keys of the emulator's own keyboard (Gboard, 1080x2400), for typing as a person does.
KEYS = {"m": (860, 2025), "i": (807, 1715), "l": (967, 1870), "k": (860, 1870)}
APP = "com.itsmrad.thriftto"
notes = open(f"{out}/screens-{mode}.txt", "w")
began = time.time()


def adb(*args, check=True):
    return subprocess.run(["adb", *args], check=check, capture_output=True, timeout=90).stdout


def shell(command, check=True):
    return adb("shell", command, check=check).decode(errors="replace")


def note(line):
    line = f"[{time.time() - began:4.0f}s] {line}"
    print(line, flush=True)
    notes.write(line + "\n")
    notes.flush()


def nodes():
    """What is on screen now, without the insides of web pages (hidden store pages)."""
    for _ in range(8):
        shell("rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml", check=False)
        xml = adb("exec-out", "cat /sdcard/ui.xml", check=False).decode(errors="replace")
        if xml.startswith("<?xml"):
            break
        time.sleep(1)
    else:
        return []
    found = []

    def walk(node):
        label = node.get("content-desc") or node.get("text") or ""
        if label:
            x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds")))
            found.append((label, (x1 + x2) // 2, (y1 + y2) // 2, node.get("enabled") == "true",
                          node.get("text") or ""))
        if node.get("class") != "android.webkit.WebView":
            for child in node:
                walk(child)

    walk(ET.fromstring(xml))
    return found


def screencap(name):
    with open(f"{out}/{name}", "wb") as file:
        file.write(adb("exec-out", "screencap -p"))


def fail(what):
    note(f"FAIL: not found: {what}")
    note("on screen: " + " | ".join(n[0] for n in nodes()))
    screencap(f"failed-{mode}.png")
    sys.exit(1)


def wait(pattern, seconds=60, gone=None):
    end = time.time() + seconds
    while time.time() < end:
        seen = nodes()
        hit = next((n for n in seen if re.search(pattern, n[0]) and n[3]), None)
        if hit and not (gone and any(re.search(gone, n[0]) for n in seen)):
            return hit
        time.sleep(1)
    fail(pattern + (f" (and no {gone})" if gone else ""))


def swipe(up=True):
    a, b = (1700, 900) if up else (900, 1700)
    shell(f"input swipe 540 {a} 540 {b} 400")
    time.sleep(1.5)


def tap(pattern, seconds=60, scroll=0, key=None):
    for _ in range(scroll):
        if any(re.search(pattern, n[0]) and n[3] and n[2] < 2350 for n in nodes()):
            break
        swipe()
    label, x, y, *_ = wait(pattern, seconds)
    if key:
        spots[key] = (x, y)
    note(f"tap: {label}")
    shell(f"input tap {x} {y}")


def field():
    return next((n[4] for n in nodes() if n[0] == "Search groceries"), None)


def keyboard():
    for _ in range(30):
        if "mInputShown=true" in shell("dumpsys input_method", check=False):
            return
        time.sleep(0.5)
    fail("the keyboard")


def keys(word, pause=0.6, say=False):
    for letter in word:
        shell("input tap %d %d" % KEYS[letter])
        time.sleep(pause)
        if say:
            note(f"field after the '{letter}' key: {field()!r}")


def type_text(text):
    """Once the keyboard is up, as a person would."""
    keyboard()
    time.sleep(2)
    shell(f"input text {text}")


def shot(name, settle=2):
    """A picture in the two picture walks; a pause for the viewer in the recording."""
    time.sleep(settle)
    if record:
        return
    screencap(f"{name}-{mode}.png")
    note(f"screen {name}: " + " | ".join(n[0] for n in nodes()))


night = "yes" if mode == "dark" else "no"
shell(f"cmd uimode night {night}")
shell(f"am force-stop {APP}; pm clear {APP}")
shell("setprop metro.host localhost; logcat -c")
shell(f"am start -n {APP}/.MainActivity")

wait("Set delivery location", 300)
wait("Search for an area or city")
def play(name, pause):
    shell("input tap %d %d" % tuple(spots[name]))
    time.sleep(pause)


if record:
    spots = json.load(open(f"{out}/spots.json"))
    shell("rm -f /sdcard/stop /sdcard/rec*.mp4")
    recorder = subprocess.Popen(
        ["adb", "shell", "for i in 1 2 3; do screenrecord --size 720x1600 --bit-rate 3000000 "
         "--time-limit 170 /sdcard/rec$i.mp4; [ -f /sdcard/stop ] && break; done"])
    started = time.time()
    time.sleep(3)
    play("map-search", 3)
    shell("input text Example")
    time.sleep(3)
    play("suggestion", 4)
    play("confirm", 18)
    play("close-stores", 4)
    swipe()
    swipe(up=False)
    play("search", 3)
    keys("milk", 0.4)
    # The first letter gets lost (see the faults), so go on by the Milk tile, as a person would.
    time.sleep(2)
    play("clear", 2)
    play("milk-tile", 8)
    swipe()
    time.sleep(1)
    swipe(up=False)
    play("tile", 4)
    swipe()
    time.sleep(1)
    play("add", 2)
    play("add2", 3)
    play("cart", 5)
    swipe()
    time.sleep(2)
else:
    shot("01-choose-area", 6)
    tap("^Search for an area or city$", key="map-search")
    type_text("Example")
    wait("Example Park · 500001")
    shot("02-area-search")
    tap("Example Park · 500001", key="suggestion")
    wait("Deliver to: Example Park 500001")
    shot("03-area-found", 4)
    tap("^Confirm location$", key="confirm")
    wait("Connect your stores")
    shot("04-stores-syncing", 1)
    wait("Location synced on", 240)
    shot("05-stores-synced")
    tap("^Close store list$", key="close-stores")
    wait("^Search groceries$")
    shot("06-home", 3)
    swipe()
    shot("07-home-lower")
    swipe(up=False)
    tap("^Search groceries$", key="search")
    keyboard()
    time.sleep(2)
    keys("milk", say=True)
    typed = field()
    shot("08-search-typing")
    if typed == "milk":
        shell("input keyevent 66")
    else:
        note(f"FAULT: typed milk on the keyboard, the field holds {typed!r}; going on by the Milk tile")
        tap("^Clear search$", key="clear")
        tap("^Search for [Mm]ilk", key="milk-tile")
    tile = r"Milk.*, .*₹"
    wait(tile, 120, gone="Searching your stores|Loading prices")
    shot("09-search-milk", 6)
    note("results: " + " | ".join(n[0] for n in nodes()))
    swipe()
    shot("10-search-more")
    swipe(up=False)
    tap(tile, key="tile")
    wait("^Close product$")
    shot("12-product", 4)
    swipe()
    shot("13-product-lower")
    # Two taps on the product page: "Add to cart" opens the amount, "Add" puts it in the cart.
    tap(r"^Add .+ from ", key="add")
    shot("14-product-amount")
    tap(r"Add to cart from ", key="add2")
    wait("^View cart, ")
    shot("15-results-with-cart")
    tap("^View cart, ", key="cart")
    wait("^Close cart$")
    shot("16-cart", 8)
    swipe()
    shot("17-cart-lower")


if record:
    time.sleep(2)
    shell("touch /sdcard/stop; pkill -INT screenrecord", check=False)
    recorder.wait(timeout=60)
    screencap("probe-recording-end.png")
    wait("^Close cart$")
    note(f"recorded {time.time() - started:.0f} s")
    for i in (1, 2, 3):
        if shell(f"ls /sdcard/rec{i}.mp4", check=False).strip().endswith(".mp4"):
            adb("pull", f"/sdcard/rec{i}.mp4", f"{out}/raw{i}.mp4")
else:
    if mode == "light":
        json.dump(spots, open(f"{out}/spots.json", "w"))
    tap("^Close cart$")
    wait("^Search groceries$")
    shell("input keyevent 4")
    time.sleep(3)
    focus = shell("dumpsys window | grep -m1 mCurrentFocus", check=False).strip()
    note(f"after the system back button on the results screen: {focus}")
    shell(f"am start -n {APP}/.MainActivity")
    wait("^Search groceries$")
    # What happens to typed text: all at once, one letter at a time, and on the keyboard.
    for way in ("all at once", "one letter a second", "on the keyboard"):
        shell(f"am force-stop {APP}; am start -n {APP}/.MainActivity")
        tap("^Search groceries$", 120)
        keyboard()
        time.sleep(2)
        if way == "all at once":
            shell("input text milk")
        elif way == "one letter a second":
            for letter in "milk":
                shell(f"input text {letter}")
                time.sleep(1)
        else:
            keys("milk")
        time.sleep(2)
        note(f"typing 'milk' {way}: the field holds {field()!r}")
        screencap(f"probe-typing-{way.split()[-1]}-{mode}.png")
    # The phone's theme changes while the app is open.
    shell(f"cmd uimode night {'no' if mode == 'dark' else 'yes'}")
    time.sleep(6)
    screencap(f"probe-theme-changed-from-{mode}.png")
note("walk finished")
