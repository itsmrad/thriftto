"""Fetches the program as Expo Go does and compares it with the one behind the link (its address lines left out)."""
import hashlib, json, re, sys, time, urllib.request
variant, wanted = sys.argv[1:3]
def get(url, headers={}):
    return urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=240).read()
for left in range(90, -1, -1):
    try: text = get("http://127.0.0.1:8090/", {"expo-platform": "ios", "accept": "application/expo+json"}).decode(); break
    except OSError:
        if not left: raise
        time.sleep(1)
program = get(json.loads(text)["launchAsset"]["url"])
plain = re.sub(rb"\n//# (sourceMappingURL|debugId|sourceURL)=[^\n]*", b"", program)
got = hashlib.sha256(plain).hexdigest()
print(f"{variant}: program {len(program)} bytes, sha256 without its address lines {got}")
print("the very same program as behind the link:", got == wanted)
if b'unique "key" prop' in program: sys.exit("a development program")
if (b"127.0.0.1:9089" in program) != (variant == "madeup"): sys.exit("made-up stores in the wrong program")
