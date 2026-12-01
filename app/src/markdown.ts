import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
export function renderMarkdown(markdown: string): string {
  return sanitizeHtml(marked.parse(markdown, { async: false }), {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat([
      'h1',
      'h2',
      'del',
      'mark',
      'img',
    ]),
    allowedAttributes: {
      a: ['href', 'title'],
      code: ['class'],
      span: ['class'],
      img: ['src', 'alt'],
    },
    allowedClasses: {
      span: [
        'ms-font-sans',
        'ms-font-serif',
        'ms-font-mono',
        'ms-size-14',
        'ms-size-18',
        'ms-size-24',
        'ms-size-32',
        'ms-ink-black',
        'ms-ink-blue',
        'ms-ink-green',
        'ms-ink-red',
        'ms-ink-purple',
      ],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: { img: ['data'] },
    exclusiveFilter: (frame) =>
      frame.tag === 'img' &&
      !/^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(
        frame.attribs.src ?? '',
      ),
    allowProtocolRelative: false,
  });
}
