#!/bin/bash
# Every outside host named in the code of the app and its packages, one per line. The left-out ones
# are a name in a data format, a link in a text, and two words with a full stop between them.
git grep -hoE '\b([a-z0-9-]+\.)+(com|in|io|org|net|co|app|dev)\b' -- \
  'apps/mobile/*.ts' 'apps/mobile/*.tsx' packages/capture/src packages/core/src ':!apps/mobile/test' |
  sort -u | grep -vxE 'schema\.org|github\.com|sign\.in'
