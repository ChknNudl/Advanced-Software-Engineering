import { test } from 'node:test';
import assert from 'node:assert/strict';
import MarkdownIt from 'markdown-it';
import { pollPlugin } from '../src/poll-plugin.js';
import { renderMarkdown } from '../src/markdown.js';

const md = new MarkdownIt({ html: true }).use(pollPlugin);
const polls = (source: string) =>
  md.parse(source, {}).filter((token) => token.type === 'pollBlock');

test('parses the poll from the brief into one pollBlock node', () => {
  const found = polls(
    ':::poll "What should our backend be?"\n- Node.js\n- Go\n- Python\n:::',
  );
  assert.equal(found.length, 1);
  assert.equal(found[0].meta?.question, 'What should our backend be?');
  assert.deepEqual(found[0].meta?.options, ['Node.js', 'Go', 'Python']);
  assert.match(found[0].meta?.id, /^[a-f0-9]{12}$/);
});

test('a block without a closing fence stays ordinary Markdown', () => {
  const source = ':::poll "Q"\n- A\n- B';
  assert.equal(polls(source).length, 0);
  assert(md.render(source).includes('<li>A</li>'));
});

test('rejects too few options, unquoted questions and blank lines', () => {
  assert.equal(polls(':::poll "Q"\n- A\n:::').length, 0);
  assert.equal(polls(':::poll Q\n- A\n- B\n:::').length, 0);
  assert.equal(polls(':::poll "Q"\n- A\n\n- B\n:::').length, 0);
});

test('a poll can sit between paragraphs and two can share a document', () => {
  const html = md.render('Intro\n:::poll "Q"\n- A\n- B\n:::\nOutro');
  assert(html.includes('Intro') && html.includes('Outro'));
  assert.equal(
    polls(':::poll "One"\n- A\n- B\n:::\n\n:::poll "Two"\n- C\n- D\n:::')
      .length,
    2,
  );
});

test('question and options are escaped, never injected as HTML', () => {
  const html = md.render(
    ':::poll "<img src=x onerror=alert(1)>"\n- <script>alert(1)</script>\n- B\n:::',
  );
  assert(!html.includes('<img'));
  assert(!html.includes('<script'));
  assert(html.includes('&lt;img'));
});

test('poll markup survives the sanitiser, unsafe markup does not', () => {
  const html = renderMarkdown(':::poll "Q?"\n- A\n- B\n:::');
  assert(html.includes('<div class="poll" data-poll-id="'));
  assert(html.includes('<ol class="poll-options">'));
  const unsafe = renderMarkdown(
    ':::poll "<img src=x onerror=alert(1)>"\n- A\n- B\n:::',
  );
  assert(!unsafe.includes('<img'));
});

test('a poll in a list item does not swallow neighbouring list items', () => {
  const source =
    '- :::poll "Q"\n  - A\n  - B\n- Next item\n- Another item\n:::';
  assert.equal(polls(source).length, 0);
  const html = md.render(source);
  assert(!html.includes('class="poll"'));
  assert(html.includes('Next item'));
  assert(html.includes('Another item'));
});

test('a closed poll in a list item works and leaves siblings alone', () => {
  const source = '- Before\n- :::poll "Q"\n  - A\n  - B\n  :::\n- After';
  const found = polls(source);
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].meta?.options, ['A', 'B']);
  const html = md.render(source);
  assert(html.includes('Before'));
  assert(html.includes('After'));
});
