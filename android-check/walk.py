#!/usr/bin/env python3
"""Walk the real app on the booted emulator, by the labels a person sees.

Usage: walk.py <out-dir> light|dark|record
A step that finds nothing fails the run. Screens' labels go to <out>/screens-<mode>.txt.
"""
import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

out, mode = sys.argv[1], sys.argv[2]
record = mode == "record"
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
            found.append((label, (x1 + x2) // 2, (y1 + y2) // 2, node.get("enabled") == "true"))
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


def tap(pattern, seconds=60, scroll=0):
    for _ in range(scroll):
        if any(re.search(pattern, n[0]) and n[3] and n[2] < 2200 for n in nodes()):
            break
        swipe()
    label, x, y, _ = wait(pattern, seconds)
    note(f"tap: {label}")
    shell(f"input tap {x} {y}")


def type_text(text):
    """Once the keyboard is up, as a person would."""
    for _ in range(30):
        if "mInputShown=true" in shell("dumpsys input_method", check=False):
            break
        time.sleep(0.5)
    else:
        fail("the keyboard")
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
if record:
    shell("rm -f /sdcard/stop /sdcard/rec*.mp4")
    recorder = subprocess.Popen(
        ["adb", "shell", "for i in 1 2 3; do screenrecord --size 720x1600 --bit-rate 3000000 "
         "--time-limit 170 /sdcard/rec$i.mp4; [ -f /sdcard/stop ] && break; done"])
    started = time.time()
shot("01-choose-area", 6)
tap("^Search for an area or city$")
type_text("Example")
wait("Example Park · 500001")
shot("02-area-search")
tap("Example Park · 500001")
wait("Deliver to: Example Park 500001")
shot("03-area-found", 4)
tap("^Confirm location$")
wait("Connect your stores")
shot("04-stores-syncing", 1)
wait("Location synced on", 240)
shot("05-stores-synced")
tap("^Close store list$")
wait("^Search groceries$")
shot("06-home", 3)
if not record:
    swipe()
    shot("07-home-lower")
    swipe(up=False)
tap("^Search groceries$")
type_text("milk")
wait("^Search for milk$")
shot("08-search-typing")
shell("input keyevent 66")
tile = r"Milk.*, .*₹"
wait(tile, 120, gone="Searching your stores|Loading prices")
shot("09-search-milk", 6)
note("results: " + " | ".join(n[0] for n in nodes()))
swipe()
shot("10-search-more")
if not record:
swipe(up=False)
tap(tile)
wait("^Close product$")
shot("12-product", 4)
swipe()
shot("13-product-lower")
# Two taps on the product page: "Add to cart" opens the amount, "Add" puts it in the cart.
tap(r"^Add .+ from ")
shot("14-product-amount")
tap(r"Add to cart from ")
wait("^View cart, ")
shot("15-results-with-cart")
tap("^View cart, ")
wait("^Close cart$")
shot("16-cart", 8)
swipe()
shot("17-cart-lower")

if record:
    time.sleep(2)
    shell("touch /sdcard/stop; pkill -INT screenrecord", check=False)
    recorder.wait(timeout=60)
    note(f"recorded {time.time() - started:.0f} s")
    for i in (1, 2, 3):
        if shell(f"ls /sdcard/rec{i}.mp4", check=False).strip().endswith(".mp4"):
            adb("pull", f"/sdcard/rec{i}.mp4", f"{out}/raw{i}.mp4")
else:
    tap("^Close cart$")
    wait("^Search groceries$")
    shell("input keyevent 4")
    time.sleep(3)
    focus = shell("dumpsys window | grep -m1 mCurrentFocus", check=False).strip()
    note(f"after the system back button on the results screen: {focus}")
    shell(f"am start -n {APP}/.MainActivity")
    wait("^Search groceries$")
    # The phone's theme changes while the app is open.
    shell(f"cmd uimode night {'no' if mode == 'dark' else 'yes'}")
    time.sleep(6)
    screencap(f"probe-theme-changed-from-{mode}.png")
note("walk finished")
