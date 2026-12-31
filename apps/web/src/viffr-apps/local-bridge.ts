const PROTOCOL = 'viffr-workspace-app-v1';
/** This function's source is injected into the opaque-origin iframe. It closes over nothing. */
function clientSDK() {
  const protocol = 'viffr-workspace-app-v1', pending = new Map(), listeners = new Set(); let sequence = 0;
  function request(method: string, params: unknown = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence, timeout = setTimeout(() => { pending.delete(id); reject(new Error('Viffr is not responding. Your inputs are still in the app.')); }, 30000);
      pending.set(id, { resolve, reject, timeout }); parent.postMessage({ protocol, id, method, params }, '*');
    });
  }
  window.addEventListener('message', event => {
    if (event.source !== parent || event.data?.protocol !== protocol) return;
    if (event.data.event === 'changed') { for (const listener of listeners) (listener as (value: unknown) => void)(event.data.value); return; }
    const item = pending.get(event.data.id); if (!item) return;
    clearTimeout(item.timeout); pending.delete(event.data.id);
    if (event.data.error) item.reject(Object.assign(new Error(event.data.error.message), { status: event.data.error.status }));
    else item.resolve(event.data.result);
  });
  Object.defineProperty(globalThis, 'viffr', { value: Object.freeze({
    getState: () => request('read'),
    setState: (state: unknown, expectedRevision: number, expectedDefinition?: string) => request('update', { state, expectedRevision, expectedDefinition }),
    patchState: (patch: unknown, expectedRevision: number, expectedDefinition?: string) => request('update', { patch, expectedRevision, expectedDefinition }),
    preview: (patch: unknown, expectedRevision: number, expectedDefinition?: string) => request('preview', { patch, expectedRevision, expectedDefinition }),
    saveAnalysis: (text: string, expectedRevision: number) => request('analysis', { text, expectedRevision }),
    subscribe: (listener: (value: unknown) => void) => { listeners.add(listener); return () => listeners.delete(listener); },
  }), writable: false });
}
export const LOCAL_APP_PROTOCOL = PROTOCOL;
/** A local app can run its UI, but cannot request network data or access Viffr's origin. */
export function localAppDocument(html: string) {
  const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"><script>(${clientSDK.toString()})();<\/script>\n${html.replace(/<!doctype[^>]*>/i,'')}`;
}
export function permittedLocalAppMessage(data: unknown): data is { protocol: string; id: number; method: 'read'|'update'|'preview'|'analysis'; params?: Record<string,unknown> } {
  if (!data || typeof data !== 'object') return false;
  const value = data as Record<string,unknown>;
  return value.protocol === PROTOCOL && Number.isSafeInteger(value.id) && (value.id as number) > 0 && ['read','update','preview','analysis'].includes(String(value.method))
    && (value.params === undefined || !!value.params && typeof value.params === 'object' && !Array.isArray(value.params));
}
