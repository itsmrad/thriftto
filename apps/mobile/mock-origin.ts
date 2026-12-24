export function mockOrigin() {
  if (typeof __DEV__ === "undefined" || !__DEV__) return;
  const origin = process.env.EXPO_PUBLIC_STORE_MOCK_ORIGIN;
  if (origin && /^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(origin)) return origin;
}

/** TEST BRANCH: without the made-up server the app doesn't start, so it can open no real store. */
function stop(): never {
  throw new Error("TEST BRANCH: EXPO_PUBLIC_STORE_MOCK_ORIGIN is not set");
}
export const mock = mockOrigin() ?? stop();
