import type { IParser } from '@xterm/xterm';

/** The persistent runtime answers queries. Rendering/replaying output must never send a second reply. */
export function suppressViewQueryReplies(parser: IParser) {
  const handlers = [
    ...[undefined, '?', '>', '='].flatMap(prefix => ['n', 'c', 'u'].map(final =>
      parser.registerCsiHandler({ prefix, final }, () => final !== 'u' || prefix !== undefined))),
    parser.registerCsiHandler({ final: 't' }, params => [13, 14, 15, 16, 18, 19, 20, 21].includes(Number(params[0]))),
    parser.registerCsiHandler({ prefix: '?', intermediates: '$', final: 'p' }, () => true),
    parser.registerCsiHandler({ intermediates: '$', final: 'p' }, () => true),
    parser.registerEscHandler({ final: 'Z' }, () => true),
    parser.registerDcsHandler({ intermediates: '$', final: 'q' }, () => true),
    ...[10, 11, 12].map(identifier => parser.registerOscHandler(identifier, data => data === '?')),
    // Clipboard access is an explicit application action, never an effect of terminal replay.
    parser.registerOscHandler(52, () => true),
  ];
  return () => { for (const handler of handlers) handler.dispose(); };
}
