// Connection and navigation policy for the desktop shell. Pure functions: no Electron imports.
export const bundledOrigin = 'viffr://desktop';
export const bundledPage = `${bundledOrigin}/index.html`;

export function validatePort(port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Use a Viffr web port between 1024 and 65535.');
  return port;
}

export function serviceUrl(port) {
  return `http://localhost:${port}/`;
}

function parse(url) {
  try {
    const parsed = new URL(url);
    return parsed.username || parsed.password ? undefined : parsed;
  } catch { return undefined; }
}

/** Startup assets shipped inside the application. */
export function isBundled(url) {
  const parsed = parse(url);
  return parsed?.protocol === 'viffr:' && parsed.host === 'desktop';
}

/** Only the selected loopback web port; never the private API port or another host. */
export function isService(url, selected) {
  const parsed = parse(url);
  return selected >= 1024 && parsed?.protocol === 'http:' && parsed.hostname === 'localhost' && parsed.port === String(selected);
}

export function canNavigate(url, selected) {
  return isBundled(url) || isService(url, selected);
}

/** Web links leave the app and open in the user's browser. */
export function isExternal(url, selected) {
  const parsed = parse(url);
  return (parsed?.protocol === 'http:' || parsed?.protocol === 'https:') && !isService(url, selected);
}

export function microphoneRequest(details, port) {
  return details.isMainFrame === true && isService(details.requestingUrl, port) &&
    details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio';
}
