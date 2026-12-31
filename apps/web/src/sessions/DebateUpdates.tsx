import { useState } from 'react';
import type { DebateProgress } from '../../../../packages/sessions/index.ts';
import { viffTitle } from '../../../../packages/viffs/index.ts';

// Debates belong to a workspace and may continue in another session after a disconnect.
export function DebateUpdates({ debates, open }: { debates: DebateProgress[]; open: (path: string) => void }) {
  const [dismissed, setDismissed] = useState<string[]>([]);
  const shown = debates.filter(item => !dismissed.includes(item.id));
  if (!shown.length) return null;
  return <section className="debate-updates" aria-label="Workspace debates" aria-live="polite">
    {shown.map(item => {
      const done = ['complete', 'failed', 'stopped'].includes(item.status);
      return <div key={item.id} className="debate-update">
        <div>
          <strong>{item.progress}</strong>
          {done ? <button type="button" className="debate-link" onClick={() => open(item.viff)} title="Open in Viffr">
            {item.viff}</button> : <span>{viffTitle(item.viff)}</span>}
          {item.summary && <details><summary>{item.status === 'complete' ? 'Verdict' : 'Latest point'} · {item.summary}</summary></details>}
        </div>
        {done && <button type="button" aria-label={'Dismiss ' + item.viff} onClick={() => setDismissed(ids => [...ids, item.id])}>×</button>}
      </div>;
    })}
  </section>;
}
