# 0002 One engine and one limiter for all store pages

**State:** the [limiter](../../apps/mobile/engine/limiter.ts) is built and tested. No screen uses it yet. The engine and the shared page host are being built.

**Problem.** Web pages are the most expensive thing the app does. Groceries, shopping, rides and food would each open their own pages, without knowing about the others, and could ask one site for too much at once.

**Choice.** Every store page asks one limiter for a place first. It allows 3 pages, and 4 during a ride search. It keeps one background page per site. After a refusal it pauses that site for 60 seconds, then 5 minutes, then 30 minutes, and remembers the pause after a restart. Each store is an adapter with its own reader; the engine doesn't know any store by name.

**Today.** Groceries use a smaller queue in [`search.ts`](../../apps/mobile/search.ts): two pages at a time plus one slow page for up to two minutes, a time limit per store, results shown as they come.

**Turned down**

- _One engine per kind of search._ Four places to fix every bug, and no common count of pages.
- _All stores at once._ It is quicker on a strong computer. On a phone the pages compete for memory, and a slow phone is where people need this to work.

**Cost.** Stores wait for their turn, so the last price comes later than it could. A shared part can break everything at once, so its tests make each source hang, fail and refuse in turn.

**We would change it if** measurements on real phones, including a cheap Android, showed that another page limit is faster and still steady. The limits are constants.
