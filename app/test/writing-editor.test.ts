import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Text } from '@codemirror/state';
import { presentation } from '../public/writing-editor.js';

function visible(source: string) {
  const output = presentation(Text.of(source.split('\n')));
  let cursor = 0,
    result = '';
  for (let it = output.atomic.iter(); it.value; it.next()) {
    result += source.slice(cursor, it.from);
    if (it.value.spec.widget) result += '[image]';
    cursor = it.to;
  }
  return result + source.slice(cursor);
}
test('writing hides formatting and image data while preserving literal code', () => {
  const src =
    '# Notes\n\n<mark><span class="ms-ink-blue"><em>Hello. </em></span></mark>\n\n![Diagram][picture-id]\n\n[picture-id]: data:image/webp;base64,AAAA\n';
  assert.equal(visible(src).trim(), 'Notes\n\nHello. \n\n[image]');
  assert.equal(visible('- **Bold** and _italic_'), '- Bold and italic');
  assert.equal(visible('`<mark>literal</mark>`'), '<mark>literal</mark>');
});
