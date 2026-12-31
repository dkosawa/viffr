import test from 'node:test';
import assert from 'node:assert/strict';
import { appendDictation, deleteSentence, editDraft, emptyChatDraft, undoSentence } from '../apps/web/src/sessions/chat-draft.ts';

test('trim from the end and undo each deletion, including the last one', () => {
  const original = editDraft(emptyChatDraft, 'Check BYD.  Include charts? “Make it weekly!”  ');
  const first = deleteSentence(original);
  assert.equal(first.text, 'Check BYD.  Include charts?');
  const second = deleteSentence(first);
  assert.equal(second.text, 'Check BYD.');
  const third = deleteSentence(second);
  assert.equal(third.text, '');
  assert.equal(deleteSentence(third), third);
  assert.deepEqual(undoSentence(undoSentence(undoSentence(third))), original);
});

test('unfinished thoughts, separate recordings and typing have independent boundaries', () => {
  const intro = editDraft(emptyChatDraft, 'Keep my introduction');
  const first = appendDictation(intro, 'without punctuation');
  const second = appendDictation(first, 'Check this. And also');
  const cut = deleteSentence(second);
  assert.equal(cut.text, first.text + ' Check this.');
  assert.equal(deleteSentence(cut).text, first.text);
  assert.equal(deleteSentence(deleteSentence(cut)).text, intro.text);
  assert.deepEqual(undoSentence(undoSentence(cut)), second);
});

test('manual edits and new takes clear stale undo history', () => {
  const cut = deleteSentence(appendDictation(emptyChatDraft, 'First. Second.'));
  const edited = editDraft(cut, 'Revised.');
  assert.equal(undoSentence(edited).text, 'Revised.');
  const more = appendDictation(cut, 'Try again.');
  assert.equal(undoSentence(more).text, 'First. Try again.');
  assert.equal(deleteSentence(more).text, 'First.');
});

test('preserve decimals, names, newlines, and non-English sentences', () => {
  for (const [text, keep] of [
    ['First. Ask Dr. Lee about $12.50.', 'First.'],
    ['Keep this\n\nRemove this', 'Keep this'],
    ['好。再试一下！', '好。'],
    ['Only one sentence', ''],
  ] as const) assert.equal(deleteSentence(editDraft(emptyChatDraft, text)).text, keep);
});
