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
  runtime: { lastError: undefined },
};

(globalThis as any).chrome = defaultChromeMock;
