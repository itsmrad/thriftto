# 0008 Neon Postgres in Singapore, no Redis

**State:** the [price-sharing API](../http-api.md#price-sharing-api) and its [migrations](../../apps/api/migrations) are tested in CI on a throwaway Postgres 18 and tried on a Neon test branch. In production there is an empty Neon project without tables, no app or page uses the API, and nobody shares prices. The job that will delete old observations is tested too, but runs nowhere yet, so nothing is deleted.

**Problem.** Price history needs a database. This is a small project, and time spent on running a database is time not spent on the app.

**Choice.** Neon runs Postgres, in Singapore: Neon had no region in India when we chose, in December 2026. Our own API is the only way in. It signs in with [a login](../environment.md#database) that can add observations and can't read them back. Phones get a random key, and we store only its hash. Every database wait is short: the API answers from memory, with the answer's own time, or says it is unavailable.

No Redis. One API process can count requests in its own memory. The [upkeep job](../http-api.md#price-sharing-api) (daily prices, deleting observations after 30 days) is written for Neon's own schedule, every 6 hours. Daily limits are counted in Postgres. They don't yet keep the storage small enough: at the full limit 1 GB is full in under three months, and one sender can use up a day for everybody. Both must be solved before the API is hosted.

**Turned down**

- _Running Postgres ourselves._ Backups, upgrades and security fixes would be our job.
- _A job queue in Postgres._ It asks the database for work all the time, which keeps it awake for nothing.
- _Redis for limits and cache._ A second service to pay for and secure, to share numbers between processes we don't have.
- _Letting the app talk to the database._ Every rule about who may read what would sit in the app, where anyone can change it.

**Cost.** Singapore is further away than India. A sleeping database makes the first call slow. Request limits start again when the API restarts. Postgres can move to any other host with a normal copy; Neon's schedule, file storage and live updates can't, and would need replacing.

**We would change it if** the API ran as several processes (then limits need a shared place, and Redis or Postgres gets that job), if Neon opened a region in India, or if waiting for a sleeping database became noticeable.
