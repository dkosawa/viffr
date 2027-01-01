import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { MAX_ATTACHMENT_BYTES } from '../../../../packages/files/index.ts';
import { fileApi } from '../files/api.ts';
import { formatBytes } from '../files/FileEntries.tsx';
import './session-attachments.css';

interface Picked { file: File; id: string; path?: string }
const limit = 5;

export function useSessionAttachments(workspaceId: string, runtimeId: string) {
  const [items, setItems] = useState<Picked[]>([]);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    setItems([]); setError(''); setProgress('');
    return () => { pending.current?.abort(); pending.current = null; };
  }, [workspaceId, runtimeId]);
  /** Whether the files were added. */
  function pick(files: File[]) {
    if (pending.current || !files.length) return false;
    const large = files.find(file => file.size > MAX_ATTACHMENT_BYTES);
    if (items.length + files.length > limit || large) {
      setError(large ? large.name + ' exceeds the 50 MiB limit.' : 'Attach up to five files at a time.');
      return false;
    }
    setError('');
    setItems(previous => [...previous, ...files.map(file => ({ file, id: crypto.randomUUID() }))]);
    return true;
  }
  async function deliver<T>(send: (paths: string[]) => Promise<T>): Promise<T> {
    if (pending.current) throw new Error('An attachment is already being sent.');
    const controller = new AbortController();
    pending.current = controller;
    setError('');
    try {
      const paths: string[] = [];
      for (const item of items) {
        let path = item.path;
        if (!path) {
          setProgress(`Uploading ${paths.length + 1} of ${items.length}…`);
          const uploaded = await fileApi.attach(workspaceId, item.file, controller.signal);
          controller.signal.throwIfAborted();
          path = uploaded.path;
          if (typeof path !== 'string' || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(path)) throw new Error('Invalid attachment path.');
          // Reuse completed uploads if another file fails or an approval intervenes.
          setItems(previous => previous.map(entry => entry.id === item.id ? { ...entry, path } : entry));
        }
        paths.push(path);
      }
      setProgress('Attaching…');
      const result = await send(paths);
      if (!controller.signal.aborted) setItems([]);
      return result;
    } finally {
      if (pending.current === controller) { pending.current = null; setProgress(''); }
    }
  }
  return { items, pick, deliver, progress, error, setError,
    remove(id: string) { setItems(current => current.filter(item => item.id !== id)); setError(''); } };
}
type Attachments = ReturnType<typeof useSessionAttachments>;

function AttachmentPicker({ pick, children, kind = 'files' }: {
  pick: (files: File[]) => void; children: ReactNode; kind?: 'files' | 'photos' | 'camera';
}) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <input ref={input} hidden type="file" multiple={kind !== 'camera'} accept={kind === 'files' ? undefined : 'image/*'}
      capture={kind === 'camera' ? 'environment' : undefined}
      onChange={event => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = '';
        if (files.length) pick(files);
      }}/>
    <button type="button" className="attachment-picker" onClick={() => input.current?.click()}>{children}</button>
  </>;
}

export function AttachmentSources({ pick }: { pick: (files: File[]) => void }) {
  return <>
    <div className="attachment-sources">
      <AttachmentPicker kind="photos" pick={pick}>Photos</AttachmentPicker>
      <AttachmentPicker kind="camera" pick={pick}>Camera</AttachmentPicker>
      <AttachmentPicker pick={pick}>Choose files</AttachmentPicker>
    </div>
    <p>Choose up to 5 files from this device, 50 MiB each. Sending or inserting saves a copy in Attachments.</p>
  </>;
}

function Thumbnail({ file }: { file: File }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (!/^image\/(jpeg|png|webp|heic|heif|gif)$/i.test(file.type)) return;
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return src ? <img src={src} alt="" onError={() => setSrc('')}/> : null;
}

export function AttachmentTray({ attachments, insert, disabled }: {
  attachments: Attachments; insert?: () => void; disabled: boolean;
}) {
  const { items, progress, error } = attachments;
  if (!items.length && !error) return null;
  return <div className="attachment-tray">
    {!!items.length && <div className="attachment-list">
      {items.map(({ file, path, id }) => <button key={id} type="button" disabled={disabled || !!progress}
        aria-label={'Remove ' + file.name} title={path || file.name} onClick={() => attachments.remove(id)}>
        <Thumbnail file={file}/><span><strong>{file.name}</strong><small>{path ? 'Saved to workspace' : formatBytes(file.size)}</small></span>
        <span aria-hidden="true">×</span>
      </button>)}
    </div>}
    {progress ? <span role="status">{progress}</span> : insert && !!items.length &&
      <button type="button" disabled={disabled} onClick={insert}>Insert paths</button>}
    {error && <div role="alert">{error} <button type="button" onClick={() => attachments.setError('')}>Dismiss</button></div>}
  </div>;
}
