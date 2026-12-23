"""Build-time edits, on the runner only. Usage: python3 android-file/prepare.py release | test <store>"""

import json
import re
import sys
from pathlib import Path


def replace_once(path, pattern, new):
    text = path.read_text()
    text, found = re.subn(pattern, new, text)
    if found != 1:
        sys.exit(f"{path}: expected one match, got {found}")
    path.write_text(text)


if sys.argv[1] == "release":
    # A literal that only a preview build can use. A release has no preview profile, so
    # "false" is what the expression is worth there anyway.
    path = Path("apps/mobile/transport.ts")
    literal = r'url\.origin === "http://100\.[0-9.]+:[0-9]+"'
    if re.search(literal, path.read_text()):
        replace_once(path, literal, "false")
    # Expo's Android template asks for these; app.json neither asks for them nor needs them.
    path = Path("apps/mobile/app.json")
    config = json.loads(path.read_text())
    blocked = config["expo"]["android"].setdefault("blockedPermissions", [])
    for name in (
        "SYSTEM_ALERT_WINDOW",
        "READ_EXTERNAL_STORAGE",
        "WRITE_EXTERNAL_STORAGE",
    ):
        if f"android.permission.{name}" not in blocked:
            blocked.append(f"android.permission.{name}")
    path.write_text(json.dumps(config, indent=2) + "\n")
elif sys.argv[1] == "test":
    # The store switch, on in a release too, with the chosen name fixed in the code.
    store = sys.argv[2]
    if not re.fullmatch(r"[a-z,-]+", store):
        sys.exit("bad store name")
    replace_once(
        Path("apps/mobile/only-stores.ts"),
        r'typeof __DEV__ !== "undefined" && __DEV__\s*\?\s*process\.env\.EXPO_PUBLIC_ONLY_STORES\s*:\s*undefined',
        f'process.env.EXPO_PUBLIC_ONLY_STORES ?? "{store}"',
    )
    path = Path("apps/mobile/app.json")
    config = json.loads(path.read_text())
    config["expo"]["name"] = "thriftto rehearsal"
    config["expo"]["scheme"] = "thrifttotest"
    config["expo"]["android"]["package"] += ".testbuild.rehearsal"
    path.write_text(json.dumps(config, indent=2) + "\n")
else:
    sys.exit("unknown step")
