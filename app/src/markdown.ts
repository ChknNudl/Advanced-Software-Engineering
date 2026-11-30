import MarkdownIt from 'markdown-it';
import sanitizeHtml from 'sanitize-html';
const parser = new MarkdownIt({
  html: true, // marked let raw HTML through; sanitize-html below still strips anything unsafe
  linkify: true, // turn bare URLs into links, like marked did
});
parser.renderer.rules.s_open = () => '<del>';
parser.renderer.rules.s_close = () => '</del>';
export function renderMarkdown(markdown: string): string {
  return sanitizeHtml(parser.render(markdown), {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat(['h1', 'h2', 'del']),
    allowedAttributes: { a: ['href', 'title'], code: ['class'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
  });
}
