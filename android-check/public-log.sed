# Logs here are public: drop token lines and hide private addresses (the emulator's own 10.0.2.x stays).
/[Tt]oken/d
/adb.*pub(lic )?key|qemu\.adb\.pubkey/Id
s/\b(10\.0\.([013-9]|[0-9]{2,3})\.[0-9]+|10\.([1-9]|[0-9]{2,3})\.[0-9]+\.[0-9]+|192\.168\.[0-9]+\.[0-9]+|172\.(1[6-9]|2[0-9]|3[01])\.[0-9]+\.[0-9]+|169\.254\.[0-9]+\.[0-9]+|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.[0-9]+\.[0-9]+)\b/<address>/g
