"""Typing and Back on the emulator. Usage: check.py <out-dir> type|clear|screens|setup|home|closed|paybar <build> light|dark

Every case is one line, OK or WRONG. Wrong lines of the repaired build fail the run; the other
builds are there to show the fault, so theirs do not.
"""
import re
import sys
import time
import urllib.request
from pathlib import Path

out, job, build, theme = sys.argv[1:5]
sys.argv = ["walk.py", out, f"{job}-{build}-{theme}"]
exec(Path(__file__).with_name("walk.py").read_text())

OPEN = f"am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n {APP}/.MainActivity"
BACK = "input keyevent 4"
TILE = r"Milk.*, .*₹"
LOADING = "Searching your stores|Loading prices"
QUESTION = "Stores are still being set up"
wrong = 0


def check(name, ok, detail=""):
    global wrong
    wrong += not ok
    note(f"{'OK   ' if ok else 'WRONG'} {build} {theme}: {name}. {detail}")
    if not ok:
        screencap(f"wrong-{build}-{theme}-{wrong}.png")
        if job == "clear":
            note("      " + " / ".join(connection()))


def case(name, steps, *args):
    """One case that can't be walked must not take the others with it."""
    try:
        steps(name, *args)
    except (SystemExit, Exception) as error:
        check(name, False, f"the check itself stopped: {error!r}")


def fresh():
    shell(f"am force-stop {APP}; {OPEN}")
    wait("^Search groceries$", 180)
    time.sleep(3)


def left():
    return APP not in shell("dumpsys window | grep -m1 mCurrentFocus", check=False)


def labels():
    return [n[0] for n in nodes()]


def has(pattern, seen):
    return any(re.search(pattern, label) for label in seen)


def seen():
    if left():
        return "the app is left"
    up = "keyboard up" if "mInputShown=true" in shell("dumpsys input_method", check=False) else "keyboard down"
    return f"{up}: " + " | ".join(labels()[:12])


def at_home():
    now = labels()
    return not left() and has("^Search for Milk$", now) and not has(f"^Clear search$|{TILE}|{LOADING}", now)


def results(_=None):
    tap("^Search for Milk$")
    wait(TILE, 120, gone=LOADING)


# Typing

def log():
    """What the search box logged since the last clear."""
    text = adb("logcat", "-d", "-s", "ReactNativeJS:V").decode(errors="replace")
    return " | ".join(line.split("[field] ")[1].strip(" '") for line in text.splitlines() if "[field] " in line)


def tap_box(hold=0):
    _, x, y, *_ = wait("^Search groceries$")
    shell(f"input swipe {x} {y} {x} {y} {hold}" if hold else f"input tap {x} {y}")
    keyboard()
    time.sleep(2)


def typed(name, word, pause):
    keys(word, pause)
    time.sleep(2)
    value, events = field(), log()
    check(name, value == word and "text" in events, f"the box holds {value!r}; {events}")


def empty_box(name, pause):
    fresh()
    shell("logcat -c")
    tap_box()
    typed(name, "milk", pause)


def over_word(name, pause, hold=0):
    fresh()
    results()
    shell("logcat -c")
    tap_box(hold)
    typed(name, "oil", pause)


def after_clear(name, pause):
    fresh()
    results()
    shell("logcat -c")
    tap("^Clear search$")
    keyboard()
    time.sleep(2)
    typed(name, "oil", pause)


def connection():
    """Which box the system thinks the keyboard writes to."""
    text = shell("dumpsys input_method", check=False)
    keep = r"mServedView=|mNextServedView=|mCurClient=|mBoundToMethod=|mInputStarted=|mInputConnection=|fallbackInputConnection|restarting=|mInputEditorInfo|initialSelStart|mStartInputConnection"
    return [line.strip()[:160] for line in text.splitlines() if re.search(keep, line)][:14]


def clear_and_type(name, pause):
    """The clear button without the keyboard: where the box doesn't get the focus, it is tapped."""
    fresh()
    results()
    shell("logcat -c")
    tap("^Clear search$")
    time.sleep(2)
    if "mInputShown=true" not in shell("dumpsys input_method", check=False):
        tap_box()
    typed(name, "oil", pause)


def clear_while_typing(name, pause):
    fresh()
    tap_box()
    keys("milk", 0.8)
    time.sleep(1)
    shell("logcat -c")
    tap("^Clear search$")
    time.sleep(1)
    typed(name, "oil", pause)


def after_back(name, pause):
    fresh()
    results()
    shell(BACK)
    wait("^Search for Milk$")
    time.sleep(1)
    shell("logcat -c")
    tap_box()
    typed(name, "oil", pause)


def clearing():
    """`watched` asks the system about the keyboard from the tap on, as the first run did. `quiet` waits."""
    for run in range(1, 5):
        for pace, pause in (("slow", 0.8), ("quick", 0.05)):
            case(f"clear button, watched, {pace}, {run}", after_clear, pause)
            if run < 4:
                case(f"clear button, quiet, {pace}, {run}", clear_and_type, pause)
    # The first run typed over a word before it.
    for run in (5, 6):
        case(f"oil over Milk, {run}", over_word, 0.8)
        case(f"clear button, watched, slow, {run}", after_clear, 0.8)


def tap_twice(name):
    """The box keeps the focus when Back closes the keyboard, so the second tap selects nothing."""
    fresh()
    results()
    tap_box()
    shell(BACK)
    time.sleep(2)
    shell("logcat -c")
    tap_box()
    keys("oil", 0.8)
    time.sleep(2)
    note(f"NOTE  {build} {theme}: {name}: the box holds {field()!r}; {log()}")


def typing():
    for pace, pause in (("slow", 0.8), ("quick", 0.05)):
        for run in (1, 2, 3):
            case(f"milk in an empty box, {pace}, {run}", empty_box, pause)
        for run in (1, 2, 3):
            case(f"oil over Milk, {pace}, {run}", over_word, pause)
        if build == "fix":
            for run in (1, 2, 3):
                case(f"oil after the clear button, {pace}, {run}", after_clear, pause)
    case("oil over Milk, finger held 300 ms", over_word, 0.8, 300)
    case("oil over Milk, box tapped, keyboard closed, box tapped again", tap_twice)


# Back

def focus_box():
    tap("^Search groceries$")
    keyboard()


def product():
    results()
    tap(TILE)
    wait("^Close product$")


def add_milk():
    product()
    tap(r"^Add .+ from ", scroll=2)
    tap(r"Add to cart from ")
    wait("^View cart, ")


def cart():
    """The cart case ran before, so the milk is in it already."""
    results()
    tap("^View cart, ")
    wait("^Close cart$")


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


def back(name, reach, *after):
    """After each press of Back: the pattern that must be on screen, HOME or LEFT."""
    fresh()
    reach()
    time.sleep(3)
    note(f"before Back on {name}: {seen()}")
    for press, want in enumerate(after, 1):
        shell(BACK)
        time.sleep(3)
        ok = left() if want == "LEFT" else at_home() if want == "HOME" else not left() and has(want, labels())
        check(f"Back {press} on {name}", ok, f"wanted {want}; {seen()}")


def back_while_loading(name, pause):
    fresh()
    started = time.time()
    results()
    normal = time.time() - started
    fresh()
    tap("^Search for Milk$")
    time.sleep(pause)
    shell(BACK)
    time.sleep(2)
    first = at_home()
    time.sleep(max(30, 2 * normal))
    check(name, first and at_home(), f"results normally took {normal:.0f} s; {seen()}")


def cart_and_recent(name):
    fresh()
    add_milk()
    before = next(label for label in labels() if label.startswith("View cart, "))
    shell(BACK)
    time.sleep(3)
    now = labels()
    check(name, at_home() and before in now, f"cart before {before!r}; {seen()}; all: {' | '.join(now)}")


def screens():
    LIST = "^Close store list$"
    if build == "base":
        case("results", lambda _: back("results", results, "HOME"))
        return
    case("the cart stays after Back", cart_and_recent)
    for name, reach, after in (
        ("home", lambda: None, ["LEFT"]),
        ("home with the keyboard open", focus_box, ["^Search groceries$"]),
        ("results", results, ["HOME", "LEFT"]),
        ("results with the keyboard open", lambda: (results(), focus_box()), ["^Clear search$", "HOME", "LEFT"]),
        ("product", product, [TILE, "HOME"]),
        ("cart", cart, [TILE, "HOME"]),
        ("the store list", stores, ["HOME", "LEFT"]),
        ("a store page", store_page, [LIST, "HOME"]),
        ("the map", picker, ["HOME"]),
        ("area search with the keyboard open", area_search, ["^Search for an area or city$"]),
    ):
        case(name, lambda _, name=name, reach=reach, after=after: back(name, reach, *after))
    for pause in (0.3, 1.5):
        case(f"Back {pause} s into a search: results stay away", back_while_loading, pause)


# Set-up. Each case is a first set-up from nothing, so what is ready is ready from this case.

STORES = {"blinkit.com": "Blinkit", "www.zepto.com": "Zepto", "www.swiggy.com": "Instamart",
          "www.bigbasket.com": "BigBasket", "www.amazon.in": "Amazon Now",
          "www.flipkart.com": "Flipkart Minutes", "www.jiomart.com": "JioMart"}
PENDING = "^Syncing locations"
normal = {}


def pages(since=0, until=float("inf")):
    """The store pages the app asked for: each store's paths, in order."""
    asked = {}
    for line in Path(out, "stores.log").read_text().splitlines():
        found = re.match(r"([\d.]+) (\S+) (\S+)$", line)
        if found and since <= float(found[1]) < until:
            asked.setdefault(STORES.get(found[2], found[2]), []).append(found[3])
    return asked


def told(asked):
    return ", ".join(f"{store} {len(paths)}" for store, paths in asked.items()) or "none"


def rows(whole=False):
    """The store list's words for each store. Only a scroll shows the last ones."""
    states = {}
    for step in range(7 if whole else 1):
        if len(states) == len(STORES):
            break
        if step:
            swipe()
        for label in labels():
            found = re.match(rf"({'|'.join(STORES.values())}), ([^.,]+)", label, re.I)
            if found:
                states[found[1]] = found[2]
    if whole:
        for _ in range(7):
            swipe(up=False)
    return states


def hold(what, host):
    urllib.request.urlopen(f"http://127.0.0.1:9089/{what}/{host}", timeout=5).read()


def new_setup():
    """From nothing to a running set-up, with the store list open."""
    shell(f"am force-stop {APP}; pm clear {APP}; setprop metro.host localhost; {OPEN}")
    tap("^Search for an area or city$", 300)
    type_text("Example")
    tap("Example Park · 500001")
    wait("Deliver to: Example Park 500001")
    began = time.time()
    tap("^Confirm location$")
    wait(PENDING, 60)
    return began


def some_ready():
    """Until one or two stores are ready and others still wait."""
    for _ in range(60):
        states = rows()
        ready = {store for store, state in states.items() if state == "Connected"}
        if ready:
            return ready
        time.sleep(0.5)
    fail("a ready store during the set-up")


def end(opened):
    """The set-up's end: seconds from `opened`, connected stores, words of each store."""
    if not has("^Close store list$", labels()):
        stores()
    limit = time.time() + 300
    while has(PENDING, labels()) and time.time() < limit:
        time.sleep(2)
    took = time.time() - opened
    if has(PENDING, labels()):
        fail("the set-up's end")
    text = next(label for label in labels() if re.search(r"of \d+ connected", label))
    count = int(re.search(r"of (\d+) connected stores", text)[1]) if "synced on" in text else int(re.match(r"\d+", text)[0])
    return took, count, rows(True)


def control(name):
    began = new_setup()
    took, count, states = end(began)
    normal.update(count=count, pages=pages(began))
    note(f"SETUP {name}: {count} of 7 connected after {took:.0f} s; pages: {told(normal['pages'])}; {states}")
    note(f"      {normal['pages']}")


def swipe_away():
    shell("input keyevent 3")
    time.sleep(1.5)
    shell("input keyevent 187")
    time.sleep(2)
    shell("input swipe 540 1200 540 100 150")
    time.sleep(1.5)
    pid = shell(f"pidof {APP}", check=False).strip()
    if pid:
        note(f"      process {pid} is still there after the swipe; ended by force")
        shell(f"am force-stop {APP}")
    shell("input keyevent 3")


def go(how):
    """Leaves the app, and returns once it is left."""
    if how in ("Leave", "Leave, then ended"):
        tap("^Close store list$")
        wait("^Search groceries$")
        shell(BACK)
        wait("(?i)^Leave$", 10)
        tap("(?i)^Leave$")
    elif how == "closed":
        swipe_away()
    else:
        shell("input keyevent 3")
    time.sleep(2)
    check(f"{how}: the app is left", left(), seen())
    if how == "Leave, then ended":
        shell(f"am kill {APP}")


def reopen(name):
    """Opens the app and touches nothing until it asks for a store page."""
    opened = time.time()
    shell(OPEN)
    while time.time() - opened < 90 and not pages(opened):
        time.sleep(1)
    first = f"first store page after {time.time() - opened:.0f} s" if pages(opened) else "no store page in 90 s"
    return opened, first


def interrupted(name, how, away):
    began = new_setup()
    ready = some_ready()
    leaving = time.time()
    go(how)
    time.sleep(away)
    before = pages(began, leaving)
    meanwhile = pages(leaving)
    opened, first = reopen(name)
    took, count, states = end(opened)
    after = pages(opened)
    note(f"SETUP {name}: ready before {sorted(ready)}; {first}; ended {took:.0f} s after opening; "
         f"{count} of 7 connected (undisturbed {normal.get('count')})")
    note(f"      pages before: {told(before)}; while leaving and away: {told(meanwhile)}; after: {told(after)}")
    note(f"      {states}")
    note(f"      paths after: {after}")
    again = ready & set(after)
    check(f"{name}: no ready store is loaded again", not again, f"loaded again: {sorted(again)}")
    if away < 10:
        whole = {store: len(paths) for store, paths in pages(began).items()}
        usual = {store: len(paths) for store, paths in normal.get("pages", {}).items()}
        check(f"{name}: nothing starts anew", whole == usual, f"pages {whole}, undisturbed {usual}")
    else:
        # A store that ended while the app was being left waits no more.
        waiting = set(normal.get("pages", STORES.values())) - ready - set(meanwhile) - set(before)
        cut = {store: len(after.get(store, [])) for store in {**before, **meanwhile} if store not in ready}
        note(f"      pages after opening, for each store asked before it and not yet ready: {cut}")
        check(f"{name}: every waiting store goes on by itself", waiting <= set(after) and bool(after), f"never asked: {sorted(waiting - set(after))}")
    check(f"{name}: as many stores as undisturbed", count >= normal.get("count", 0), f"{count} against {normal.get('count')}")


def closed_twice(name):
    hold("hold", "www.zepto.com")
    try:
        began = new_setup()
        ready = some_ready()
        go("closed")
        time.sleep(5)
        opened, first = reopen(name)
        while "Zepto" not in pages(opened) and time.time() - opened < 90:
            time.sleep(0.5)
        check(f"{name}: the cut-off store gets a new try", "Zepto" in pages(opened), f"{first}; pages: {told(pages(opened))}")
        go("closed")
        between = pages(opened)
    finally:
        hold("free", "www.zepto.com")
    time.sleep(5)
    opened, first = reopen(name)
    took, count, states = end(opened)
    after = pages(opened)
    note(f"SETUP {name}: ready before {sorted(ready)}; {first}; ended {took:.0f} s after the second opening; {count} of 7 connected; {states}")
    note(f"      pages between: {told(between)}; after the second opening: {told(after)}; paths {after}")
    check(f"{name}: that store is left alone", "Zepto" not in after and states.get("Zepto") == "Set location", f"pages {told(after)}; its words: {states.get('Zepto')}")
    rest = {"BigBasket", "Amazon Now", "Flipkart Minutes", "JioMart"} - set(between) - ready
    check(f"{name}: the others go on", rest <= set(after), f"never asked: {sorted(rest - set(after))}")


def start_setup():
    """A new set-up of every store, then home."""
    new_setup()
    tap("^Close store list$")
    time.sleep(1.5)


def question(name):
    start_setup()
    shell(BACK)
    time.sleep(2)
    now = labels()
    screencap(f"question-{theme}.png")
    check(name, all(has(f"(?i)^{x}$", now) for x in (QUESTION, "Stay", "Leave")), " | ".join(now))
    shell(BACK)
    time.sleep(2)
    check("Back on the open question stays", at_home(), seen())


def stay(name):
    start_setup()
    shell(BACK)
    wait("(?i)^Stay$", 10)
    tap("(?i)^Stay$")
    time.sleep(2)
    check(name, at_home(), seen())


def two_presses(name):
    start_setup()
    shell("input keyevent 4 4")
    time.sleep(2)
    asked = has(QUESTION, labels())
    if asked:
        shell(BACK)
        time.sleep(2)
    check(name, at_home(), f"question open after both presses: {asked}; {seen()}")


def setups():
    case("nobody leaves", control)
    case("Leave for 30 s", interrupted, "Leave", 30)
    case("Leave, then Android ends the app", interrupted, "Leave, then ended", 30)
    case("Back on home during a set-up asks", question)
    case("Stay stays", stay)
    case("two quick presses during a set-up", two_presses)


def home_button():
    case("nobody leaves", control)
    case("Home for 30 s", interrupted, "Home", 30)
    case("Home for 3 s", interrupted, "Home", 3)


def closing():
    case("nobody leaves", control)
    case("closed", interrupted, "closed", 5 + 5)
    case("closed twice", closed_twice)


def bar_text():
    """The bar's title: what stands beside the close button."""
    now = nodes()
    close = next((n for n in now if n[0] == "Close Zepto"), None)
    return next((n[0] for n in now if close and n[1] > close[1] and abs(n[2] - close[2]) < 200), None)


def paybar():
    def opened():
        shell(f"am force-stop {APP}; setprop metro.host localhost; {OPEN}")
        wait("^Close Zepto$", 300)

    def frame(name):
        opened()
        titles = []
        # The frame loads, changes its address and goes to a third host in the first seconds.
        for _ in range(8):
            titles.append(bar_text())
            time.sleep(1)
        server = Path(out, "..", "frames.txt").read_text()
        check(name, titles[-1] == "shop.localhost" and set(titles) <= {"shop.localhost", "Pay on Zepto"}
              and "third.localhost:9090 /frame-two?again" in server, f"titles {titles}; pages asked for: {server.split()}")

    def form(name, button, host, scale):
        shell(f"settings put system font_scale {scale}")
        opened()
        wait("shop.localhost")
        time.sleep(6)
        # The insides of web pages are left out of nodes(), so the button is found in the raw dump.
        shell("uiautomator dump /sdcard/ui.xml")
        xml = adb("exec-out", "cat /sdcard/ui.xml").decode(errors="replace")
        x1, y1, x2, y2 = map(int, re.search(rf'"{button}"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', xml).groups())
        shell(f"input tap {(x1 + x2) // 2} {(y1 + y2) // 2}")
        time.sleep(4)
        title = bar_text()
        screencap(f"bar-{host.split('.')[0]}-{scale}.png")
        check(name, title == host, f"title {title!r}; {seen()}")

    long = "sign-in.a-long-name-for-a-shop.pay-here.localhost"
    case("a frame from another host never names the bar", frame)
    case("a page reached by a sent form names its host", form, "Send form", "other.localhost", 1)
    case("a long host, normal text", form, "Send long form", long, 1)
    case("a long host, text at 2.0", form, "Send long form", long, 2)
    shell("settings put system font_scale 1")


def onboard():
    shell(f"am force-stop {APP}; pm clear {APP}; setprop metro.host localhost; {OPEN}")
    tap("^Search for an area or city$", 300)
    type_text("Example")
    tap("Example Park · 500001")
    wait("Deliver to: Example Park 500001")
    tap("^Confirm location$")
    wait("Location synced on", 240)
    tap("^Close store list$")
    wait("^Search groceries$")


shell(f"cmd uimode night {'yes' if theme == 'dark' else 'no'}")
if job in ("type", "clear", "screens"):
    onboard()
{"type": typing, "clear": clearing, "screens": screens, "setup": setups, "home": home_button, "closed": closing, "paybar": paybar}[job]()
note(f"{job} {build} {theme}: {wrong} wrong")
sys.exit(1 if wrong and build == "fix" else 0)
