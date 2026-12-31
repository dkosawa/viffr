import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentProps, MouseEvent, ReactNode } from 'react';
import Markdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeSlug from 'rehype-slug';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import { withoutFrontMatter } from './documents.ts';
import './viff-document.css';

/** Raw HTML may format a document but not act in the app: no scripts, handlers, styles or frames. Math is rendered after this. */
const schema = { ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), 'mark', 'u', 'abbr', 'figure', 'figcaption'],
  attributes: { ...defaultSchema.attributes, abbr: ['title'], code: [['className', /^language-./, 'math-inline', 'math-display']] } };

interface HastNode { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: HastNode[] }
const CALLOUTS: Record<string, string> = { NOTE: 'Note', TIP: 'Tip', IMPORTANT: 'Important', WARNING: 'Warning', CAUTION: 'Caution' };
/** GitHub-style `> [!NOTE]` blockquotes become titled callouts. */
function rehypeCallouts() {
  const visit = (node: HastNode) => {
    node.children?.forEach(visit);
    if (node.tagName !== 'blockquote') return;
    const paragraph = node.children?.find(child => child.type === 'element'), text = paragraph?.tagName === 'p' ? paragraph.children?.[0] : undefined;
    const match = text?.type === 'text' ? /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/.exec(text.value ?? '') : null;
    if (!match || !text || !paragraph) return;
    text.value = text.value!.slice(match[0].length);
    if (!text.value && paragraph.children![1]?.tagName === 'br') paragraph.children!.splice(0, 2);
    node.properties = { ...node.properties, className: ['viff-callout', `viff-callout-${match[1]!.toLowerCase()}`] };
    node.children!.unshift({ type: 'element', tagName: 'p', properties: { className: ['viff-callout-title'] }, children: [{ type: 'text', value: CALLOUTS[match[1]!]! }] });
  };
  return (tree: HastNode) => visit(tree);
}
interface MdastNode { type: string; value?: string; data?: unknown; position?: { start: { offset?: number } }; children?: MdastNode[] }
/** A paragraph that is only `$$…$$` on one line is an equation, though Markdown parses it as inline math. */
function remarkDisplayEquations() {
  return (tree: MdastNode, file: { toString(): string }) => {
    const source = file.toString();
    const visit = (node: MdastNode) => {
      node.children?.forEach((child, index) => {
        const only = child.type === 'paragraph' && child.children?.length === 1 ? child.children[0] : undefined;
        if (only?.type === 'inlineMath' && source.startsWith('$$', only.position?.start.offset ?? -1))
          node.children![index] = { type: 'math', value: only.value, data: { hName: 'pre', hChildren: [{ type: 'element', tagName: 'code', properties: { className: ['language-math', 'math-display'] }, children: [{ type: 'text', value: only.value }] }] } };
        else visit(child);
      });
    };
    visit(tree);
  };
}
const remarkPlugins = [remarkGfm, remarkMath, remarkDisplayEquations] as ComponentProps<typeof Markdown>['remarkPlugins'];
const rehypePlugins = [rehypeRaw, [rehypeSanitize, schema], rehypeSlug, [rehypeKatex, { throwOnError: false, strict: 'ignore' }], [rehypeHighlight, { detect: false }], rehypeCallouts] as ComponentProps<typeof Markdown>['rehypePlugins'];

function CodeBlock({ children }: { children?: ReactNode }) {
  const pre = useRef<HTMLPreElement>(null), [copied, setCopied] = useState<'' | 'Copied' | 'Copy failed'>('');
  const [language, setLanguage] = useState('');
  useLayoutEffect(() => { setLanguage(/(?:^|\s)language-([\w+#.-]+)/.exec(pre.current?.querySelector('code')?.className ?? '')?.[1] ?? ''); }, [children]);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(''), 1600); return () => clearTimeout(timer); }, [copied]);
  return <figure className="viff-code"><figcaption><span>{language || 'text'}</span><button type="button" onClick={() => void navigator.clipboard.writeText(pre.current?.textContent ?? '').then(() => setCopied('Copied'), () => setCopied('Copy failed'))}>{copied || 'Copy'}</button></figcaption><pre ref={pre}>{children}</pre></figure>;
}
function DocumentImage({ src, alt, loadImage }: { src?: string; alt?: string; loadImage: Loader }) {
  const [state, setState] = useState<{ url?: string; failed?: string }>({});
  useEffect(() => {
    if (!src) return;
    let active = true;
    loadImage(src).then(url => { if (active) setState(url ? { url } : { failed: /^https?:/i.test(src) ? 'external' : 'unavailable' }); }, failure => { if (active) setState({ failed: failure instanceof Error ? failure.message : 'unavailable' }); });
    return () => { active = false; };
  }, [src, loadImage]);
  if (state.url) return <span className="viff-image"><img src={state.url} alt={alt ?? ''}/>{alt && <span className="viff-image-caption">{alt}</span>}</span>;
  if (state.failed === 'external' && src) return <a className="viff-image-missing" href={src} target="_blank" rel="noopener noreferrer">{alt || 'Image'} ↗ <small>not loaded from other sites</small></a>;
  if (state.failed) return <span className="viff-image-missing">{alt || src} <small>image unavailable</small></span>;
  return <span className="viff-image-loading" aria-label={`Loading ${alt ?? 'image'}`}/>;
}
type Loader = (source: string) => Promise<string | null>;
interface Heading { id: string; text: string; level: number }

/** A Markdown document, typeset for reading. Only `text` and `loadImage` cause a new render, so refreshes don't reparse it. */
const ViffDocument = memo(function ViffDocument({ text, loadImage }: { text: string; loadImage: Loader }) {
  const root = useRef<HTMLDivElement>(null), [headings, setHeadings] = useState<Heading[]>([]);
  useLayoutEffect(() => {
    setHeadings([...(root.current?.querySelectorAll<HTMLElement>('.viff-prose h1[id],.viff-prose h2[id],.viff-prose h3[id]') ?? [])].map(item => ({ id: item.id, text: item.textContent ?? '', level: Number(item.tagName[1]) })));
  }, [text]);
  const jump = (event: MouseEvent, id: string) => {
    const target = [id, `user-content-${id}`].map(candidate => root.current?.querySelector(`#${CSS.escape(candidate)}`)).find(Boolean);
    event.preventDefault(); // In-page links stay in the document instead of changing the app's address.
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const sections = headings.filter(item => item.level > 1), top = Math.min(...sections.map(item => item.level));
  return <div className="viff-document" ref={root}><div className={`viff-document-layout${sections.length >= 4 ? ' has-contents' : ''}`}>
    <article className="viff-prose">
      <Markdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={{
        pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
        table: ({ children }) => <div className="viff-table"><table>{children}</table></div>,
        img: ({ src, alt }) => <DocumentImage src={typeof src === 'string' ? src : undefined} alt={alt} loadImage={loadImage}/>,
        a: ({ children, href }) => href?.startsWith('#') ? <a href={href} onClick={event => jump(event, decodeURIComponent(href.slice(1)))}>{children}</a> : <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
      }}>{withoutFrontMatter(text)}</Markdown>
    </article>
    {sections.length >= 4 && <nav className="viff-contents" aria-label="Contents"><strong>Contents</strong>{sections.map(item => <a key={item.id} href={`#${item.id}`} style={{ paddingLeft: `${(item.level - top) * 12 + 10}px` }} onClick={event => jump(event, item.id)}>{item.text}</a>)}</nav>}
  </div></div>;
});
export default ViffDocument;
