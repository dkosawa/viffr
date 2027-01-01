import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { hostPathName, hostPathRelative } from '../../../../packages/files/index.ts';
import { linkedFile, privateFileLink } from './file-link.ts';
import { workspaceRequestTarget } from '../connections/request.ts';
import { fileApi, fileRequest } from './api.ts';
import { downloadCandidates } from './session-downloads.ts';
import { formatBytes } from './FileEntries.tsx';
import './transfer.css';

interface Transfer { token: string; name: string; path: string; size: number; media?: string }

async function prepareFile(workspaceId: string, path: string, signal: AbortSignal) {
  const file = await fileRequest<Transfer>(workspaceId, 'prepare', { path }, undefined, signal);
  if (!/^[a-f0-9]{64}$/.test(file.token)) throw new Error('Invalid file link.');
  return file;
}

function transferUrl(workspaceId: string, token: string, action: 'download' | 'play') {
  return workspaceRequestTarget(workspaceId, '/api/files/transfer/' + token + '/' + action).path;
}

function SmallPreview({ file, url }: { file: Transfer; url: string }) {
  const [image, setImage] = useState('');
  const [captions, setCaptions] = useState('');
  useEffect(() => {
    const type = file.name.toLowerCase().split('.').at(-1);
    if (file.size > 2 * 1024 * 1024 || !type || !['png', 'jpg', 'jpeg', 'webp', 'srt'].includes(type)) return;
    const controller = new AbortController();
    let objectUrl = '';
    void fetch(url, { signal: controller.signal }).then(async response => {
      if (!response.ok) return;
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      if (type === 'srt') setCaptions(await blob.text());
      else {
        objectUrl = URL.createObjectURL(blob.slice(0, blob.size, 'image/' + (type === 'jpg' ? 'jpeg' : type)));
        setImage(objectUrl);
      }
    }).catch(() => { /* Keep Download available even if the optional preview fails. */ });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [file, url]);
  return image ? <img className="file-image" src={image} alt={file.name} onError={() => setImage('')}/> :
    captions ? <pre className="file-captions">{captions}</pre> : null;
}

export function FileTransfer({ workspaceId, path, standalone = false }: { workspaceId: string; path: string; standalone?: boolean }) {
  const [attempt, retry] = useState(0);
  const [file, setFile] = useState<Transfer>();
  const [error, setError] = useState('');
  const [sharing, setSharing] = useState(false);
  const [prepared, setPrepared] = useState<File>();
  const [page, setPage] = useState('');
  const loading = useRef<AbortController>(null);
  const video = useRef<HTMLVideoElement & { webkitEnterFullscreen?: () => void }>(null);
  useEffect(() => {
    const controller = new AbortController();
    loading.current = controller;
    setError(''); setFile(undefined); setPrepared(undefined); setSharing(false); setPage('');
    prepareFile(workspaceId, path, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setFile(result);
      if (!standalone) void fileApi.library(workspaceId).then(({ root }) => {
        if (!root || controller.signal.aborted) return;
        const relative = hostPathRelative(root, result.path);
        if (!relative) return;
        const href = privateFileLink(workspaceId, relative);
        if (linkedFile(new URL(href, location.href))) setPage(href);
      }).catch(() => { /* The in-place player also works outside the workspace. */ });
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [workspaceId, path, attempt, standalone]);
  const url = (action: 'download' | 'play') => transferUrl(workspaceId, file!.token, action);
  const playbackError = () => setError('Playback failed. Try downloading the file or reopen it to refresh the link.');
  async function share() {
    const signal = loading.current!.signal;
    setSharing(true);
    try {
      let item = prepared;
      if (!item) {
        const response = await fetch(url('download'), { signal });
        if (!response.ok) throw new Error('File unavailable. Reopen the link.');
        const blob = await response.blob();
        item = new File([blob], file!.name, { type: file!.media || blob.type });
        if (signal.aborted) return;
        if (!navigator.canShare?.({ files: [item] })) throw new Error('Use Download to save this file on your device.');
        setPrepared(item);
        // Large files may take longer than the browser's user activation window.
        if (!navigator.userActivation?.isActive) return;
      }
      await navigator.share({ files: [item] });
    } catch (e) {
      if (!signal.aborted && (e as Error).name !== 'AbortError') setError('Could not share this file. Try Download instead.');
    } finally { if (!signal.aborted) setSharing(false); }
  }
  return <section className="file-transfer" aria-label="File preview">
    <strong>{file?.name ?? hostPathName(path)}</strong>
    {!standalone && <small>{file?.path ?? path}</small>}
    {!file && !error && <p role="status">Preparing file…</p>}
    {file && <>
      {file.media?.startsWith('video/') && <video ref={video} src={url('play')} controls playsInline preload="metadata" onError={playbackError}/>}
      {file.media?.startsWith('audio/') && <audio src={url('play')} controls preload="metadata" onError={playbackError}/>}
      {!file.media && <SmallPreview file={file} url={url('download')}/>}
      <div className="transfer-actions">
        <a href={url('download')} download={file.name}>Download · {formatBytes(file.size)}</a>
        {page && <a className="file-native" href={page} target="_blank" rel="noopener" referrerPolicy="origin">Open in new tab</a>}
        {standalone && file.media && <a className="file-native" href={url('play')} rel="noreferrer" onClick={event => {
          // On iPhone, Done in the native player should reveal the same preview.
          if (!video.current?.webkitEnterFullscreen) return;
          try {
            video.current.webkitEnterFullscreen();
            event.preventDefault();
          } catch { /* Fall back to the media URL with browser Back available. */ }
        }}>Open in player</a>}
        {file.size <= 100 * 1024 * 1024 && typeof navigator.canShare === 'function' &&
          <button type="button" disabled={sharing} onClick={() => void share()}>{sharing ? 'Preparing…' : prepared ? 'Share now' : 'Share…'}</button>}
      </div>
      {prepared && !sharing && <small>Tap Share now to choose a destination, including Save to Files on iPhone.</small>}
    </>}
    {error && <div role="alert">{error} <button type="button" onClick={() => retry(v => v + 1)}>Retry</button></div>}
  </section>;
}

function FileSection({ direction, children }: { direction: 'upload' | 'download'; children: React.ReactNode }) {
  const heading = useId();
  const upload = direction === 'upload';
  return <section className={upload ? 'session-uploads' : 'session-files'} aria-labelledby={heading}>
    <h3 id={heading}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={upload ? 'M12 16V3m-5 5 5-5 5 5' : 'M12 3v13m-5-5 5 5 5-5'}/>
        <path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>
      </svg>
      {upload ? 'Add files to session' : 'Download files from session'}
    </h3>
    {children}
  </section>;
}

function DownloadRow({ workspaceId, path, onOpen }: {
  workspaceId: string; path: string; onOpen: (path: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const name = hostPathName(path);
  async function download() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true); setError('');
    try {
      // Only mint a fresh grant on tap. The browser streams the file directly.
      const file = await prepareFile(workspaceId, path, controller.signal);
      if (controller.signal.aborted) return;
      const link = document.createElement('a');
      link.href = transferUrl(workspaceId, file.token, 'download');
      link.download = file.name;
      link.click();
    } catch {
      if (!controller.signal.aborted) setError('Couldn’t download this file. Tap its name for details or retry.');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <div className="session-file">
    <button type="button" className="session-file-name" aria-label={'Open ' + path} onClick={() => onOpen(path)}>
      <strong>{name}</strong>{name !== path && <small>{path}</small>}
    </button>
    <button type="button" className="session-download" disabled={busy} aria-label={'Download ' + name}
      onClick={() => void download()}>{busy ? 'Preparing…' : 'Download'}</button>
    {error && <p role="alert">{error}</p>}
  </div>;
}

function SessionFileList({ workspaceId, candidates, onOpen }: {
  workspaceId: string; candidates: string[]; onOpen: (path: string) => void;
}) {
  const [files, setFiles] = useState<{ session: string[]; recent: string[] } | null>();
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const listing = await fileApi.list(workspaceId, undefined, signal).catch(() => undefined);
      if (signal.aborted) return;
      const { session, paths } = downloadCandidates(candidates, listing);
      if (!paths.length && !listing) { setFiles(null); return; }
      const verified = paths.length
        ? (await fileRequest<{ paths: string[] }>(workspaceId, 'session-files', { paths }, undefined, signal)).paths
        : [];
      if (signal.aborted) return;
      const confirmed = paths.filter(path => verified.includes(path));
      setFiles({ session: confirmed.filter(path => session.has(path)), recent: confirmed.filter(path => !session.has(path)) });
    }
    void load().catch(() => { if (!signal.aborted) setFiles(null); });
    return () => controller.abort();
  }, [workspaceId, candidates]);
  if (files === undefined) return <p role="status">Checking files on the host…</p>;
  if (!files) return <p role="alert">Couldn’t verify files on this host. You can still paste a path below.</p>;
  if (!files.session.length && !files.recent.length) return <p>No files found. Paste a file path below to open it.</p>;
  const rows = (paths: string[]) => (expanded ? paths : paths.slice(0, 3)).map(path =>
    <DownloadRow key={path} workspaceId={workspaceId} path={path} onOpen={onOpen}/>);
  return <>
    {files.session.length > 0 && <div className="session-file-group"><p>From this session</p>{rows(files.session)}</div>}
    {files.recent.length > 0 && <div className="session-file-group"><p>Recent workspace files</p>{rows(files.recent)}</div>}
    {(files.session.length > 3 || files.recent.length > 3) &&
      <button type="button" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show fewer' : 'Show more files'}</button>}
  </>;
}

export function FileTransferDialog({ workspaceId, initialPath, paths, onClose, children }: {
  workspaceId: string; initialPath?: string; paths?: string[]; onClose: () => void; children?: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [path, setPath] = useState(initialPath);
  useEffect(() => {
    const element = ref.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return createPortal(<dialog ref={ref} className="transfer-dialog" aria-label={paths ? 'Session files' : 'File downloads'}
    onCancel={onClose} onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
    <header>{paths && path ? <button type="button" onClick={() => setPath(undefined)}>‹ Files</button> :
      <strong>{paths ? 'Session files' : 'File'}</strong>}
      <button type="button" onClick={onClose}>Done</button></header>
    {path ? <FileTransfer key={path} workspaceId={workspaceId} path={path}/> :
      <div className="session-transfers">
        {children && <FileSection direction="upload">{children}</FileSection>}
        <FileSection direction="download">
          {paths && <SessionFileList key={workspaceId} workspaceId={workspaceId} candidates={paths} onOpen={setPath}/>}
          <form onSubmit={e => { e.preventDefault(); const input = new FormData(e.currentTarget).get('path'); if (typeof input === 'string' && input.trim()) setPath(input.trim()); }}>
            <input name="path" aria-label="File path" placeholder="Or paste a file path" autoCapitalize="none" autoCorrect="off" spellCheck={false} required/>
            <button type="submit">Open</button>
          </form>
        </FileSection>
      </div>}
  </dialog>, document.body);
}
