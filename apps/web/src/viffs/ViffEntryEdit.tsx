import { useEffect, useRef, useState } from 'react';
import { viffApi } from './api.ts';
import { readDrop, skippedNote } from './drop.ts';
import { encodeSource, fileSizeProblem, localSource } from './upload.ts';
import type { DataSource } from './upload.ts';

export const message = (failure: unknown) => failure instanceof Error ? failure.message : String(failure);
/** Tells the viewer whether this form holds text that switching away would lose. */
export function useDirty(dirty: boolean, onDirty: (dirty: boolean) => void) {
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
}
/** Adds and deletes one entry's data files, one at a time. Adding stops at the first failure and says what was added. */
export function useFileActions(workspaceId: string, path: string, entry: string, onChanged: () => void) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [progress, setProgress] = useState('');
  const upload = async (files: readonly DataSource[], skipped = 0) => {
    const note = skippedNote(skipped);
    setError(note);
    if (!files.length) return;
    setBusy(true);
    let added = 0;
    try {
      for (const file of files) {
        setProgress(`Adding ${added + 1} of ${files.length}…`);
        const problem = fileSizeProblem(file);
        if (problem) throw new Error(problem);
        try { await viffApi.writeFile(workspaceId, path, entry, await encodeSource(file)); }
        catch (failure) { throw new Error(/already exists/.test(message(failure)) ? `${file.path} already exists in this entry, so it wasn’t replaced.` : `${file.path}: ${message(failure)}`); }
        added++;
      }
    } catch (failure) { setError(`${message(failure)}${added ? ` Added ${added} of ${files.length} files.` : ''}${note ? ` ${note}` : ''}`); }
    finally { setBusy(false); setProgress(''); if (added) onChanged(); }
  };
  return {
    busy, error, progress, upload,
    drop(transfer: DataTransfer) {
      if (busy) { setError('Wait for the files being added to finish, then drop these again.'); return; }
      // Read before anything else: the browser empties the transfer when the drop event ends.
      readDrop(transfer).then(({ sources, skipped }) => upload(sources, skipped), failure => setError(message(failure)));
    },
    /** Creates an empty text file; false and a message if the name can't be used. */
    async create(file: string) {
      setBusy(true); setError('');
      try { await viffApi.writeFile(workspaceId, path, entry, { path: file, encoding: 'utf8', content: '' }); onChanged(); return true; }
      catch (failure) { setError(/already exists/.test(message(failure)) ? `${file} already exists in this entry.` : message(failure)); return false; }
      finally { setBusy(false); }
    },
    async remove(file: string) {
      if (!window.confirm(`Delete ${file}? This can’t be undone here.`)) return false;
      setBusy(true); setError('');
      try { const { revision } = await viffApi.readFile(workspaceId, path, entry, file); await viffApi.deleteFile(workspaceId, path, entry, file, revision); onChanged(); return true; }
      catch (failure) { setError(`${file}: ${message(failure)}`); return false; }
      finally { setBusy(false); }
    },
  };
}

/** Hidden file pickers, opened by a menu or button. `inputs` has to stay mounted for the picker's result to arrive. */
export function usePickFiles(onFiles: (files: DataSource[]) => void) {
  const files = useRef<HTMLInputElement>(null), folder = useRef<HTMLInputElement>(null);
  // The same selection can be picked twice in a row only if the input is cleared.
  const pick = (input: HTMLInputElement) => { const picked = [...(input.files ?? [])]; input.value = ''; if (picked.length) onFiles(picked.map(file => localSource(file))); };
  return {
    pickFiles: () => files.current?.click(), pickFolder: () => folder.current?.click(),
    inputs: <>
      <input ref={files} type="file" multiple hidden onChange={event => pick(event.currentTarget)}/>
      <input ref={folder} type="file" hidden {...{ webkitdirectory: '' }} onChange={event => pick(event.currentTarget)}/>
    </>,
  };
}
export function PickFiles({ disabled, onFiles }: { disabled: boolean; onFiles: (files: DataSource[]) => void }) {
  const { inputs, pickFiles, pickFolder } = usePickFiles(onFiles);
  return <>
    {inputs}
    <button type="button" className="viff-small" disabled={disabled} onClick={pickFiles}>Add files</button>
    <button type="button" className="viff-small" disabled={disabled} onClick={pickFolder}>Add folder</button>
  </>;
}
