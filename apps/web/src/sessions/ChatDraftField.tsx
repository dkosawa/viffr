import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { useTerminalChat } from './TerminalChat.tsx';
import { MAX_COMPOSED_PROMPT } from './prompt-delivery.ts';

const minimum = 48;

export function ChatDraftField({ chat, readOnly }: {
  chat: ReturnType<typeof useTerminalChat>; readOnly: boolean;
}) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const drag = useRef<{ id: number; y: number; start: number; moved: boolean } | null>(null);
  const [height, setHeight] = useState<number>();
  const [bounds, setBounds] = useState({ current: minimum, max: minimum });
  const populated = !!chat.draft || chat.canUndo;
  useLayoutEffect(() => {
    if (!populated) { setHeight(undefined); return; }
    const area = field.current!, history = chat.scroll.current!;
    const footer = area.closest('footer')!;
    // The phone keyboard, recording strip and wrapped controls all change the
    // available room. Reserve a strip of the conversation above the handle.
    const measure = () => {
      if (!area.offsetHeight) return;
      const current = area.offsetHeight;
      const max = Math.max(minimum, current + history.clientHeight - 48 - (footer.scrollHeight - footer.clientHeight));
      setBounds(previous => previous.current === current && previous.max === max ? previous : { current, max });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(history); observer.observe(area); observer.observe(footer);
    return () => observer.disconnect();
  }, [populated, chat.scroll]);
  const resize = (value: number) => setHeight(Math.min(bounds.max, Math.max(minimum, Math.round(value))));
  const toggle = () => setHeight(bounds.current >= bounds.max - 2 ? undefined : bounds.max);
  return <div className="chat-draft-field">
    {populated && <div className="chat-draft-handle" role="separator" aria-orientation="horizontal"
      aria-label="Resize message" aria-controls={id} tabIndex={0} aria-valuemin={minimum}
      aria-valuemax={bounds.max} aria-valuenow={bounds.current} aria-valuetext={bounds.current + ' pixels'}
      title="Drag to resize · Tap to expand or restore · Up and Down to adjust"
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary || drag.current) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, y: event.clientY, start: field.current!.offsetHeight, moved: false };
      }}
      onPointerMove={event => {
        const active = drag.current;
        if (active?.id !== event.pointerId) return;
        const delta = active.y - event.clientY;
        if (!active.moved && Math.abs(delta) < 4) return;
        active.moved = true;
        resize(active.start + delta);
      }}
      onPointerUp={event => {
        if (drag.current?.id !== event.pointerId) return;
        if (!drag.current.moved) toggle();
        drag.current = null;
      }}
      onLostPointerCapture={event => { if (drag.current?.id === event.pointerId) drag.current = null; }}
      onKeyDown={event => {
        switch (event.key) {
          case 'ArrowUp': resize(bounds.current + 24); break;
          case 'ArrowDown': resize(bounds.current - 24); break;
          case 'Home': resize(minimum); break;
          case 'End': resize(bounds.max); break;
          case 'Enter': case ' ': toggle(); break;
          default: return;
        }
        event.preventDefault();
      }}/>}
    <textarea ref={field} id={id} className="chat-draft" rows={2} aria-label="Message"
      style={height === undefined ? { maxHeight: populated ? `min(15vh, ${bounds.max}px)` : undefined }
        : { height: Math.min(height, bounds.max), maxHeight: 'none' }}
      placeholder="Type a message or tap Dictate…" value={chat.draft} onChange={event => chat.edit(event.target.value)}
      readOnly={readOnly} maxLength={MAX_COMPOSED_PROMPT}
      onKeyDown={event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          if (!event.repeat) chat.sendButton.current?.click();
        }
      }}/>
  </div>;
}
