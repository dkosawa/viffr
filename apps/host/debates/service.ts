import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { resourceId } from '../../../packages/sessions/index.ts';
import type { DebateProgress, SpecialAgent, TerminalTypeView } from '../../../packages/sessions/index.ts';
import { portableName, uniqueName, viffTitle } from '../../../packages/viffs/index.ts';
import { readJson, writeJson } from '../json-storage.ts';
import { AgentTimeout, createPrivateFile, ensurePrivateDirectory } from '../platform/index.ts';
import type { AgentRun } from '../platform/index.ts';
import { ViffService } from '../viffs/service.ts';
import { agentChoice, agentCommand, debatable, unavailableReason } from './agents.ts';
import { DEFAULT_ROUNDS, MAX_ARGUMENT, MAX_PARTICIPANTS, MAX_ROUNDS, MIN_PARTICIPANTS, YOURSELF, entrySummary, oneLine, parseAnswer, priorSnapshot, priorText, resultText, roundTask, setupText, turnPrompt, turnText, viffLink } from './format.ts';
import type { Debate, Participant, Turn } from './format.ts';

export interface DebateHost {
  dataRoot: string;
  /** The workspace's folder. Throws while the workspace is being deleted. */
  folder(workspaceId: string): string;
  types(): TerminalTypeView[];
  specialAgents(): SpecialAgent[];
  /** Runs inside the host's mutation queue, like every other viff write. */
  mutate<T>(run: () => Promise<T>): Promise<T>;
  run(input: AgentRun): Promise<string>;
}
const TURN_TIMEOUT = 10 * 60_000, KEEP_FINISHED = 30 * 24 * 60 * 60_000, MAX_WAIT = 25_000, MAX_OPEN = 10;
const finished = (debate: Debate) => ['complete', 'stopped', 'failed'].includes(debate.status);
const reason = (error: unknown) => error instanceof Error ? error.message : String(error);
function text(value: unknown, name: string, limit: number, required = true): string {
  const result = typeof value === 'string' ? value.trim() : '';
  if ((required && !result) || result.length > limit || (value !== undefined && typeof value !== 'string')) throw new Error(`Give ${name} in ${required ? '1' : '0'}–${limit} characters.`);
  return result;
}

/**
 * Runs debates on the host, so they carry on when the session that asked for one disconnects, and resume after a host
 * restart. Debaters answer one at a time across all debates, which keeps memory use to a single agent.
 */
export class DebateService {
  private readonly host: DebateHost;
  private readonly directory: string;
  private readonly debates = new Map<string, Debate>();
  private readonly running = new Map<string, AbortController>();
  private readonly waiting = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly active = new Set<Promise<void>>();
  private closing = false;
  constructor(host: DebateHost) { this.host = host; this.directory = join(host.dataRoot, 'debates'); }

  /** Loads saved debates and continues unfinished ones. */
  resume(now = Date.now()) {
    let files: string[] = [];
    try { files = readdirSync(this.directory); } catch { return; }
    for (const file of files) {
      const path = join(this.directory, file);
      // A prompt left behind by a host that ended mid-turn.
      if (file.endsWith('.prompt')) { rmSync(path, { force: true }); continue; }
      if (!/^[a-f0-9]{32}\.json$/.test(file)) continue;
      let debate: Debate | null = null;
      try { debate = readJson<Debate>(path); } catch { /* Unreadable: left in place, and its viff still has the record. */ }
      if (debate?.version !== 1 || debate.id !== file.slice(0, -5)) continue;
      if (finished(debate) && now - Date.parse(debate.updatedAt) > KEEP_FINISHED) { rmSync(path, { force: true }); continue; }
      this.debates.set(debate.id, debate);
      if (debate.status === 'running') this.advance(debate);
    }
  }
  /** Ends running agents and waits for them to exit. Their turns are taken again when the host is back. */
  async close() {
    this.closing = true;
    for (const controller of this.running.values()) controller.abort();
    this.notify(); await this.queue; await Promise.allSettled(this.active);
  }

  agents() {
    return {
      agents: [{ agent: YOURSELF, name: 'The session you are in, with its own context', available: true },
        ...debatable(this.host.types()).map(type => { const problem = unavailableReason(type); return { agent: type.id, name: type.name, available: !problem, ...(problem ? { reason: problem } : {}) }; })],
      specialAgents: this.host.specialAgents().map(({ id, name, description }) => ({ specialAgentId: id, name, description })),
      rounds: { default: DEFAULT_ROUNDS, max: MAX_ROUNDS }, participants: { min: MIN_PARTICIPANTS, max: MAX_PARTICIPANTS },
    };
  }

  private participants(value: unknown, client: string): Participant[] {
    if (!Array.isArray(value) || value.length < MIN_PARTICIPANTS || value.length > MAX_PARTICIPANTS) throw new Error(`Choose ${MIN_PARTICIPANTS}–${MAX_PARTICIPANTS} participants. The same agent can take part twice.`);
    const types = this.host.types(), agents = this.host.specialAgents(), labels: string[] = [];
    if (value.filter(item => item?.agent === YOURSELF).length > 1) throw new Error('“yourself” can take part once. For a second opinion from the same AI, add its own agent, which starts fresh.');
    return value.map(item => {
      const agent = text(item?.agent, 'each participant’s agent', 96), stance = text(item?.stance, 'a stance', 500, false) || undefined;
      let name = `${client} (this session)`, preset: SpecialAgent | undefined;
      if (agent !== YOURSELF) {
        const type = types.find(candidate => candidate.id === agent);
        if (!type) throw new Error(`No agent “${agent}” is set up in Viffr. Use debate_agents_list.`);
        const problem = unavailableReason(type);
        if (problem) throw new Error(`${type.name} can’t take part: ${problem}`);
        name = type.name;
        if (item.specialAgentId !== undefined) {
          preset = agents.find(candidate => candidate.id === item.specialAgentId);
          if (!preset) throw new Error(`No special agent “${item.specialAgentId}”. Use debate_agents_list.`);
        }
      } else if (item.specialAgentId !== undefined || item.model !== undefined) throw new Error('“yourself” keeps its own role and model.');
      const model = text(item.model, 'a model', 100, false) || undefined;
      if (model && !/^[\w][\w.:/@[\] ()-]*$/.test(model)) throw new Error('That isn’t a valid model name.');
      const label = uniqueName(oneLine(preset ? `${preset.name} (${name})` : name, 44), labels, 50); labels.push(label);
      return { label, agent, ...(stance ? { stance } : {}), ...(model ? { model } : {}), ...(preset ? { specialAgentId: preset.id, specialAgentName: preset.name } : {}) };
    });
  }

  async start(input: Record<string, unknown>) {
    const workspaceId = resourceId(input.workspaceId), operationId = resourceId(input.operationId);
    const id = createHash('sha256').update(JSON.stringify([workspaceId, operationId])).digest('hex').slice(0, 32);
    const topic = text(input.topic, 'the topic', 1000), title = oneLine(text(input.title, 'a short title', 60), 50), context = text(input.context, 'the background', 40_000, false);
    const rounds = input.rounds ?? DEFAULT_ROUNDS;
    if (!Number.isInteger(rounds) || (rounds as number) < 1 || (rounds as number) > MAX_ROUNDS) throw new Error(`Choose 1–${MAX_ROUNDS} rounds.`);
    if (input.independentOpenings !== undefined && typeof input.independentOpenings !== 'boolean') throw new Error('Choose true or false for independentOpenings.');
    const independentOpenings = input.independentOpenings ?? ((rounds as number) > 1);
    const previousId = input.previousDebateId === undefined ? undefined : resourceId(input.previousDebateId);
    const fingerprintFor = (...options: unknown[]) => createHash('sha256').update(JSON.stringify([topic, title, context, rounds, input.participants, ...options])).digest('hex');
    const fingerprint = fingerprintFor(independentOpenings, previousId);
    const participants = this.participants(input.participants, text(input.client, 'the client name', 100));
    const debate = await this.host.mutate(async () => {
      const previous = this.debates.get(id);
      if (previous) {
        const legacyRetry = previous.independentOpenings === undefined && input.independentOpenings === undefined && !previousId && previous.fingerprint === fingerprintFor();
        if (!legacyRetry && previous.fingerprint !== fingerprint) throw new Error('That operationId already started a different debate.');
        return { existing: previous };
      }
      if ([...this.debates.values()].filter(item => !finished(item)).length >= MAX_OPEN) throw new Error(`${MAX_OPEN} debates are still open. Finish or stop one first; debates_list shows them.`);
      const source = previousId ? this.find(previousId, workspaceId) : undefined;
      if (source && (source.status !== 'complete' || !source.result)) throw new Error('Choose a completed debate from this workspace.');
      const service = new ViffService(this.host.folder(workspaceId)), names = (await service.list()).map(item => viffTitle(item.name));
      const viff = await service.create(uniqueName(portableName(`Debate - ${title}`), names));
      const now = new Date().toISOString();
      const created: Debate = { version: 1, id, fingerprint, workspaceId, title, topic, context, rounds: rounds as number, participants, status: 'running',
        independentOpenings, ...(independentOpenings ? { sealed: true } : {}), ...(source ? { previous: priorSnapshot(source) } : {}),
        slot: 0, attempts: 0, turns: [], viff: viff.relativePath!, createdAt: now, updatedAt: now };
      await service.createEntry(created.viff, { summary: entrySummary('Debate', topic), description: setupText(created), author: { kind: 'ai', name: participants.find(item => item.agent === YOURSELF)?.label ?? 'Viffr debate' } });
      this.save(created);
      return { created };
    });
    if (debate.created) this.advance(debate.created);
    return this.view(debate.created ?? debate.existing!, 0);
  }

  private save(debate: Debate, notify = true) {
    debate.updatedAt = new Date().toISOString();
    ensurePrivateDirectory(this.directory);
    writeJson(join(this.directory, `${debate.id}.json`), debate);
    this.debates.set(debate.id, debate); if (notify) this.notify();
  }
  private notify() { for (const wake of [...this.waiting]) wake(); }
  private find(id: unknown, scope: unknown): Debate {
    const debate = this.debates.get(resourceId(id));
    if (!debate || (scope && debate.workspaceId !== scope)) throw new Error('No such debate. Use debates_list.');
    return debate;
  }
  private entry(debate: Debate, summary: string, description: string, author: string) {
    return this.host.mutate(() => new ViffService(this.host.folder(debate.workspaceId)).createEntry(debate.viff, { summary, description, author: { kind: 'ai', name: author } }));
  }

  private advance(debate: Debate) {
    const work = this.takeTurns(debate).finally(() => this.active.delete(work));
    this.active.add(work);
  }
  /** Takes turns until it needs the calling session, or the debate ends. */
  private async takeTurns(debate: Debate): Promise<void> {
    try {
      while (debate.status === 'running' && !this.closing) {
        const count = debate.participants.length;
        const tooFew = debate.participants.filter(item => !item.dropped).length < MIN_PARTICIPANTS;
        if (debate.sealed && (debate.slot >= count || tooFew)) {
          await this.release(debate);
          if (debate.status !== 'running') return;
        }
        if (tooFew) {
          const spoke = new Set(debate.turns.filter(turn => !turn.failed).map(turn => turn.speaker));
          debate.note = `The debate ended early: ${debate.participants.filter(item => item.dropped).map(item => `${item.label} stopped answering (${item.dropped})`).join('; ')}`;
          if (spoke.size < MIN_PARTICIPANTS) await this.entry(debate, 'Debate failed: not enough participants answered', debate.note, 'Viffr debate');
          if (debate.status !== 'running') return;
          debate.status = spoke.size >= MIN_PARTICIPANTS ? 'awaiting-result' : 'failed';
        } else if (debate.slot >= count * debate.rounds) debate.status = 'awaiting-result';
        else {
          const speaker = debate.participants[debate.slot % count]!;
          if (speaker.dropped) { debate.slot++; continue; }
          if (speaker.agent === YOURSELF) debate.status = 'your-turn';
          else { await this.agentTurn(debate, speaker, Math.floor(debate.slot / count) + 1); continue; }
        }
        this.save(debate);
      }
    } catch (error) {
      if (this.closing || finished(debate)) return;
      debate.status = 'failed'; debate.note = `The debate could not continue: ${reason(error)}`;
      try { await this.release(debate); } catch { /* Preserve the original failure. */ }
      try { this.save(debate); } catch { /* Storage itself failed; the in-memory state still reports it. */ this.notify(); }
    }
  }
  private async agentTurn(debate: Debate, speaker: Participant, round: number) {
    const controller = new AbortController(); this.running.set(debate.id, controller);
    // Counted before starting, so an agent that takes the host down with it can't be retried forever.
    debate.attempts++; this.save(debate);
    let answer: ReturnType<typeof parseAnswer> | undefined, problem = '';
    try {
      if (debate.attempts > 2) throw new Error('Viffr restarted during both attempts.');
      answer = parseAnswer(await this.ask(debate, speaker, round, controller.signal));
    } catch (error) {
      if (this.closing) { debate.attempts--; this.save(debate); return; }
      if (debate.status !== 'running') return;
      if (debate.attempts < 2 && !(error instanceof AgentTimeout)) return;
      problem = oneLine(reason(error), 400);
    } finally { this.running.delete(debate.id); }
    // Stopped after its agent had already answered.
    if (debate.status !== 'running') return;
    if (!answer) speaker.dropped = problem;
    await this.record(debate, speaker, round, answer ?? { summary: `No answer: ${problem}`, argument: 'This participant takes no further turns.' }, !answer);
  }
  private async record(debate: Debate, speaker: Participant, round: number, said: { summary: string; argument: string }, failed = false) {
    const turn: Turn = { turn: debate.slot + 1, round, speaker: speaker.label, ...said, ...(failed ? { failed: true as const } : {}), at: new Date().toISOString() };
    if (!debate.sealed) turn.entry = (await this.host.mutate(() => this.writeTurn(new ViffService(this.host.folder(debate.workspaceId)), debate, turn))).name;
    debate.turns.push(turn); debate.slot++; debate.attempts = 0;
    // Wait for takeTurns to settle the next status before waking long polls.
    this.save(debate, false);
  }

  private writeTurn(service: ViffService, debate: Debate, turn: Turn) {
    const speaker = debate.participants[(turn.turn - 1) % debate.participants.length]!;
    // “(this session)” only earns its space when the same AI also takes part as a fresh agent.
    const short = speaker.label.replace(' (this session)', ''), name = debate.participants.some(item => item !== speaker && item.label.startsWith(short)) ? speaker.label : short;
    return service.createEntry(debate.viff, { summary: entrySummary('Round ' + turn.round + ' - ' + name, turn.summary),
      description: turnText(turn), author: { kind: 'ai', name: speaker.label } });
  }

  /** Keep answers off the workspace filesystem until all openers finish. Checkpoint each published entry. */
  private async release(debate: Debate) {
    if (!debate.sealed) return;
    await this.host.mutate(async () => {
      if (!debate.sealed) return;
      const service = new ViffService(this.host.folder(debate.workspaceId));
      for (const turn of debate.turns) {
        if (turn.entry) continue;
        turn.entry = (await this.writeTurn(service, debate, turn)).name;
        this.save(debate, false);
      }
      const prior = debate.previous;
      if (prior && !prior.entry && debate.status === 'running') {
        prior.entry = (await service.createEntry(debate.viff, { summary: 'Previous debate', description: priorText(prior),
          author: { kind: 'ai', name: 'Viffr debate' } })).name;
      }
      delete debate.sealed;
      this.save(debate, false);
    });
  }
  private ask(debate: Debate, speaker: Participant, round: number, signal: AbortSignal): Promise<string> {
    const turn = this.queue.then(async () => {
      signal.throwIfAborted();
      const type = this.host.types().find(item => item.id === speaker.agent), problem = type ? unavailableReason(type) : 'It was removed from Viffr.';
      if (!type || problem) throw new Error(problem);
      const persona = speaker.specialAgentId ? this.host.specialAgents().find(item => item.id === speaker.specialAgentId)?.prompt : undefined;
      const prompt = turnPrompt(debate, speaker, round, persona), file = join(this.directory, `${randomUUID()}.prompt`);
      createPrivateFile(file, prompt);
      try {
        const { args, input, answer } = agentCommand(type.profile, prompt, file, agentChoice(type, speaker.model));
        return answer(await this.host.run({ command: type.resolvedCommand!, args, input, cwd: this.host.folder(debate.workspaceId), signal, timeoutMs: TURN_TIMEOUT }));
      } finally { rmSync(file, { force: true }); }
    });
    this.queue = turn.catch(() => {});
    return turn;
  }

  /** The calling session's own argument. Repeating the same call after an uncertain response is harmless. */
  async reply(input: Record<string, unknown>) {
    const debate = this.find(input.debateId, input.scope), summary = oneLine(text(input.summary, 'a one-sentence summary', 500), 300), argument = text(input.argument, 'your argument', MAX_ARGUMENT);
    const previous = debate.turns.find(item => item.turn === input.turn);
    if (previous?.summary === summary && previous.argument === argument) return this.view(debate, debate.independentOpenings && previous.round === 1 ? 0 : debate.turns.indexOf(previous) + 1);
    if (debate.status !== 'your-turn' || input.turn !== debate.slot + 1) throw new Error('It isn’t your turn. Use debate_wait for the current state.');
    const count = debate.participants.length;
    // Claim the turn first, so a duplicate call can't record it twice.
    debate.status = 'running';
    try { await this.record(debate, debate.participants[debate.slot % count]!, Math.floor(debate.slot / count) + 1, { summary, argument }); }
    catch (error) { debate.status = 'your-turn'; throw error; }
    this.advance(debate);
    return this.view(debate, this.visible(debate).length);
  }
  async finish(input: Record<string, unknown>) {
    const debate = this.find(input.debateId, input.scope), result = { summary: oneLine(text(input.summary, 'a one-sentence result', 500), 300), text: text(input.result, 'the result', 40_000) };
    if (debate.status === 'complete' && debate.result?.text === result.text) return this.view(debate, this.visible(debate).length);
    if (debate.status !== 'awaiting-result' || debate.result) throw new Error('The debate isn’t waiting for a result. Use debate_wait for the current state.');
    debate.result = result;
    try {
      await this.entry(debate, entrySummary('Final result', result.summary), resultText(debate), debate.participants.find(item => item.agent === YOURSELF)?.label ?? text(input.client, 'the client name', 100));
    } catch (error) { delete debate.result; throw error; }
    debate.status = 'complete'; this.save(debate);
    return this.view(debate, this.visible(debate).length);
  }
  async stop(input: Record<string, unknown>) {
    const debate = this.find(input.debateId, input.scope);
    if (!finished(debate)) {
      debate.status = 'stopped'; debate.note = 'Stopped before a final result.';
      this.running.get(debate.id)?.abort();
      await this.release(debate);
      this.save(debate);
      await this.entry(debate, 'Debate stopped before a final result', `Stopped after ${debate.turns.length} turns.`, 'Viffr debate');
    }
    return this.view(debate, this.visible(debate).length);
  }
  list(workspaceId: unknown) {
    return { debates: [...this.debates.values()].filter(item => !workspaceId || item.workspaceId === workspaceId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50)
      .map(item => ({ debateId: item.id, workspaceId: item.workspaceId, title: item.title, status: item.status, turnsDone: this.visible(item).length, turnsTotal: item.rounds * item.participants.length, viff: item.viff, createdAt: item.createdAt, ...(item.result ? { result: item.result.summary } : {}) })) };
  }
  /** Returns at once when there is something new or something to do; otherwise after at most `waitMs`. */
  async wait(id: unknown, scope: unknown, seen: number, waitMs: number) {
    const debate = this.find(id, scope), deadline = Date.now() + Math.min(Math.max(waitMs || 0, 0), MAX_WAIT);
    while (debate.status === 'running' && this.visible(debate).length <= seen && Date.now() < deadline && !this.closing) {
      await new Promise<void>(resolve => {
        const wake = () => { clearTimeout(timer); this.waiting.delete(wake); resolve(); };
        const timer = setTimeout(wake, deadline - Date.now()); this.waiting.add(wake);
      });
    }
    return this.view(debate, seen);
  }

  private visible(debate: Debate) { return debate.sealed ? [] : debate.turns; }

  private progress(debate: Debate) {
    const { status, rounds, slot, participants } = debate;
    const round = Math.min(rounds, 1 + Math.floor(slot / participants.length));
    const speaker = participants[slot % participants.length]!.label.replace(' (this session)', '');
    if (status === 'complete') return 'Debate complete';
    if (status === 'stopped') return 'Debate stopped';
    if (status === 'failed') return 'Debate failed';
    if (status === 'awaiting-result') return 'Preparing the final verdict';
    if (debate.sealed && slot >= participants.length) return 'Publishing opening arguments';
    const stage = debate.sealed ? 'Independent openings' : round === 1 ? 'Opening arguments' : round === rounds ? 'Closing arguments' : 'Rebuttals';
    return 'Round ' + round + ' of ' + rounds + ' · ' + stage + ' · ' + speaker;
  }

  /** Short workspace updates for the existing session refresh. Never include private opening content. */
  progressFor(workspaceId: string, now = Date.now()): DebateProgress[] {
    return [...this.debates.values()].filter(item => item.workspaceId === workspaceId &&
      (!finished(item) || now - Date.parse(item.updatedAt) < 15 * 60_000))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, MAX_OPEN)
      .map(item => ({ id: item.id, viff: item.viff, progress: this.progress(item), status: item.status,
        summary: item.status === 'complete' ? item.result?.summary : this.visible(item).at(-1)?.summary }));
  }

  private view(debate: Debate, seen: number) {
    const visible = this.visible(debate), progress = this.progress(debate);
    const link = viffLink(debate.viff);
    const count = debate.participants.length, speaker = debate.participants[debate.slot % count]!, round = Math.floor(debate.slot / count) + 1;
    const next = debate.status === 'running' ? progress + '. Call debate_wait again with seen=' + visible.length + '. Keep the user updated as rounds change.'
      : debate.status === 'your-turn' ? `It’s your turn (round ${round} of ${debate.rounds}). Briefly update the user on round changes. Follow yourTurn.task, then call debate_reply with turn=${debate.slot + 1}.`
      : debate.status === 'awaiting-result' ? 'All turns are done. Tell the user the main agreement or dispute as you prepare the verdict. Weigh both sides fairly, including against your own position, then call debate_finish. Cover the verdict and how confident you are, what everyone agreed on, what stayed disputed, who changed their mind, and what you recommend.'
      : debate.status === 'complete' ? 'Tell the user the result. End with this clickable Viff link on its own line:\n' + link
      : `Tell the user what happened. What was said so far is in ${debate.viff}.`;
    return { debateId: debate.id, workspaceId: debate.workspaceId, status: debate.status, title: debate.title, topic: debate.topic, viff: debate.viff, rounds: debate.rounds,
      participants: debate.participants.map(({ label, stance, dropped }) => ({ label, ...(stance ? { stance } : {}), ...(dropped ? { dropped } : {}) })),
      progress, independentOpenings: !!debate.independentOpenings,
      ...(debate.previous && !debate.sealed ? { previousDebate: debate.previous } : {}),
      ...(debate.status === 'complete' ? { viffLink: link } : {}),
      turnsDone: visible.length, turnsTotal: count * debate.rounds, newTurns: visible.slice(seen).map(({ entry: _entry, at: _at, ...turn }) => turn),
      ...(debate.status === 'your-turn' ? { yourTurn: { turn: debate.slot + 1, round, task: roundTask(debate, round), ...(speaker.stance ? { stance: speaker.stance } : {}) } } : {}),
      ...(debate.note ? { note: debate.note } : {}), ...(debate.result ? { result: debate.result.summary } : {}), next };
  }
}
