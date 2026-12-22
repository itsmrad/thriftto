# 0009 Anonymous usage data with an off switch

**State:** decided, not built. The app sends no usage data today.

**Problem.** We can't see which stores fail on real phones, or which steps are slow, without some signal from them. Shopping data is personal, so the signal has to be small.

**Choice.** The app will send a short, fixed list of events: screen, action, result per store, duration, app version, class of phone, error code. They will carry a random id made on the phone, with no name and no account. A switch in the settings will stop the sending and delete the id. Events will go to our own API, which refuses anything not on the list and only then passes them on to PostHog in the EU.

Never in an event: search words, prices, lists, PIN codes, addresses, places.

**Turned down**

- _An analytics kit inside the app._ It decides for itself what to collect, and a new version can collect more.
- _Recording screens._ Store pages, addresses and carts would be in the recordings.
- _No data at all._ Then the first report of a broken store is a user who left.

**Cost.** We answer fewer questions, because the list is short. Our API has to run before the first event arrives. A random id still links one phone's events with each other, so it is anonymous only as long as nothing personal is ever added.

**We would change it if** the list turned out to need something personal. Then we drop the question, not the rule.
