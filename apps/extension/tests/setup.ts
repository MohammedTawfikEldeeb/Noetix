const defaultChromeMock = {
  storage: {
    local: {
      get: async (key: string | Record<string, unknown>) => typeof key === 'string' ? {} : key,
      set: async () => undefined,
      remove: async () => undefined,
      setAccessLevel: async () => undefined,
    },
  },
  permissions: { contains: async () => true, request: async () => true },
  identity: {
    getRedirectURL: () => 'https://test-extension.chromiumapp.org/',
    launchWebAuthFlow: (_options: unknown, callback: (url: string) => void) => callback('https://test-extension.chromiumapp.org/?code=oauth-code'),
  },
  runtime: { lastError: undefined },
};

(globalThis as any).chrome = defaultChromeMock;
