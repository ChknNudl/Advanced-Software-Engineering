import MarkdownIt from 'markdown-it';
import sanitizeHtml from 'sanitize-html';
import { pollPlugin } from './poll-plugin.js';
// One parser, created once when the server starts.
const parser = new MarkdownIt({
  html: true, // marked let raw HTML through; sanitize-html below still strips anything unsafe
  linkify: true, // turn bare URLs into links, like marked did
});
parser.use(pollPlugin);
// marked turned ~~text~~ into <del>; markdown-it uses <s>. Keep the old output.
parser.renderer.rules.s_open = () => '<del>';
parser.renderer.rules.s_close = () => '</del>';
export function renderMarkdown(markdown: string): string {
  return sanitizeHtml(parser.render(markdown), {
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
      div: ['class', 'data-poll-id'],
      p: ['class'],
      ol: ['class'],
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
      div: ['poll'],
      p: ['poll-question'],
      ol: ['poll-options'],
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
