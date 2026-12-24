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
# On a fresh machine two first openings at once clash over the settings file Expo's server creates (500), so one request creates it here.
get("http://127.0.0.1:8090/", {"expo-platform": "ios", "accept": "multipart/mixed,application/expo+json,application/json", "expo-expect-signature": 'sig, keyid="expo-root", alg="rsa-v1_5-sha256"'})
program = get(json.loads(text)["launchAsset"]["url"])
plain = re.sub(rb"\n//# (sourceMappingURL|debugId|sourceURL)=[^\n]*", b"", program)
got = hashlib.sha256(plain).hexdigest()
print(f"{variant}: program {len(program)} bytes, sha256 without its address lines {got}")
print("the very same program as behind the link:", got == wanted)
if variant == "user" and got != wanted.strip(): sys.exit("not the program behind the link")
if b'unique "key" prop' in program: sys.exit("a development program")
if (b"127.0.0.1:9089" in program) != (variant == "madeup"): sys.exit("made-up stores in the wrong program")
