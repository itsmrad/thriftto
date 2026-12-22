import assert from "node:assert/strict";
import test from "node:test";
import { mockOrigin } from "../mock-origin.ts";

test("production ignores mock stores even with a configured loopback origin", () => {
  const env = process.env;
  const runtime = globalThis as typeof globalThis & { __DEV__?: boolean };
  env.EXPO_PUBLIC_STORE_MOCK_ORIGIN = "http://127.0.0.1:9089";
  runtime.__DEV__ = false;
  assert.equal(mockOrigin(), undefined);
  runtime.__DEV__ = true;
  assert.equal(mockOrigin(), env.EXPO_PUBLIC_STORE_MOCK_ORIGIN);
  env.EXPO_PUBLIC_STORE_MOCK_ORIGIN = "http://127.0.0.1:9089@evil.example";
  assert.equal(mockOrigin(), undefined);
  delete runtime.__DEV__;
  delete env.EXPO_PUBLIC_STORE_MOCK_ORIGIN;
});
