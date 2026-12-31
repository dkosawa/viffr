import { useCallback, useEffect, useState } from 'react';
import type { NoteSummary } from '../../../../packages/notes/index.ts';
import { notesApi } from './api.ts';
export function useNotes(workspaceId: string) {
    const [notes, setNotes] = useState<NoteSummary[]>([]), [error, setError] = useState(''), [loading, setLoading] = useState(true);
    const refresh = useCallback(async (signal?: AbortSignal) => { try {
        const next = await notesApi.list(workspaceId, signal);
        if (!signal?.aborted) {
            setNotes(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
            setError('');
        }
    }
    catch (e) {
        if (!signal?.aborted)
            setError(e instanceof Error ? e.message : String(e));
    }
    finally {
        if (!signal?.aborted)
            setLoading(false);
    } }, [workspaceId]);
    useEffect(() => { const controller = new AbortController(); let active = false; const run = async () => { if (active || document.hidden)
        return; active = true; await refresh(controller.signal); active = false; }; void run(); const timer = setInterval(() => void run(), 5000); const changed = () => void run(); window.addEventListener('workspace-notes-changed', changed); window.addEventListener('focus', changed); return () => { controller.abort(); clearInterval(timer); window.removeEventListener('workspace-notes-changed', changed); window.removeEventListener('focus', changed); }; }, [refresh]);
    return { notes, error, loading, refresh };
}
