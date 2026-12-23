"""Typing and Back on the emulator. Usage: check.py <out-dir> type|clear|screens|setup|paybar <build> light|dark

Every case is one line, OK or WRONG. Wrong lines of the repaired build fail the run; the other
builds are there to show the fault, so theirs do not.
"""
import re
import sys
import time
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


def progress():
    """How far the set-up is, read in the store list, which is left open."""
    if not has("^Close store list$", labels()):
        stores()
    return next((x for x in labels() if re.search("^(Syncing locations|Location synced on)", x)), "nothing")


def start_setup():
    """A new set-up of every store, then home."""
    fresh()
    stores()
    tap("^Sync location to all stores$")
    wait("^Syncing locations")
    tap("^Close store list$")
    time.sleep(1.5)


def finish(name, began):
    states = []
    while time.time() - began < 420:
        now = progress()
        if not states or states[-1].split(" s: ")[1] != now:
            states.append(f"{time.time() - began:.0f} s: {now}")
        if now.startswith("Location synced on"):
            break
        time.sleep(3)
    note(f"SETUP {build}: {name}: {'; '.join(states)}")
    return states[-1]


def setup_control(name):
    start_setup()
    began = time.time()
    finish(name, began)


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
    finish("after Stay", time.time())


def two_presses(name):
    start_setup()
    shell("input keyevent 4 4")
    time.sleep(2)
    asked = has(QUESTION, labels())
    if asked:
        shell(BACK)
        time.sleep(2)
    check(name, at_home(), f"question open after both presses: {asked}; {seen()}")


def leave(name, kill):
    start_setup()
    began = time.time()
    shell(BACK)
    if build != "base":
        wait("(?i)^Leave$", 10)
        tap("(?i)^Leave$")
    time.sleep(3)
    check(f"{name}: the app is left", left(), seen())
    pid = shell(f"pidof {APP}", check=False).strip()
    time.sleep(30)
    if kill:
        shell(f"am kill {APP}")
        time.sleep(2)
    away = shell(f"pidof {APP}", check=False).strip()
    shell(OPEN)
    wait("^Search groceries$|^Close store list$", 180)
    note(f"{name}: process {pid or 'none'} on leaving, {away or 'none'} before reopening; first {progress()}")
    last = finish(name, began)
    if not kill:
        check(f"{name}: the set-up finishes after reopening", "Location synced on" in last, last)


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


def setups():
    if build == "base":
        case("set-up, nobody leaves", setup_control)
        case("set-up, left for 30 s", leave, False)
        return
    case("Back on home during a set-up asks", question)
    case("Stay stays", stay)
    case("two quick presses during a set-up", two_presses)
    for run in (1, 2):
        case(f"set-up, nobody leaves, {run}", setup_control)
        case(f"set-up, Leave for 30 s, {run}", leave, False)
    case("set-up, Leave, then Android ends the app", leave, True)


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
if job != "paybar":
    onboard()
{"type": typing, "clear": clearing, "screens": screens, "setup": setups, "paybar": paybar}[job]()
note(f"{job} {build} {theme}: {wrong} wrong")
sys.exit(1 if wrong and build == "fix" else 0)
