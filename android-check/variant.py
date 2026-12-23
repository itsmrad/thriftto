"""Test-only: patch the checkout on the runner for one build of the typing check.

Usage: variant.py as-is|main|no-select|no-focus-state
Every build logs what the search box does, so no screen has to be read while typing.
"""
import sys
from pathlib import Path

variant = sys.argv[1]
path = Path("apps/mobile/App.tsx")
source = path.read_text()


def swap(old, new):
    global source
    assert source.count(old) == 1, old
    source = source.replace(old, new)


if variant == "no-select":
    swap("        selectTextOnFocus\n", "")
if variant == "no-focus-state":
    swap("          setFocused(true);\n          browse(true);\n", "")
swap(
    "        onChangeText={change}\n        onFocus={() => {\n",
    "        onSelectionChange={(event) => {\n"
    "          const { start, end } = event.nativeEvent.selection;\n"
    "          console.log(`[field] selected ${start}-${end}`);\n"
    "        }}\n"
    "        onChangeText={(text) => {\n"
    "          console.log(`[field] text ${JSON.stringify(text)}`);\n"
    "          change(text);\n"
    "        }}\n"
    "        onFocus={() => {\n"
    '          console.log("[field] focus");\n',
)
path.write_text(source)
