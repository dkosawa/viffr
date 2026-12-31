import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TerminalCopyText } from './terminal-copy-text.ts';
import './terminal-copy.css';

/** A stable, selectable text surface, independent of xterm's canvas and mouse protocol. */
export function TerminalCopyView({ snapshot, onClose }: { snapshot: TerminalCopyText; onClose: () => void }) {
  const content = useRef<HTMLPreElement>(null), scroller = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(''), [message, setMessage] = useState('');
  function selection() {
    const current = window.getSelection(), element = content.current;
    return element && current && element.contains(current.anchorNode) && element.contains(current.focusNode) ? current.toString() : '';
  }
  useLayoutEffect(() => {
    const element = content.current, area = scroller.current;
    if (!element || !area) return;
    const node = element.firstChild;
    if (node) {
      const range = document.createRange();
      range.setStart(node, snapshot.viewportOffset); range.collapse(true);
      area.scrollTop = range.getBoundingClientRect().top - area.getBoundingClientRect().top - 8;
    }
  }, [snapshot]);
  useEffect(() => {
    const update = () => { setSelected(selection()); setMessage(''); };
    document.addEventListener('selectionchange', update);
    return () => {
      document.removeEventListener('selectionchange', update);
      if (selection()) window.getSelection()?.removeAllRanges();
    };
  }, []);
  async function copy() {
    const text = selection() || snapshot.text;
    try { await navigator.clipboard.writeText(text); setMessage('Copied'); }
    catch { setMessage('Use Copy in the text selection menu.'); }
  }
  return <section className="terminal-copy-view" aria-label="Select terminal text" onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
  }}>
    <div className="terminal-copy-toolbar"><span role="status">{message || 'Select text to copy'}</span>
      <button type="button" disabled={!snapshot.text} onPointerDown={event => event.preventDefault()} onClick={() => void copy()}>{selected ? 'Copy selection' : 'Copy all'}</button>
      <button type="button" onClick={onClose}>Done</button>
    </div>
    <div ref={scroller} className="terminal-copy-scroll"><pre ref={content} tabIndex={0} aria-label="Terminal text">{snapshot.text || 'No terminal text yet.'}</pre></div>
  </section>;
}
