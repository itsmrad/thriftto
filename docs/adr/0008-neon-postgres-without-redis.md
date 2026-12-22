# 0008 Neon Postgres in Singapore, no Redis

**State:** the [price-sharing API](../http-api.md#price-sharing-api) and its [first migration](../../apps/api/migrations/0001_shared-prices.sql) are tested in CI on a throwaway Postgres 18 and tried on a Neon test branch. Nothing is set up in production, no app or page uses it, and nobody shares prices. Nothing deletes old observations yet.

**Problem.** Price history needs a database. This is a small project, and time spent on running a database is time not spent on the app.

**Choice.** Neon runs Postgres, in Singapore: Neon had no region in India when we chose, in December 2026. Our own API is the only way in. It signs in with [a login](../environment.md#database) that can add observations and can't read them back. Phones get a random key, and we store only its hash. Every database wait is short: the API answers from memory, with the answer's own time, or says it is unavailable.

No Redis. One API process can count requests in its own memory. Timed work (daily prices, deleting observations after 30 days) is planned on Neon's own schedule.

**Turned down**

- *Running Postgres ourselves.* Backups, upgrades and security fixes would be our job.
- *A job queue in Postgres.* It asks the database for work all the time, which keeps it awake for nothing.
- *Redis for limits and cache.* A second service to pay for and secure, to share numbers between processes we don't have.
- *Letting the app talk to the database.* Every rule about who may read what would sit in the app, where anyone can change it.

**Cost.** Singapore is further away than India. A sleeping database makes the first call slow. Request limits start again when the API restarts. Postgres can move to any other host with a normal copy; Neon's schedule, file storage and live updates can't, and would need replacing.

**We would change it if** the API ran as several processes (then limits need a shared place, and Redis or Postgres gets that job), if Neon opened a region in India, or if waiting for a sleeping database became noticeable.
