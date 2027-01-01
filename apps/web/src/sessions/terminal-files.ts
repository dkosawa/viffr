import type { IBufferRange, Terminal } from '@xterm/xterm';
import { relativeViffPath } from '../../../../packages/viffs/index.ts';
import { linkedFile } from '../files/file-link.ts';
import { terminalCopyText, visibleRow } from './terminal-copy-text.ts';

interface SessionScope { origin: string; workspaceId: string }

// Only relative links can open a Viff directly. The host resolves them under the owning workspace.
export function sessionViff(path: string) {
  if (!/\.viff$/i.test(path)) return;
  try { return relativeViffPath(path.replace(/^\.[\\/]/, '')).join('/'); } catch { return; }
}

export function sessionPath(raw: string, scope?: SessionScope): string | undefined {
  if (scope && /^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      if (url.origin !== scope.origin || url.pathname !== '/' || url.username || url.password) return;
      const file = linkedFile(url);
      return file?.workspaceId === scope.workspaceId ? file.path : undefined;
    } catch { return; }
  }
  let path = raw;
  if (/^file:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      if (url.hostname || url.search || url.hash) return undefined;
      path = decodeURIComponent(url.pathname).replace(/^\/(?=[a-z]:\/)/i, '');
    } catch { return undefined; }
  } else if (/^[a-z][\w+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path)) return undefined;
  if (!path || path.length > 1000 || /[\x00-\x1f\x7f]/.test(path) || /^(?:\/\/|\\\\)/.test(path)) return undefined;
  return path;
}

// Older Codex transcripts retain only this label. Never guess which workspace debate it meant.
export const debatePickerLabel = 'Open debate in Viffr';

// These are candidates only. Session Files checks them on the owning host when opened.
export function fileLinks(text: string, scope?: SessionScope) {
  const links: { start: number; end: number; path: string }[] = [];
  const pattern = /\[(?:\\[\[\]]|[^\]\\\n]){1,240}\]\(([^)\n]{1,1000})\)|[\x60"']([^\x60"'\n]{1,1000})[\x60"']|(?:^|(?<=[\s(]))(Debate - [^/\\:\n]{1,120}?\.viff(?=[\s.,;:!?)]|$))|(?:^|(?<=[\s(]))([^\s<>"'\x60[\]()]+)/gm;
  for (const match of text.matchAll(pattern)) {
    const raw = match[1] ?? match[2] ?? match[3] ?? match[4]!.replace(/[.,;:!?]+$/, '');
    let path = sessionPath(raw, scope);
    if (!path) continue;
    // Private file URLs already have a validated, decoded path, including spaces.
    if (/^https?:\/\//i.test(raw)) {
      links.push({ start: match.index, end: match.index + match[0].length, path });
      continue;
    }
    if (match[1] && !/^file:/i.test(raw)) {
      try { path = sessionPath(decodeURIComponent(path)); } catch { continue; }
      if (!path) continue;
    }
    path = path.replace(/(:\d+){1,2}$/, '');
    if (!match[1] && !match[3] && !(match[2] && sessionViff(path)) && !/^(?:\.{0,2}\/|[a-z]:[\\/]|\.{1,2}\\)/i.test(path) &&
      !/^[\p{L}\p{N}_.-]+(?:[\\/][^\\/]+)*\.[\w-]{1,16}$/u.test(path)) continue;
    if (!path || /[\\/]$/.test(path) || /^(?:\d+\.)+\d+$/.test(path)) continue;
    links.push({ start: match.index, end: match.index + match[0].length, path });
  }
  return links;
}

// Terminals may strip Markdown down to a styled label, even after reconnecting.
export function sessionLinks(text: string, scope?: SessionScope) {
  const links = fileLinks(text, scope);
  for (const match of text.matchAll(/^[ \t]*(?:[•●] )?(Open debate in Viffr)[ \t]*$/gm)) {
    const start = match.index + match[0].indexOf(debatePickerLabel);
    links.push({ start, end: start + debatePickerLabel.length, path: debatePickerLabel });
  }
  return links.sort((a, b) => a.start - b.start);
}

/** Locate a tap in a logical line, including wide characters and xterm soft wrapping. */
export function pathAt(terminal: Terminal, column: number, viewportRow: number, scope?: SessionScope) {
  const buffer = terminal.buffer.active;
  const row = buffer.viewportY + viewportRow;
  const current = buffer.getLine(row);
  if (!current) return;
  let index = 0, text = '';
  let first = row, last = row;
  while (first > 0 && buffer.getLine(first)?.isWrapped) first--;
  for (let y = first; y < buffer.length; y++) {
    const line = buffer.getLine(y);
    if (!line) break;
    last = y;
    if (y === row) index = text.length + visibleRow(current, column).length;
    text += visibleRow(line);
    if (!buffer.getLine(y + 1)?.isWrapped) break;
  }
  const hit = sessionLinks(text, scope).find(link => link.start <= index && index < link.end);
  if (hit && (sessionViff(hit.path)?.startsWith('Debate - ') || hit.path === debatePickerLabel)) return hit.path;
  // Codex also wraps a label at word boundaries using real line breaks on narrow screens.
  if (!text.includes('Debate - ') && (first === 0 || !text.trim())) return hit?.path;
  let offset = index, joined = text.trimEnd();
  for (let i = first - 1; i >= Math.max(0, first - 3) && !joined.includes('Debate - '); i--) {
    const line = visibleRow(buffer.getLine(i)!).trimEnd();
    if (!line.trim()) break;
    const indent = joined.length - joined.trimStart().length;
    offset += line.length + 1 - indent;
    joined = line + ' ' + joined.trimStart();
  }
  if (joined.includes('Debate - ')) {
    for (let i = last + 1; i < Math.min(buffer.length, last + 4) && !joined.includes('.viff'); i++) {
      const line = visibleRow(buffer.getLine(i)!).trim();
      if (!line) break;
      joined += ' ' + line;
    }
    const wrapped = fileLinks(joined, scope).find(link => link.start <= offset && offset < link.end && link.path.startsWith('Debate - '));
    if (wrapped) return wrapped.path;
  }
  return hit?.path;
}

// Live Codex renders Markdown as an OSC 8 file URL, often with the terminal host's
// name. Never follow that host or absolute path. Use only a visible, matching
// debate filename and let the workspace's Viff service resolve it.
export function terminalLinkPath(terminal: Terminal, uri: string, range: IBufferRange, scope: SessionScope) {
  if (/^file:\/\//i.test(uri)) {
    try {
      const url = new URL(uri);
      const name = decodeURIComponent(url.pathname.slice(url.pathname.lastIndexOf('/') + 1));
      if (name.startsWith('Debate - ') && /\.viff$/i.test(name)) {
        if (url.search || url.hash || /[\\/]/.test(name) || !sessionViff(name)) return;
        // xterm reports one-based buffer positions, including scrollback.
        const label = pathAt(terminal, range.start.x - 1, range.start.y - 1 - terminal.buffer.active.viewportY, scope);
        if (label === debatePickerLabel) return debatePickerLabel;
        return label === name ? name : undefined;
      }
    } catch { return; }
  }
  return sessionPath(uri, scope);
}

export function attachSessionFiles(terminal: Terminal, open: (path: string) => void, scope: SessionScope) {
  const screen = terminal.element!.querySelector<HTMLElement>('.xterm-screen')!;
  const osc = new Set<string>();
  let previous: string[] = [];
  const listener = terminal.parser.registerOscHandler(8, data => {
    const uri = data.slice(data.indexOf(';') + 1);
    // Host-qualified links are candidates for the Files panel only, where
    // downloadCandidates can check them against the actual workspace root.
    const path = sessionPath(uri, scope) ?? (uri.length <= 1000 && /^file:\/\/[^/]/i.test(uri) ? uri : undefined);
    if (path) {
      osc.delete(path); osc.add(path);
      if (osc.size > 100) osc.delete(osc.values().next().value!);
    }
    return false;
  });
  const at = (e: MouseEvent) => {
    const bounds = screen.getBoundingClientRect();
    const col = Math.floor((e.clientX - bounds.left) * terminal.cols / bounds.width);
    const row = Math.floor((e.clientY - bounds.top) * terminal.rows / bounds.height);
    if (col >= 0 && col < terminal.cols && row >= 0 && row < terminal.rows) return pathAt(terminal, col, row, scope);
  };
  // xterm's OSC 8 linkifier runs on the screen before us. Let it activate the
  // real URI, even when the visible label also looks like a file path.
  const hyperlink = () => screen.classList.contains('xterm-cursor-pointer');
  let down: { x: number; y: number; path: string } | undefined;
  const cancel = () => { down = undefined; };
  // A tap may synthesize a hover before the press. Check that one move only,
  // so a desktop mouse doesn't scan a wrapped terminal line on every pixel.
  let afterTouch = false;
  const touchEnd = () => { afterTouch = true; };
  const move = (e: MouseEvent) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) cancel();
    if (!afterTouch) return;
    afterTouch = false;
    if (!e.buttons && terminal.modes.mouseTrackingMode === 'any' && (hyperlink() || at(e))) e.stopPropagation();
  };
  const start = (e: MouseEvent) => {
    afterTouch = false;
    cancel();
    if (e.button !== 0 || e.shiftKey) return;
    if (!hyperlink()) {
      const path = at(e);
      if (!path) return;
      if (!terminal.hasSelection()) down = { x: e.clientX, y: e.clientY, path };
    }
    // The parent sends a press to mouse-aware apps and installs a document
    // release handler on mousedown. Waiting for click lets the host open it too.
    if (terminal.modes.mouseTrackingMode !== 'none') {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const end = (e: MouseEvent) => {
    const press = down;
    cancel();
    if (!press || e.button !== 0 || e.shiftKey || terminal.hasSelection() || hyperlink() ||
      Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8 || at(e) !== press.path) return;
    open(press.path);
  };
  screen.addEventListener('touchend', touchEnd);
  screen.addEventListener('mousemove', move);
  screen.addEventListener('mousedown', start);
  screen.addEventListener('mouseup', end);
  screen.addEventListener('mouseleave', cancel);
  return {
    list: (replies: string[] = []) => {
      const { normal, active } = terminal.buffer;
      const paths = (text: string) => fileLinks(text, scope).map(link => link.path);
      // A full-screen viewer can hide the original transcript on a phone.
      const sources = [terminalCopyText(normal).text, ...(active === normal ? [] : [terminalCopyText(active).text]), ...replies];
      // A snapshot resets the screen before repainting. Remember only bounded
      // suggestions for this terminal, never grants or verification results.
      const latest = [...osc].reverse().concat(sources.flatMap(paths).reverse());
      previous = [...new Set([...latest, ...previous])].slice(0, 100);
      return previous;
    },
    dispose() {
      listener.dispose();
      screen.removeEventListener('touchend', touchEnd);
      screen.removeEventListener('mousemove', move);
      screen.removeEventListener('mousedown', start);
      screen.removeEventListener('mouseup', end);
      screen.removeEventListener('mouseleave', cancel);
    },
  };
}
