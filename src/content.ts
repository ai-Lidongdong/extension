const providerScriptFile = 'inpage.js';

function injectInpage() {
  const container = document.head || document.documentElement;
  const script = document.createElement('script');
  script.src = chrome.runtime.getURL(providerScriptFile);
  script.type = 'text/javascript';
  script.onload = () => script.remove();
  container.insertBefore(script, container.firstChild);
}

function isBridgeRequest(data: unknown): data is {
  target: 'extension';
  id: string;
  method: string;
  params?: unknown;
} {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  return (
    d.target === 'extension' &&
    typeof d.id === 'string' &&
    typeof d.method === 'string'
  );
}

window.addEventListener('message', async (event: MessageEvent) => {
  if (event.source !== window) return;
  if (!isBridgeRequest(event.data)) return;

  try {
    const result = await chrome.runtime.sendMessage({
      id: event.data.id,
      method: event.data.method,
      params: event.data.params,
      origin: event.origin,
    });

    window.postMessage({ target: 'inpage', id: event.data.id, result }, '*');
  } catch (err) {
    const message =
      err instanceof Error ? err.message : typeof err === 'string' ? err : '未知错误';
    window.postMessage(
      { target: 'inpage', id: event.data.id, error: { message } },
      '*',
    );
  }
});

chrome.runtime.onMessage.addListener((message: unknown) => {
  if (!message || typeof message !== 'object') return;
  const m = message as Record<string, unknown>;

  if (m.type === 'accountsChanged' && Array.isArray(m.accounts)) {
    window.postMessage(
      { target: 'inpage', event: 'accountsChanged', params: [m.accounts] },
      '*',
    );
  }

  if (m.type === 'chainChanged' && typeof m.chainId === 'string') {
    window.postMessage(
      { target: 'inpage', event: 'chainChanged', params: [m.chainId] },
      '*',
    );
  }
});

injectInpage();


