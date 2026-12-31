import { useEffect, useState } from 'react';
import type { NoteSummary } from '../../../../packages/notes/index.ts';
import { notesApi } from './api.ts';
import { ContextMenu } from '../ui/ContextMenu.tsx';
import './notes.css';
export function NotesSidebar({ workspaceId, notes, error, loading, onOpen, onActivate = onOpen, itemClass, onDelete, onRetry }: {
    workspaceId: string;
    notes: NoteSummary[];
    error: string;
    loading: boolean;
    onOpen: (id: string) => void;
    /** A click on a note; defaults to opening it. */
    onActivate?: (id: string) => void;
    /** Extra classes for a note's item, such as whether it has a window. */
    itemClass?: (id: string) => string;
    onDelete: (note: NoteSummary) => Promise<void>;
    onRetry: () => void;
}) {
    const [query, setQuery] = useState(''), [results, setResults] = useState<(NoteSummary & {
        excerpt?: string;
    })[]>([]), [searchError, setSearchError] = useState(''), [searching, setSearching] = useState(false), [localError, setLocalError] = useState('');
    const [menu, setMenu] = useState<{
        id: string;
        x: number;
        y: number;
    } | null>(null);
    useEffect(() => { const controller = new AbortController(); if (!query.trim()) {
        setResults([]);
        setSearching(false);
        return;
    } setSearching(true); const timer = setTimeout(() => { void notesApi.search(workspaceId, query.trim(), controller.signal).then(value => { if (!controller.signal.aborted) {
        setResults(value);
        setSearchError('');
    } }).catch(e => { if (!controller.signal.aborted)
        setSearchError(e.message); }).finally(() => { if (!controller.signal.aborted)
        setSearching(false); }); }, 250); return () => { controller.abort(); clearTimeout(timer); }; }, [workspaceId, query, notes]);
    const items: (NoteSummary & {
        excerpt?: string;
    })[] = query.trim() ? results : notes;
    const selected = notes.find(n => n.id === menu?.id);
    return <div className="notes-sidebar"><input type="search" aria-label="Search workspace notes" placeholder="Search notes…" maxLength={200} value={query} onChange={e => setQuery(e.target.value)}/>
    {(error || searchError || localError) && <p className="host-status" role="alert">{error || searchError || localError}<button onClick={onRetry}>Retry</button></p>}
    {(loading || searching) && <p className="resource-section-empty">{searching ? 'Searching…' : 'Loading notes…'}</p>}
    {items.map(note => <button className={`note-sidebar-item${itemClass?.(note.id) ?? ''}`} key={note.id} title={[note.title, note.path, note.excerpt ?? note.preview].filter(Boolean).join('\n')} onClick={() => onActivate(note.id)} onContextMenu={e => { e.preventDefault(); e.currentTarget.focus(); setMenu({ id: note.id, x: e.clientX, y: e.clientY }); }} onKeyDown={e => { if (e.key === 'ContextMenu' || e.shiftKey && e.key === 'F10') {
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        setMenu({ id: note.id, x: rect.left, y: rect.bottom });
    } }}><span aria-hidden="true">▤</span><span><strong>{note.title}</strong><small>{(note.excerpt ?? note.preview) || 'Empty note'}</small></span></button>)}
    {!items.length && !loading && !searching && !error && <p className="resource-section-empty">{query.trim() ? 'No matching notes.' : 'Create a note with +, or ask AI to create one.'}</p>}
    {menu && selected && <ContextMenu label={`Note actions for ${selected.title}`} point={menu} onClose={() => setMenu(null)} items={[{ label: 'Open note', run: () => onOpen(selected.id) }, { label: 'Delete note…', danger: true, separator: true, run: () => { void onDelete(selected).catch(e => setLocalError(e.message)); } }]}/>}
  </div>;
}
