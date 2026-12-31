type Key = Pick<KeyboardEvent, 'type' | 'key' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>;

/** Whether the browser's keyboard follows macOS conventions (Cmd, not Ctrl, for clipboard shortcuts).
 * This is the viewer's OS, which may differ from the host running the terminal. */
export function browserIsMac(nav: Pick<Navigator, 'platform' | 'userAgent'> = navigator) {
  return /Mac|iPhone|iPad|iPod/.test(nav.platform || nav.userAgent);
}

/** Ctrl+V and Ctrl+Shift+V paste on Linux and Windows, as in other terminals there. xterm would
 * otherwise send ^V and cancel the browser's paste. macOS pastes with Cmd+V and keeps Ctrl+V as ^V. */
export function isTerminalPasteKey(event: Key, mac: boolean) {
  return !mac && event.type === 'keydown' && event.ctrlKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === 'v';
}
