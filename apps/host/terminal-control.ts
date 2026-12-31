import { randomUUID } from 'node:crypto';
import type { TerminalUpdate } from '../../packages/sessions/index.ts';
import type { TerminalPrompts } from './terminal-prompts.ts';

interface Channel {
  read(client: string, after: number): Promise<TerminalUpdate>;
  release(client: string): Promise<unknown>;
}

/** The keeper remains the sole authority for input. Only browser views that acquired
 * control through this host can be asked to yield. A new owner invalidates any
 * outstanding handoff buttons, without exposing the owner's client ID. */
export class TerminalControl {
  private views = new Map<string, { client: string; handoff: string }>();
  private queue: Pick<TerminalPrompts, 'exclusive'>;
  constructor(queue: Pick<TerminalPrompts, 'exclusive'>) { this.queue = queue; }

  forRuntime(runtimeId: string, channel: Channel) {
    const read = async (client: string, after: number, view: boolean) => {
      const update = await channel.read(client, after);
      if (update.runtimeId !== runtimeId || update.version !== 1) throw new Error('Stale runtime identity.');
      const owner = this.views.get(runtimeId);
      if (update.state !== 'running') this.views.delete(runtimeId);
      else if (update.control) {
        if (!view) this.views.delete(runtimeId);
        else if (owner?.client !== client) this.views.set(runtimeId, { client, handoff: randomUUID() });
      } else if (owner?.client === client) this.views.delete(runtimeId);
      else if (owner) return { ...update, handoff: owner.handoff };
      return update;
    };
    const release = async (client: string) => {
      await channel.release(client);
      if (this.views.get(runtimeId)?.client === client) this.views.delete(runtimeId);
    };
    return {
      read: (client: string, after: number, view: boolean) => this.queue.exclusive(runtimeId, () => read(client, after, view)),
      release: (client: string) => this.queue.exclusive(runtimeId, () => release(client)),
      // Serialize with reads, writes and approvals so a polling window cannot renew
      // between release and acquisition. Never release a startup or MCP client's lease.
      take: (client: string, handoff: string, view: boolean) => this.queue.exclusive(runtimeId, async () => {
        const owner = this.views.get(runtimeId);
        if (!owner || owner.handoff !== handoff || owner.client === client) {
          throw new Error('Input control changed. Check the terminal before trying again.');
        }
        await release(owner.client);
        const update = await read(client, -1, view);
        if (update.state !== 'running' || !update.control) throw new Error('Terminal input is unavailable. No input was sent.');
        return { runtimeId, control: true };
      }),
    };
  }
}
