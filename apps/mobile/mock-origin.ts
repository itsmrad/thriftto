export function mockOrigin() {
  if (typeof __DEV__ === "undefined" || !__DEV__) return;
  const origin = process.env.EXPO_PUBLIC_STORE_MOCK_ORIGIN;
  if (origin && /^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(origin)) return origin;
}

export const mock = mockOrigin();
