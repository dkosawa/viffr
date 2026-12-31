import type { DeviceFeedback } from '../../../packages/contracts/index.ts';

/** The device this browser is approved as. All devices belong to the same person. */
export interface Account { id: string; name: string; tag: string; admin: boolean; scope: 'all' | 'created' | 'selected'; workspaces: string[]; approval: boolean; feedback?: DeviceFeedback }
export let account: Account | undefined;
/** Whether this device's dashboard shows a workspace. A display preference, not access control. */
export function showsWorkspace(id: string) {
  return !account || account.admin || account.scope === 'all' || account.workspaces.includes(id);
}
/** Records that this device created a workspace, for devices that show only their own. */
export async function claimWorkspace(id: string) {
  if (!account || account.admin || account.scope !== 'created') return;
  try { account = { ...account, ...(await auth('claim', { workspaceId: id })) }; } catch { /* Shown again after the next login. */ }
}
export async function auth(action: string, input?: object) {
  const response = await fetch('/api/auth/' + action, {
    method: input ? 'POST' : 'GET', headers: { 'x-workspace-client': '1', 'content-type': 'application/json' },
    body: JSON.stringify(input), signal: AbortSignal.timeout(10000), keepalive: action === 'feedback',
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error ?? 'Could not reach Viffr.'), { status: response.status });
  return result;
}

/** A remembered device can outlive its session, including across host restarts. */
export async function restoreDevice() {
  const current = await auth('status');
  if (current.tag || current.setup || current.waiting) return current;
  try {
    await auth('login', {});
  } catch (error) {
    if (!(error instanceof Error && 'status' in error)) throw error;
    // An unnamed request only needs a device name if the host doesn't recognize this browser.
    if (error.status === 400) return current;
    // Another tab may have restored the shared session while this one was starting.
    if (error.status === 403) {
      const latest = await auth('status');
      if (latest.tag) return latest;
    }
    throw error;
  }
  const restored = await auth('status');
  if (!restored.tag) throw new Error('Could not restore this device. Check that cookies are enabled.');
  return restored;
}

export function enterAccount(current: Account) {
  account = current;
  const original = window.fetch.bind(window);
  // A stale tab must never submit work under a different device session.
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return original(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('x-viffr-session', current.tag);
    const response = await original(input, { ...init, headers });
    if (response.status === 401 && response.headers.has('x-viffr-expired')) location.replace('/');
    return response;
  };
  const check = async () => {
    try { if ((await auth('status')).tag !== current.tag) location.replace('/'); } catch { /* Retry after reconnect. */ }
  };
  window.addEventListener('pageshow', () => void check());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void check(); });
  if ('BroadcastChannel' in window) {
    const updates = new BroadcastChannel('viffr-accounts');
    updates.onmessage = () => void check();
  }
}
export function refreshLogin() {
  if ('BroadcastChannel' in window) {
    const updates = new BroadcastChannel('viffr-accounts');
    updates.postMessage('refresh'); updates.close();
  }
  location.replace('/');
}

// Every device is the same person, so drafts and preferences keep their original keys.
function storage(kind: 'localStorage' | 'sessionStorage') {
  const prefix = () => '';
  const keys = () => Object.keys(globalThis[kind]).filter(k => prefix() ? k.startsWith(prefix()) : !k.startsWith('viffr.member.'));
  return {
    getItem: (key: string) => globalThis[kind].getItem(prefix() + key),
    setItem: (key: string, value: string) => globalThis[kind].setItem(prefix() + key, value),
    removeItem: (key: string) => globalThis[kind].removeItem(prefix() + key),
    get length() { return keys().length; },
    key: (i: number) => keys()[i]?.slice(prefix().length) ?? null,
  };
}
export const localStorage = storage('localStorage');
export const sessionStorage = storage('sessionStorage');
