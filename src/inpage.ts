type BridgeRequest = {
  target: 'extension';
  id: string;
  method: string;
  params?: unknown;
};

type BridgeResponse = {
  target: 'inpage';
  id: string;
  result?: unknown;
  error?: { message?: string };
};

type ProviderEvent =
  | { target: 'inpage'; event: 'accountsChanged'; params: [string[]] }
  | { target: 'inpage'; event: 'chainChanged'; params: [string] };

function isBridgeResponse(data: unknown): data is BridgeResponse {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  return d.target === 'inpage' && typeof d.id === 'string';
}

function isProviderEvent(data: unknown): data is ProviderEvent {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  return (
    d.target === 'inpage' &&
    (d.event === 'accountsChanged' || d.event === 'chainChanged') &&
    Array.isArray(d.params)
  );
}

function newId() {
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
}

class EthereumProvider {
  private listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  async request(args: { method: string; params?: unknown }): Promise<unknown> {
    const id = newId();
    const payload: BridgeRequest = {
      target: 'extension',
      id,
      method: args.method,
      params: args.params,
    };

    return await new Promise((resolve, reject) => {
      const handler = (event: MessageEvent) => {
        if (event.source !== window) return;
        if (!isBridgeResponse(event.data)) return;
        if (event.data.id !== id) return;

        window.removeEventListener('message', handler);
        if (event.data.error) {
          reject(new Error(event.data.error.message || 'Request failed'));
          return;
        }
        resolve(event.data.result);
      };

      window.addEventListener('message', handler);
      window.postMessage(payload, '*');
    });
  }

  on(event: string, callback: (...args: unknown[]) => void) {
    const set = this.listeners.get(event) ?? new Set();
    set.add(callback);
    this.listeners.set(event, set);
    return this;
  }

  removeListener(event: string, callback: (...args: unknown[]) => void) {
    const set = this.listeners.get(event);
    if (!set) return this;
    set.delete(callback);
    if (set.size === 0) this.listeners.delete(event);
    return this;
  }

  emit(event: string, ...args: unknown[]) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const cb of [...set]) cb(...args);
  }
}

const provider = new EthereumProvider();

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window) return;
  if (!isProviderEvent(event.data)) return;
  provider.emit(event.data.event, ...event.data.params);
});

Object.defineProperty(window, 'ethereum', {
  value: provider,
  writable: false,
  configurable: false,
});


