import { copyFile, lstat, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { MAX_ATTACHMENT_BYTES, validFileName, type WorkspaceAttachment } from '../../../packages/files/index.ts';

// Stream outside the host mutation queue. A slow phone must not block terminals.
// Only the final exclusive copy runs in the queue alongside workspace deletion.
export async function receiveAttachment(dataRoot: string, query: URLSearchParams, source: AsyncIterable<Uint8Array>) {
  const name = validFileName(query.get('name'));
  const expected = Number(query.get('size'));
  if (!query.has('size') || !Number.isSafeInteger(expected) || expected < 0 || expected > MAX_ATTACHMENT_BYTES)
    throw new Error('Choose a file of at most 50 MiB.');
  const stage = await mkdtemp(join(dataRoot, '.attachment-'));
  const temp = join(stage, 'upload');
  const discard = () => rm(stage, { recursive: true, force: true });
  async function* checked() {
    let size = 0;
    for await (const chunk of source) {
      size += chunk.byteLength;
      if (size > expected) throw new Error('Attachment exceeded the selected size.');
      yield chunk;
    }
    if (size !== expected) throw new Error('Incomplete file upload. Please try again.');
  }
  try { await writeFile(temp, checked(), { flag: 'wx', mode: 0o600 }); }
  catch (error) { await discard(); throw error; }
  return {
    discard,
    async save(root: string): Promise<WorkspaceAttachment> {
      if (!root) throw new Error('The workspace folder is unavailable.');
      const directory = join(await realpath(root), 'Attachments');
      try { await mkdir(directory, { mode: 0o700 }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      if (!(await lstat(directory)).isDirectory() || await realpath(directory) !== directory)
        throw new Error('Attachments must be a regular folder in this workspace.');
      // Never paste the raw filename as terminal syntax. A unique prefix also
      // avoids hidden files, reserved device names and collisions between phones.
      const safe = name.normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/[.]+$/, '') || 'file';
      const suffix = Array.from(safe).slice(-56).join('');
      const path = join(directory, randomUUID().slice(0, 12) + '-' + suffix);
      await copyFile(temp, path, constants.COPYFILE_EXCL);
      return { path, size: expected };
    },
  };
}
