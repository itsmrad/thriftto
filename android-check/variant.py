"""Test-only: patch the checkout on the runner for one build of the typing check.

Usage: variant.py fix|base|typing|now|later|alone
  fix    the repair as it is
  base   the app before the repair
  typing only the typing repair
  now    the next build
  later  the clear button gives the box the focus only once the empty box is drawn
  alone  the clear button leaves the focus alone
Every build logs what the search box does, so no screen has to be read while typing.
"""
import sys
from pathlib import Path

path = Path("apps/mobile/App.tsx")
source = path.read_text()


def swap(old, new):
    global source
    assert source.count(old) == 1, old
    source = source.replace(old, new)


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
build = sys.argv[1]
clear = '            change("");\n            input.current?.focus();\n'
if build == "later":
    swap(clear, '            change("");\n            requestAnimationFrame(() => setTimeout(() => input.current?.focus()));\n')
if build == "alone":
    swap(clear, '            change("");\n')
path.write_text(source)
