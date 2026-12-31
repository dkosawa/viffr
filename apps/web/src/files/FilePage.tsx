import { useEffect, useState } from 'react';
import { hostPathName } from '../../../../packages/files/index.ts';
import { ViffViewer } from '../viffs/ViffViewer.tsx';
import { FileTransfer, FileTransferDialog } from './FileTransfer.tsx';
import { linkedFile } from './file-link.ts';

function returnToViffr() {
  // "Open in new tab" leaves the original session running in the previous tab.
  // Direct links can come from anywhere, so never send them to an arbitrary history entry.
  if (document.referrer === location.origin + '/' && history.length === 1) window.close();
  if (!window.closed) location.replace('/');
}

function DebatePage({ workspaceId, path }: { workspaceId: string; path: string }) {
  const [file, setFile] = useState<string>();
  return <>
    <ViffViewer workspaceId={workspaceId} path={path} onOpenFile={setFile}/>
    {file && <FileTransferDialog workspaceId={workspaceId} initialPath={file} onClose={() => setFile(undefined)}/>}
  </>;
}

export function FilePage() {
  const [url, setUrl] = useState(() => new URL(location.href));
  const file = linkedFile(url);
  const debate = file && /^Debate - [^/]+\.viff$/i.test(file.path);
  useEffect(() => {
    const update = () => setUrl(new URL(location.href));
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useEffect(() => { document.title = file ? hostPathName(file.path) + ' · Viffr' : 'File unavailable · Viffr'; }, [file?.path]);
  return <div className="file-page">
    <div className={debate ? "file-page-content debate-page" : "file-page-content"}>
      <div className="file-page-nav">
        <a className="file-page-home" href="/"><img src="/brand/icon-v1.png" alt=""/>viffr</a>
        <button type="button" onClick={returnToViffr}><span aria-hidden="true">‹</span> Back to Viffr</button>
      </div>
      {file && debate ? <DebatePage key={url.href} {...file}/> : file ? <FileTransfer key={url.href} {...file} standalone/> :
        <p role="alert">This link is incomplete. Open the file from the Viffr file browser.</p>}
    </div>
  </div>;
}
