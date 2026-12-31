import test from 'node:test';
import assert from 'node:assert/strict';
import headless from '@xterm/headless';
import { modelPickerOpen, modelPrompt, sessionOnlyChoice, typedModelCommand } from '../apps/web/src/sessions/model-picker.ts';
import { readTurn } from '../apps/web/src/sessions/terminal-chat.ts';
import type { TerminalProfile } from '../packages/sessions/index.ts';

// Screens captured at 46 columns from Claude Code 2.1.357, Codex 0.177.3,
// Antigravity 1.6.3 and Grok Build 2.0.25. \x1b7 marks the caret.
async function screen(text: string) {
  const terminal = new headless.Terminal({ cols: 46, rows: 24, allowProposedApi: true });
  await new Promise<void>(resolve => terminal.write(text.replaceAll('\n', '\r\n') + '\x1b8', resolve));
  return terminal;
}
const rule = '─'.repeat(46);
const typed: Partial<Record<TerminalProfile, string>> = {
  claude: `  ❯ /model            Switch model\n                      (currently Opus 5.6)\n${rule}❯ /model\x1b7\n${rule}  ⏵⏵ auto mode on (shift+tab to cycle)`,
  codex: `› /model  choose what model and reasoning\n          effort to use\n${rule}› /model\x1b7\n${rule}  GPT-6.3-Astra high · ~/project`,
  antigravity: `${rule}> /model\x1b7\n${rule}> /model  Set a model, or run a single prom...\n\n  ↑/↓ Navigate · enter Select · tab Complete`,
  grok: '   ❯ /model <model> [windo… Switch the\n     /models                Refresh the\n  ╭────────────────────────────────────────╮\n  │ ❯ /model\x1b7                               │\n  ╰─────────────── Grok 4.7 · auto-review ─╯',
};
const pickers: Partial<Record<TerminalProfile, string>> = {
  claude: '  Select model\n  Your pick is the default for new sessions.\n\n  ❯ 2.  Opus 5.6 ✔           For complex\n    3.  Sonnet 5.6           Most efficient\n\n  s to use this session only · enter to save\n  · esc to cancel\x1b7',
  codex: '  Select Model and Effort\n\n› 1. GPT-6.3-Astra (current)\n  2. GPT-6.2-Astra\n↓\n  enter select · esc back\x1b7',
  antigravity: `${rule}>\n${rule}Switch Model\n\n  Search:\n\n> Gemini Helium     (current)\n  Gemini Hydrogen\n\nKeyboard: ↑/↓ Navigate  ←/→ Effort\n  enter Select  esc Go Back\x1b7`,
  grok: '   ❯ Grok 4.7 (current) SpaceXAI\'s most\n  ╭────────────────────────────────────────╮\n  │ ❯ /model \x1b7<model> [window] [effort]     │\n  ╰─────────────── Grok 4.7 · auto-review ─╯',
};

test('the model command is verified in each composer, not in a completion menu', async () => {
  for (const [profile, text] of Object.entries(typed) as [TerminalProfile, string][]) {
    const terminal = await screen(text);
    assert.equal(typedModelCommand(terminal.buffer.active), 6, profile);
    assert.equal(modelPickerOpen(terminal.buffer.active, 24, profile), false, profile);
  }
  for (const text of ['› /model please\x1b7', '› fix /model\x1b7', '› /models\x1b7', '› \x1b7/model', '$ /model\x1b7', '❯ 1. Yes\x1b7'])
    assert.equal(typedModelCommand((await screen(text)).buffer.active), undefined, text);
});

test('each CLI model list is recognized and only Claude offers a session choice', async () => {
  for (const [profile, text] of Object.entries(pickers) as [TerminalProfile, string][]) {
    const { active } = (await screen(text)).buffer;
    assert.equal(modelPickerOpen(active, 24, profile), true, profile);
    assert.equal(modelPrompt(active, 24, profile), 'listed', profile);
    assert.equal(typedModelCommand(active), undefined, profile);
    assert.equal(sessionOnlyChoice(active, 24, profile), profile === 'claude', profile);
  }
  const reply = (await screen('● Select model settings with care.\n❯ \x1b7')).buffer.active;
  assert.equal(modelPickerOpen(reply, 24, 'claude'), false);
});

test('Chat keeps the last exchange after a model switch', () => {
  const read = (profile: TerminalProfile, text: string) => { const rows = text.split('\n'); return readTurn(profile, rows, rows.length - 1, 2); };
  assert.deepEqual(read('claude', '❯ Hi\n● Hello there.\n❯ /model\n  ⎿  Kept model as Opus 5.6\n❯ '),
    { state: 'ready', prompt: 'Hi', reply: 'Hello there.' });
  assert.deepEqual(read('antigravity', '> Hi\n\n  Hello there.\n\n> /model\n  ⎿  Exited /model command\n────────────\n> '),
    { state: 'ready', prompt: 'Hi', reply: 'Hello there.' });
  assert.deepEqual(read('codex', '› Hi\n• Hello there.\n• Model changed to GPT-6.2-Astra high\n› '),
    { state: 'ready', prompt: 'Hi', reply: 'Hello there.' });
});

test('a busy agent with a follow-up composer must not receive a model command', async () => {
  const busy = {
    codex: '• Working (3s • esc to interrupt)\n\n› \x1b7',
    claude: '✻ Thinking… (esc to interrupt)\n❯ \x1b7',
    antigravity: 'Generating… esc to cancel\n> \x1b7',
    grok: 'Responding…\n  ╭──────────────────────────╮\n  │ ❯ \x1b7                       │\n  ╰──────── Grok · auto ─╯',
  };
  for (const [profile, text] of Object.entries(busy) as [TerminalProfile, string][]) {
    assert.equal(modelPrompt((await screen(text)).buffer.active, 24, profile), 'working', profile);
  }
  const empty = (await screen('› \x1b7')).buffer.active;
  assert.equal(modelPrompt(empty, 24, 'codex'), 'ready');
  assert.equal(modelPrompt(empty, 24, 'codex', 'working'), 'working');
  assert.equal(modelPrompt(empty, 24, 'codex', 'attention'), 'review');
  assert.equal(modelPrompt((await screen('› my draft\x1b7')).buffer.active, 24, 'codex'), 'input');
  assert.equal(modelPrompt((await screen('Do you want to proceed?\n❯ 1. Yes\x1b7\n  2. No')).buffer.active, 24, 'claude'), 'review');
  assert.equal(modelPrompt((await screen('repainting…\x1b7')).buffer.active, 24, 'codex'), 'unknown');
});
