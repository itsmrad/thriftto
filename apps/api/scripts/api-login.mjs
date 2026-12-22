// Gives the API's database role a new password and prints the setting for it.
import { randomBytes } from "node:crypto";
import pg from "pg";

const { DATABASE_URL, DATABASE_URL_UNPOOLED } = process.env;
const password = randomBytes(24).toString("hex");
const owner = new pg.Client({ connectionString: DATABASE_URL_UNPOOLED });
await owner.connect();
await owner.query(`ALTER ROLE thriftto_api LOGIN PASSWORD '${password}'`);
await owner.end();

const url = new URL(DATABASE_URL);
url.username = "thriftto_api";
url.password = password;
url.search = "?sslmode=verify-full";
console.log(`THRIFTTO_DATABASE_URL=${url.href}`);
