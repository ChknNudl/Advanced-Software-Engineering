import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from '../src/markdown.js';

test('renders headings, emphasis and strikethrough', () => {
  const html = renderMarkdown('# Title\n\n**bold** ~~gone~~');
  assert(html.includes('<h1>Title</h1>'));
  assert(html.includes('<strong>bold</strong>'));
  assert(html.includes('<del>gone</del>'));
});

test('removes scripts and unsafe links', () => {
  const html = renderMarkdown(
    '<script>alert(1)</script>\n\n[click](javascript:alert(1))',
  );
  assert(!html.includes('<script'));
  assert(!html.includes('href'));
});

test('keeps the language class on fenced code', () => {
  const html = renderMarkdown('```js\nlet a = 1;\n```');
  assert(html.includes('<code class="language-js">'));
});
