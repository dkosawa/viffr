import { randomBytes, randomInt, createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { readJson, writeJson } from '../json-storage.ts';
import { body } from '../transport.ts';
import { autoApprovalActive, autoApprovalChoices, autoApprovalSetting } from '../../../packages/sessions/index.ts';
import type { AutoApproval } from '../../../packages/sessions/index.ts';
import { feedbackKeys, type DeviceFeedback } from '../../../packages/contracts/index.ts';

/**
 * Every device belongs to the same person and uses the same Viffr, folders and AI sign-ins.
 * A device's workspace scope only decides what its dashboard shows; it is not a security boundary.
 */
export type Scope = 'all' | 'created' | 'selected';
const scopes: readonly Scope[] = ['all', 'created', 'selected'];
export interface Device {
  id: string; name: string; key: string;
  /** Another Viffr host that opens this one's workspaces. It never manages devices. Omitted for browsers. */
  kind?: 'host';
  /** Admins have full rights: every workspace, no approval gate, and device management. */
  admin?: boolean;
  scope: Scope;
  /** Workspaces chosen for a "selected" device. */
  workspaces?: string[];
  /** Workspaces this device created. */
  created?: string[];
  /** Typed lines wait for an admin's approval. */
  approval?: boolean;
  autoApprove?: AutoApproval;
  feedback?: DeviceFeedback;
  /** A disabled device cannot log in until an admin enables it again. */
  disabled?: boolean;
  approvedAt?: number; lastSeen?: number; lastVia?: 'local' | 'tailscale'; browser?: string;
}
interface Registry { version: 2; devices: Device[] }
/** Text a gated device typed into a terminal. Nothing reaches the terminal until an admin approves it. */
export interface Request { id: string; device: string; terminalId: string; workspaceId: string; text: string; at: number }
export type Deliver = (request: Request) => Promise<void>;
interface Session { id: string; tag: string; remote: boolean; sockets: Set<Duplex>; timer: NodeJS.Timeout }
const lifetime = 12 * 60 * 60 * 1000;
const random = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const remote = (req: IncomingMessage) => req.headers['x-viffr-access'] === 'tailscale';
const validName = /^[^\x00-\x1f]{1,40}$/;
const workspaceId = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
/** A short, readable browser description from the user agent, e.g. "Safari on iPhone". */
export function browserName(agent = '') {
  const os = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Android/.test(agent) ? 'Android'
    : /Windows/.test(agent) ? 'Windows' : /Mac OS X|Macintosh/.test(agent) ? 'Mac' : /Linux/.test(agent) ? 'Linux' : '';
  const app = /Electron|Viffr/i.test(agent) ? 'Viffr app' : /Edg\//.test(agent) ? 'Edge' : /CriOS|Chrome\//.test(agent) ? 'Chrome'
    : /FxiOS|Firefox\//.test(agent) ? 'Firefox' : /Safari\//.test(agent) ? 'Safari' : 'Browser';
  return os ? `${app} on ${os}` : app;
}
function cookie(req: IncomingMessage, name: string, value?: string, age?: number) {
  const prefix = (remote(req) ? '__Host-viffr-' : 'viffr-local-') + name + '=';
  if (value !== undefined) return prefix + value + '; Path=/; HttpOnly; SameSite=Strict' +
    (remote(req) ? '; Secure' : '') + (age === undefined ? '' : '; Max-Age=' + age);
  return req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith(prefix))?.slice(prefix.length) ?? '';
}
/** Registry key for another Viffr host's credential. Only its digest is stored, in a namespace browsers cannot use.
 * Like a browser's, an approval covers one route: through Tailscale, or on this computer through SSH. */
function hostKey(req: IncomingMessage) {
  const secret = req.headers['x-viffr-host-key'];
  return typeof secret === 'string' && /^[\w-]{43}$/.test(secret) ? digest((remote(req) ? 'private-host:' : 'host:') + secret) : undefined;
}
function reply(res: ServerResponse, status: number, data: object) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(data));
}
/** Builds before devices stored people, each with several approved browser keys. */
function migrate(value: unknown): Registry {
  const old = value as { version?: number; users?: { id: string; name: string; devices: string[] }[] };
  if (old?.version !== 1 || !Array.isArray(old.users)) return value as Registry;
  const devices: Device[] = [];
  for (const user of old.users) user.devices.forEach((key, i) => {
    const owner = user.id === 'owner';
    devices.push({ id: randomBytes(6).toString('hex'), key, name: user.devices.length > 1 ? `${user.name} ${i + 1}` : user.name,
      scope: owner ? 'all' : 'created', ...(owner && i === 0 ? { admin: true } : {}) });
  });
  return { version: 2, devices };
}

export class BrowserAccounts {
  private file: string;
  private registry: Registry;
  private pending = new Map<string, { name: string; key: string; kind?: 'host'; expires: number }>();
  private hostSockets = new Map<string, Set<Duplex>>();
  private sessions = new Map<string, Session>();
  private requests: Request[] = [];
  private deliver?: Deliver;
  private now: () => number;
  constructor(file: string, options: { deliver?: Deliver; now?: () => number } = {}) {
    this.file = file;
    this.deliver = options.deliver;
    this.now = options.now ?? Date.now;
    const registry = migrate(readJson(file) ?? { version: 2, devices: [] });
    const devices = registry.devices;
    if (registry.version !== 2 || !Array.isArray(devices)
      || devices.some(d => !validName.test(d.name) || !/^[a-f0-9]{64}$/.test(d.key) || !scopes.includes(d.scope))
      || new Set(devices.map(d => d.id)).size !== devices.length || new Set(devices.map(d => d.key)).size !== devices.length
      || devices.some(d => d.kind !== undefined && (d.kind !== 'host' || d.admin))
      || (devices.length && !devices.some(d => d.admin))) throw new Error('Invalid Viffr devices file.');
    this.registry = registry;
    if ((readJson(file) as { version?: number } | null)?.version === 1) writeJson(file, registry);
  }
  device(id: string) { return this.registry.devices.find(d => d.id === id); }
  admin(id: string) { return !!this.device(id)?.admin; }
  /** True while this device's terminal input must wait for an admin. */
  gated(id: string) {
    const device = this.device(id);
    return !!device && !device.admin && !!device.approval && !autoApprovalActive(device.autoApprove, this.now());
  }
  request(id: string, input: Omit<Request, 'id' | 'device' | 'at'>) {
    if (this.requests.filter(r => r.device === id).length >= 50) return false;
    this.requests.push({ ...input, id: random(), device: id, at: this.now() });
    return true;
  }
  session(req: IncomingMessage) {
    const session = this.sessions.get(cookie(req, 'session'));
    const device = session && this.device(session.id);
    return session && device && !device.disabled && session.remote === remote(req) ? session : undefined;
  }
  /** An approved Viffr host, identified by its own key on every request instead of a browser session. */
  linkedHost(req: IncomingMessage) {
    const key = hostKey(req);
    const device = key && this.registry.devices.find(d => d.kind === 'host' && d.key === key);
    return device && !device.disabled ? device : undefined;
  }
  /** Keeps a linked host's terminal stream so disabling or removing that host closes it. */
  trackHost(id: string, socket: Duplex) {
    const sockets = this.hostSockets.get(id) ?? new Set();
    this.hostSockets.set(id, sockets.add(socket));
    socket.once('close', () => sockets.delete(socket));
  }
  /** Returns the code an admin enters to approve this key, or undefined when too many are waiting. */
  private requestCode(name: string, key: string, kind?: 'host') {
    for (const [code, item] of this.pending) {
      if (item.expires <= this.now()) this.pending.delete(code);
      else if (item.key === key) { item.name = name; return code; }
    }
    if (this.pending.size >= 128) return undefined;
    let code: string;
    do { code = String(randomInt(10000000, 100000000)); } while (this.pending.has(code));
    this.pending.set(code, { name, key, kind, expires: this.now() + 600000 });
    return code;
  }
  /** Another host asks for access. It repeats this request until an admin approves the code it shows. */
  private async requestHost(req: IncomingMessage, res: ServerResponse) {
    const fail = (status: number, error: string) => reply(res, status, { error });
    const key = hostKey(req);
    // Hosts are not browsers: a web page's request always carries an Origin here.
    // The private gateway has already required its own exact Origin from everyone.
    if (req.method !== 'POST' || !key || (req.headers.origin && !remote(req))) return fail(403, 'Invalid host request.');
    const input = await body(req, 65536);
    if (!this.registry.devices.length) return fail(403, 'First open Viffr on that computer and set up its first device.');
    const device = this.registry.devices.find(d => d.key === key);
    if (device) return device.disabled ? fail(403, 'An admin on that computer has disabled this connection.') : reply(res, 200, { approved: true });
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!validName.test(name)) return fail(400, 'Use a computer name of 1–40 characters.');
    const code = this.requestCode(name, key, 'host');
    return code ? reply(res, 200, { code }) : fail(429, 'Too many devices are waiting for approval on that computer. Try again later.');
  }
  private persisted = 0;
  /** Records that a device is in use. Saved at most every five minutes. */
  touch(req: IncomingMessage, id: string) {
    const device = this.device(id);
    if (!device) return;
    device.lastSeen = this.now(); device.lastVia = remote(req) ? 'tailscale' : 'local';
    if (device.kind !== 'host') device.browser = browserName(req.headers['user-agent']);
    if (this.now() - this.persisted > 300000) { this.persisted = this.now(); writeJson(this.file, this.registry); }
  }
  private save(next: Registry) { writeJson(this.file, next); this.registry = next; }
  private revokeDevice(id: string) {
    for (const [key, session] of this.sessions) if (session.id === id) this.revoke(key);
    for (const socket of this.hostSockets.get(id) ?? []) socket.destroy();
    this.hostSockets.delete(id);
  }
  private revoke(key: string) {
    const session = this.sessions.get(key);
    if (!session) return;
    this.sessions.delete(key);
    clearTimeout(session.timer);
    for (const socket of session.sockets) socket.destroy();
  }
  close() {
    for (const key of this.sessions.keys()) this.revoke(key);
    for (const id of this.hostSockets.keys()) this.revokeDevice(id);
  }
  private status(session: Session) {
    const d = this.device(session.id)!;
    return { id: d.id, name: d.name, admin: !!d.admin, tag: session.tag,
      scope: d.admin ? 'all' : d.scope, workspaces: d.scope === 'selected' ? d.workspaces ?? [] : d.created ?? [],
      approval: this.gated(d.id), feedback: d.feedback };
  }
  private view(d: Device) {
    return { id: d.id, kind: d.kind, name: d.name, admin: !!d.admin, scope: d.scope, workspaces: d.workspaces ?? [], created: d.created ?? [],
      approval: !!d.approval, ...(autoApprovalActive(d.autoApprove, this.now()) ? { autoApprove: d.autoApprove } : {}),
      enabled: !d.disabled, approvedAt: d.approvedAt, lastSeen: d.lastSeen, lastVia: d.lastVia, browser: d.browser,
      // Hosts have no session. They check in every few seconds while their dashboard is open.
      sessions: d.kind === 'host' ? Number(!!this.hostSockets.get(d.id)?.size || this.now() - (d.lastSeen ?? 0) < 60000)
        : [...this.sessions.values()].filter(s => s.id === d.id).length,
      waiting: this.requests.filter(r => r.device === d.id).length };
  }
  /** Applies an admin's change to a device. Returns an error message, or ''. */
  private update(input: Record<string, unknown>, self: string) {
    const next = structuredClone(this.registry);
    const device = next.devices.find(d => d.id === input.id);
    if (!device) return 'That device is no longer approved.';
    if (input.remove === true) {
      if (device.admin && next.devices.filter(d => d.admin).length === 1) return 'Keep at least one admin device.';
      next.devices = next.devices.filter(d => d !== device);
      this.save(next); this.revokeDevice(device.id);
      this.requests = this.requests.filter(r => r.device !== device.id);
      return '';
    }
    if (input.name !== undefined) {
      if (typeof input.name !== 'string' || !validName.test(input.name.trim()) || !input.name.trim()) return 'Use a device name of 1–40 characters.';
      device.name = input.name.trim();
    }
    if (input.admin !== undefined) {
      if (typeof input.admin !== 'boolean') return 'Invalid admin setting.';
      if (input.admin && device.kind === 'host') return 'Another Viffr host cannot be an admin device.';
      if (!input.admin && device.admin && next.devices.filter(d => d.admin).length === 1) return 'Keep at least one admin device.';
      if (!input.admin && device.id === self) return 'Another admin device must remove your admin rights.';
      device.admin = input.admin || undefined;
    }
    if (input.enabled !== undefined) {
      if (typeof input.enabled !== 'boolean') return 'Invalid enabled setting.';
      if (!input.enabled && device.id === self) return 'You cannot disable the device you are using.';
      if (!input.enabled && device.admin && next.devices.filter(d => d.admin && !d.disabled).length === 1) return 'Keep at least one enabled admin device.';
      device.disabled = !input.enabled || undefined;
    }
    if (input.scope !== undefined) {
      if (!scopes.includes(input.scope as Scope)) return 'Choose which workspaces this device shows.';
      device.scope = input.scope as Scope;
    }
    if (input.workspaces !== undefined) {
      if (!Array.isArray(input.workspaces) || input.workspaces.length > 1000 || input.workspaces.some(w => typeof w !== 'string' || !workspaceId.test(w))) return 'Invalid workspace list.';
      device.workspaces = [...new Set(input.workspaces as string[])];
    }
    if (input.approval !== undefined) {
      if (typeof input.approval !== 'boolean') return 'Invalid approval setting.';
      device.approval = input.approval || undefined;
      if (!input.approval) delete device.autoApprove;
    }
    if (input.autoApprove !== undefined) {
      if (!autoApprovalChoices.includes(input.autoApprove as never)) return 'Choose an auto-approve option.';
      const setting = autoApprovalSetting(input.autoApprove, this.now());
      if (setting) device.autoApprove = setting; else delete device.autoApprove;
    }
    this.save(next);
    if (device.disabled) this.revokeDevice(device.id);
    if (!this.gated(device.id)) this.requests = this.requests.filter(r => r.device !== device.id || this.device(r.device)?.approval);
    return '';
  }
  async handle(req: IncomingMessage, res: ServerResponse) {
    if (req.url === '/api/auth/host') return this.requestHost(req, res);
    const session = this.session(req);
    const fail = (status: number, error: string) => reply(res, status, { error });
    if (req.method === 'GET' && req.url === '/api/auth/status') {
      return reply(res, 200, session ? this.status(session)
        : { setup: !this.registry.devices.length && !remote(req), waiting: !this.registry.devices.length && remote(req) });
    }
    if (req.method === 'GET' && session && req.headers['x-viffr-session'] === session.tag) {
      if (req.url === '/api/auth/devices' && this.admin(session.id)) {
        return reply(res, 200, { choices: autoApprovalChoices, devices: this.registry.devices.map(d => this.view(d)) });
      }
      if (req.url === '/api/auth/requests') {
        return reply(res, 200, this.requests.filter(r => this.admin(session.id) || r.device === session.id)
          .map(({ id, text, at, terminalId, workspaceId, device }) => ({ id, text, at, terminalId, workspaceId, device: this.device(device)?.name })));
      }
    }
    if (req.method !== 'POST' || !req.headers.origin) return fail(403, 'Invalid login request.');
    const input = await body(req, 65536);
    if (session) {
      if (req.headers['x-viffr-session'] !== session.tag || session !== this.session(req)) return fail(403, 'Refresh to continue.');
      const admin = this.admin(session.id);
      if (req.url === '/api/auth/feedback') {
        if (Object.keys(input).length !== feedbackKeys.length || !feedbackKeys.every(key => typeof input[key] === 'boolean'))
          return fail(400, 'Invalid device feedback settings.');
        const next = structuredClone(this.registry);
        const device = next.devices.find(item => item.id === session.id)!;
        device.feedback = input as DeviceFeedback;
        this.save(next);
        return reply(res, 200, { saved: true });
      }
      if (req.url === '/api/auth/claim') {
        // Remember which workspaces a device created, for devices that show only their own.
        const id = String(input.workspaceId);
        if (!workspaceId.test(id)) return fail(400, 'Invalid workspace.');
        const next = structuredClone(this.registry);
        const device = next.devices.find(d => d.id === session.id)!;
        device.created = [...new Set([...(device.created ?? []), id])];
        this.save(next);
        return reply(res, 200, this.status(session));
      }
      if (req.url === '/api/auth/devices' && admin) {
        const error = this.update(input, session.id);
        return error ? fail(400, error) : reply(res, 200, { saved: true });
      }
      if (req.url === '/api/auth/requests' && admin) {
        const request = this.requests.find(r => r.id === input.id);
        if (!request) return fail(409, 'This request is no longer waiting.');
        if (input.approve === true) {
          try { await this.deliver?.(request); } catch (error) {
            return fail(409, (error instanceof Error ? error.message : 'Could not reach the terminal.') + ' The request is still waiting.');
          }
        }
        this.requests = this.requests.filter(r => r !== request);
        return reply(res, 200, { done: true });
      }
      if (req.url === '/api/auth/logout') {
        this.revoke(cookie(req, 'session'));
        res.setHeader('set-cookie', cookie(req, 'session', '', 0));
        return reply(res, 200, {});
      }
      if (req.url === '/api/auth/approve' && admin) {
        const item = this.pending.get(String(input.code));
        if (!item || item.expires <= this.now()) return fail(403, 'Check the code. Codes expire after 10 minutes.');
        const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : item.name;
        if (!validName.test(name)) return fail(400, 'Use a device name of 1–40 characters.');
        if (!this.registry.devices.some(d => d.key === item.key)) {
          const scope = item.kind === 'host' ? 'all' : scopes.includes(input.scope as Scope) ? input.scope as Scope : 'created';
          this.save({ ...this.registry, devices: [...this.registry.devices, { id: randomBytes(6).toString('hex'), name, key: item.key, ...(item.kind ? { kind: item.kind } : {}), scope, approvedAt: this.now() }] });
        }
        this.pending.delete(String(input.code));
        return reply(res, 200, { approved: true, kind: item.kind });
      }
      return fail(admin ? 409 : 403, admin ? 'Log out before logging in again.' : 'Only an admin device can do that.');
    }
    if (req.url !== '/api/auth/login') return fail(401, 'Log in first.');
    const stored = cookie(req, 'device');
    const secret = /^[\w-]{43}$/.test(stored) ? stored : random();
    const key = digest((remote(req) ? 'private:' : 'local:') + secret);
    const headers = [cookie(req, 'device', secret, 365 * 86400)];
    let device = this.registry.devices.find(d => d.key === key);
    if (!this.registry.devices.length) {
      // The first device, on the host computer itself, becomes the admin.
      if (remote(req) || input.setup !== true) return fail(403, 'First set up Viffr on the host computer.');
      device = { id: randomBytes(6).toString('hex'), name: typeof input.name === 'string' && validName.test(input.name.trim()) ? input.name.trim() : 'Host computer',
        key, scope: 'all', admin: true, approvedAt: this.now() };
      this.save({ version: 2, devices: [device] });
    }
    if (!device) {
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      if (!name || !validName.test(name)) return fail(400, 'Give this device a name of 1–40 characters.');
      const code = this.requestCode(name, key);
      if (!code) return fail(429, 'Too many pending devices. Try again later.');
      res.setHeader('set-cookie', headers);
      return reply(res, 200, { code });
    }
    if (device.disabled) return fail(403, 'An admin has disabled this device.');
    this.touch(req, device.id);
    const token = random();
    const created: Session = { id: device.id, tag: random(), remote: remote(req), sockets: new Set(),
      timer: setTimeout(() => this.revoke(token), lifetime).unref() };
    this.sessions.set(token, created);
    res.setHeader('set-cookie', [...headers, cookie(req, 'session', token)]);
    reply(res, 200, { loggedIn: true });
  }
}
