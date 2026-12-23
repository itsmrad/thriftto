#!/usr/bin/env python3
"""Helpers to use the app on the booted emulator by the labels a person sees. See check.py."""
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

out, mode = sys.argv[1], sys.argv[2]
# Keys of the emulator's own keyboard (Gboard, 1080x2400), for typing as a person does.
KEYS = {"m": (860, 2025), "i": (807, 1715), "l": (967, 1870), "k": (860, 1870), "o": (915, 1715)}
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


def tap(pattern, seconds=60, scroll=0):
    for _ in range(scroll):
        if any(re.search(pattern, n[0]) and n[3] and n[2] < 2350 for n in nodes()):
            break
        swipe()
    label, x, y, *_ = wait(pattern, seconds)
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


def keys(word, pause):
    for letter in word:
        shell("input tap %d %d" % KEYS[letter])
        time.sleep(pause)


def type_text(text):
    """Once the keyboard is up, as a person would."""
    keyboard()
    time.sleep(2)
    shell(f"input text {text}")
