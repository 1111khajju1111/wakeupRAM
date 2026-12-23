/** SecureStorePlugin.kt for tests that run as Android: keeps values in memory. */
const values = new Map<string, string>();
export const fakeSecureStore = {
  get: async ({ key }: { key: string }) => ({ value: values.get(key) ?? null }),
  set: async ({ key, value }: { key: string; value: string }) => void values.set(key, value),
  remove: async ({ key }: { key: string }) => void values.delete(key),
};
