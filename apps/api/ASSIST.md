# Grocery assistant

`POST /v2/assist` uses the API's loopback-only JSON boundary (8 KiB).
Set `ANTHROPIC_API_KEY` **only on the API**. The mobile client derives
`/v2/assist` from `EXPO_PUBLIC_PRICES_ENDPOINT` and checks `{"task":"status"}`
without generating tokens. Missing credentials return 503 `assistant unavailable`;
local list parsing and comparisons still work.

| Request                                                                                                                          | Response                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `{"task":"basket","query":"doodh for two days"}`                                                                                 | `{"intents":[{"query":"milk","packHint":"500 ml","qty":2}]}`                                                        |
| `{"task":"match","offers":[{"title":"Amul Taaza Milk","pack":"500ml"},{"title":"Amul Taaza Homogenised Milk","pack":"500 ml"}]}` | `{"same":true}` or `{"same":false}`                                                                                 |
| `{"task":"savings","totalPaise":24900,"savingsPaise":3000,"orders":2}`                                                           | `{"sentence":"Save ₹30 on items and estimated fees with 2 orders for an estimated ₹249. Other charges not known."}` |

Inputs and outputs are strict. Spend and request counts are the only persisted
assistant data. Never paste personal details. The matcher sends only product
descriptions, not URLs or store sessions. The model chooses the emphasis of the
savings sentence; all numbers are rendered from the optimizer's inputs.
Only the status probe runs automatically. Each model action requires an
explicit tap, with consent requested before first use in the session.
The client and API reject incompatible descriptions before matching, and
users review both titles and packs before combining prices.

For auto-adjust, send `task: "savings"` with `single` (cheapest complete
`{provider, totalPaise}` or `null`) and `split` (one to three orders with
`provider`, up to three product names in `items`, `more` for remaining lines,
`itemsPaise`, `feesPaise`, and `freeDelivery`). Product names stay out of
the model prompt. The server renders the assignments and calculates the
difference against the single-store estimate, not the current cart.
Stores have charges we don't know, so every comparison says it covers items and
estimated fees, followed by "Other charges not known."

## Production deployment

Set `EXPO_PUBLIC_PRICES_ENDPOINT` to the trusted HTTPS origin in the production
EAS environment; without it API prices and AI are disabled. Terminate TLS at an
authenticated gateway, proxy only the required routes to the loopback listener
with its local Host, and keep browser origin validation intact. Do not expose
ingest without separate authorization. Redact request bodies, query strings
(including web PIN and search text) and install headers from logs.

Mobile sends a random UUIDv4 in `X-Thriftto-Install` after consent, separate
from the ephemeral status-probe ID. The server uses the ID only for in-memory
rate limiting; older clients without it share the socket IP limit. Client IDs
can be reset or forged: enforce a shared per-authenticated-user or attested-device
quota at the gateway, plus an aggregate abuse limit. Do not rely on proxy IPs
or treat the header as authentication. Share the persistent budget ledger below.

## Limits

- 20 requests/installation/minute per process, 10 seconds per model call, no retries, at most
  300 output tokens for lists and 96 otherwise. Requests are limited to a
  400-character query, two short product descriptions, or a bounded plan.
- `THRIFTTO_AI_DAILY_REQUESTS`: 200 model calls by default, resets at UTC midnight.
- `THRIFTTO_AI_BUDGET_USD`: lifetime maximum $9.99; may be lowered. At 90%,
  only basket parsing can use the remaining budget. Unfunded requests return
  503 `assistant budget reached`.
- Keep `THRIFTTO_DATA_DIR` (default `apps/api/data`) persistent and shared by
  all API processes using the same budget. `assist.sqlite` reserves 8,192
  input tokens including schema overhead plus the output cap before each
  call. It reconciles reported usage in tenths of a microdollar; a crash or
  missing usage retains the reservation. Do not delete or rotate this file.
  This does not meter unrelated uses of the provider key.
- `THRIFTTO_AI_MODEL`: `claude-haiku-5-5` ($0.10 input / $0.50 output per
  million tokens) or `claude-haiku-4-5` / `claude-haiku-4-5-20251001`
  ($1 / $5). Unpriced models fail closed. Check
  [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing)
  before changing models or rates.
