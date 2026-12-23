"""Typing and back-button checks. Usage: cause.py <out-dir> setup|type <build>|back"""
import sys
import time
from pathlib import Path

out, job = sys.argv[1], sys.argv[2]
build = sys.argv[3] if len(sys.argv) > 3 else ""
# The walk's helpers (nodes, wait, tap, keyboard, keys): everything above its first step.
sys.argv = ["walk.py", out, "-".join(filter(None, [job, build]))]
exec(Path(__file__).with_name("walk.py").read_text().split('night = "yes"')[0])

KEYS |= {"o": (915, 1715)}
START = f"am force-stop {APP}; am start -n {APP}/.MainActivity"


def log():
    """What the search box logged since the last clear."""
    text = adb("logcat", "-d", "-s", "ReactNativeJS:V").decode(errors="replace")
    return " | ".join(line.split("[field] ")[1].strip(" '") for line in text.splitlines() if "[field] " in line)


def fresh():
    shell(START)
    wait("^Search groceries$", 180)
    time.sleep(3)


def type_on_keys(word, pause):
    label, x, y, *_ = wait("^Search groceries$")
    shell("logcat -c")
    shell(f"input tap {x} {y}")
    keyboard()
    time.sleep(2)
    keys(word, pause)
    time.sleep(2)
    events = log()
    assert "focus" in events, "the search box logged nothing"
    return f"field ends as {field()!r}; events: {events}"


def onboard():
    shell(f"am force-stop {APP}; pm clear {APP}; setprop metro.host localhost")
    shell(f"am start -n {APP}/.MainActivity")
    tap("^Search for an area or city$", 300)
    type_text("Example")
    tap("Example Park · 500001")
    wait("Deliver to: Example Park 500001")
    tap("^Confirm location$")
    wait("Location synced on", 240)
    tap("^Close store list$")
    wait("^Search groceries$")


def typing():
    for speed, pause in (("normal pause", 0.8), ("quickly", 0.05)):
        for run in (1, 2, 3):
            fresh()
            note(f"{build}, typed milk, {speed}, run {run}: {type_on_keys('milk', pause)}")
    for run in (1, 2, 3):
        fresh()
        tap("^Search for Milk$")
        wait(r"Milk.*, .*₹", 120, gone="Searching your stores|Loading prices")
        note(f"{build}, second search, box holds 'Milk', typed oil, run {run}: {type_on_keys('oil', 0.8)}")
        screencap(f"typing-{build}-second-{run}.png")


def seen():
    focus = shell("dumpsys window | grep -m1 mCurrentFocus", check=False)
    if APP not in focus:
        return "the app is left (phone's home screen)"
    up = "keyboard up" if "mInputShown=true" in shell("dumpsys input_method", check=False) else "keyboard down"
    return f"{up}; on screen: " + " | ".join(n[0] for n in nodes()[:14])


def back(name, reach):
    fresh()
    reach()
    time.sleep(3)
    before = seen()
    shell("input keyevent 4")
    time.sleep(3)
    note(f"BACK on {name}\n    before: {before}\n    after: {seen()}")


def results():
    tap("^Search for Milk$")
    wait(r"Milk.*, .*₹", 120, gone="Searching your stores|Loading prices")


def product():
    results()
    tap(r"Milk.*, .*₹")
    wait("^Close product$")


def cart():
    product()
    tap(r"^Add .+ from ", scroll=2)
    tap(r"Add to cart from ")
    tap("^View cart, ")
    wait("^Close cart$")


def focus_box():
    tap("^Search groceries$")
    keyboard()


def picker():
    tap("^Delivery PIN ")
    wait("^Search for an area or city$")


def area_search():
    picker()
    tap("^Search for an area or city$")
    type_text("Example")
    wait("Example Park · 500001")


def stores():
    tap("^Connect your stores")
    wait("^Close store list$")


def store_page():
    stores()
    tap("^Check sign-in on Blinkit$", scroll=2)
    wait("^Close Blinkit$")


def during_setup(name, close_sheet):
    """Back while the store set-up runs, then what the set-up came to."""
    shell(f"am force-stop {APP}; pm clear {APP}; setprop metro.host localhost")
    shell(f"am start -n {APP}/.MainActivity")
    tap("^Search for an area or city$", 300)
    type_text("Example")
    tap("Example Park · 500001")
    wait("Deliver to: Example Park 500001")
    tap("^Confirm location$")
    wait("Syncing locations")
    if close_sheet:
        tap("^Close store list$")
    before = seen()
    shell("input keyevent 4")
    time.sleep(3)
    note(f"BACK on {name}\n    before: {before}\n    after: {seen()}")
    shell(f"am start -n {APP}/.MainActivity")
    time.sleep(90)
    note(f"    90 s after reopening: {seen()}")


if job == "setup":
    onboard()
elif job == "type":
    typing()
else:
    back("home", lambda: None)
    back("home with the keyboard open", focus_box)
    back("results", results)
    back("results with the keyboard open", lambda: (results(), focus_box()))
    back("product", product)
    back("connect your stores", stores)
    back("map (area picker)", picker)
    back("area search with suggestions", area_search)
    back("cart", cart)
    back("a store page", store_page)
    during_setup("the store list while the set-up runs", False)
    during_setup("home while the set-up runs", True)
