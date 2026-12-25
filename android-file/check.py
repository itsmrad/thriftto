"""Fails the run if the finished file is not what may be handed out.

Usage: python3 android-file/check.py <file.apk> <user|test> <app.json as it was in the source>
Needs aapt2 and apksigner in $BUILD_TOOLS.
"""

import json
import os
import re
import subprocess
import sys
import zipfile

apk, variant, app_json = sys.argv[1:4]
source = json.load(open(app_json))["expo"]
package = source["android"]["package"] + (".testbuild" if variant == "test" else "")
name = "thriftto test" if variant == "test" else source["name"]
problems = []


def tool(*args):
    return subprocess.run(
        [os.path.join(os.environ["BUILD_TOOLS"], args[0]), *args[1:]],
        check=True,
        capture_output=True,
        text=True,
    ).stdout


def shown(address):
    # This log is public: an address of the tailnet range is never printed whole.
    return "100.x.x.x" if address.startswith("100.") else address


octet = r"(?:25[0-5]|2[0-4]\d|1?\d?\d)"
private = re.compile(
    rf"(?<![\d.])(?:10\.{octet}|192\.168|172\.(?:1[6-9]|2\d|3[01])|169\.254|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))"
    rf"\.{octet}\.{octet}(?![\d.])|[a-z0-9-]+\.ts\.net\b|fd7a:115c:a1e0"
)
# In React Native's own Java code: its two names for "the computer that runs the emulator",
# and the example address in the message of a debug error.
react_native = {"10.0.2.2", "10.0.3.2", "10.0.1.1"}

with zipfile.ZipFile(apk) as archive:
    entries = archive.namelist()
    found = {}
    for entry in entries:
        data = archive.read(entry)
        for text in (
            data.decode("latin-1"),
            data.decode("utf-16-le", "ignore"),
            data[1:].decode("utf-16-le", "ignore"),
        ):
            for match in private.findall(text):
                if match in react_native and re.fullmatch(r"classes\d*\.dex", entry):
                    continue
                found.setdefault(entry, set()).add(shown(match))
    for entry, addresses in sorted(found.items()):
        problems.append(f"private address in {entry}: {sorted(addresses)}")

    bundle = archive.read("assets/index.android.bundle")

if bundle[:8] != bytes.fromhex("c61fbc03c103191f"):
    problems.append("the JavaScript is not Hermes bytecode of a release")
# Only React's development build has this warning.
if b'unique "key" prop' in bundle:
    problems.append("the JavaScript is a development bundle")
# A mock or pilot store is reached by its address. The one such address the app itself
# has is the default for sending prices, which a release refuses.
text = bundle.decode("latin-1").replace("http://127.0.0.1:3000/v2/observations", "")
# The hidden Rides screen allows a made-up server on this machine in development only. Compiled, that
# rule's two choices stand side by side as plain text; only that one spot is excused.
text = re.sub(r"http://127\.0\.0\.1(?=[^a-z]{1,8}https://localhost)", "", text)
for url in sorted(
    set(
        re.findall(
            r"https?://(?:127\.\d[\d.]*|10\.\d[\d.]*|192\.168\.[\d.]+|100\.\d[\d.]*)(?::\d+)?",
            text,
        )
    )
):
    problems.append(f"mock or local host in the JavaScript: {re.sub(r'100[.][0-9.]+', '100.x.x.x', url)}")
# The store switch's own top line. The hidden Rides screen has a "Test build:" text of its own.
if (b"check EXPO_PUBLIC_ONLY_STORES" in bundle) != (variant == "test"):
    problems.append("the test build's top line is in the wrong file")

# The web inspector is only a yes or no in the compiled file, so the source it was built from is asked.
dev_only = 'webviewDebuggingEnabled: typeof __DEV__ !== "undefined" && __DEV__,'
uses = subprocess.run(
    ["git", "grep", "--untracked", "-h", "webviewDebuggingEnabled", "--", "apps/mobile", ":!apps/mobile/test"],
    capture_output=True,
    text=True,
).stdout.split("\n")
uses = {line.strip() for line in uses} - {"", "webviewDebuggingEnabled?: boolean;"}
if variant == "user" and uses != {dev_only}:
    problems.append(f"the web inspector is on, or can't be read from the source: {sorted(uses)}")

abis = {entry.split("/")[1] for entry in entries if entry.startswith("lib/")}
if abis != {"arm64-v8a", "x86_64"}:
    problems.append(f"processor types: {sorted(abis)}")

badging = tool("aapt2", "dump", "badging", apk)
info = dict(
    re.findall(r"\b(name|versionCode|versionName)='([^']*)'", badging.splitlines()[0])
)
label = re.search(r"^application-label:'([^']*)'", badging, re.M).group(1)
if info["name"] != package or label != name:
    problems.append(f"wrong app: {info['name']} '{label}'")
if "application-debuggable" in badging:
    problems.append("the file is debuggable")

permissions = sorted(
    set(re.findall(r"^uses-permission(?:-sdk-23)?: name='([^']*)'", badging, re.M))
)
# What app.json asks for, itself or through expo-location, expo-haptics and
# expo-secure-store, and what Android adds to every app of this kind.
asked = set(source["android"].get("permissions", [])) | {
    f"android.permission.{p}"
    for p in (
        "INTERNET",
        "ACCESS_NETWORK_STATE",
        "ACCESS_COARSE_LOCATION",
        "VIBRATE",
        "USE_BIOMETRIC",
        "USE_FINGERPRINT",
    )
} | {f"{package}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"}
for permission in permissions:
    if permission in source["android"].get("blockedPermissions", []):
        problems.append(f"blocked permission: {permission}")
    elif permission not in asked:
        problems.append(f"permission app.json does not ask for: {permission}")

manifest = tool("aapt2", "dump", "xmltree", "--file", "AndroidManifest.xml", apk)
for attribute in ("usesCleartextTraffic", "allowBackup"):
    if not re.search(rf"{attribute}\([^)]*\)=false", manifest):
        problems.append(f"{attribute} is not false")
if "networkSecurityConfig" in manifest:
    problems.append("the file has a network exception")

certificate = tool("apksigner", "verify", "--print-certs", apk)
if "Android Debug" in certificate:
    problems.append("signed with the public debug key")

print(f"package {info['name']}  version {info['versionName']} ({info['versionCode']})  label {label}")
print("permissions:", *permissions, sep="\n  ")
if problems:
    sys.exit("NOT handed out:\n  " + "\n  ".join(problems))
print("all checks passed")
