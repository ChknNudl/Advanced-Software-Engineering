import type MarkdownIt from 'markdown-it';

// The type of a markdown-it parser object (an instance, not the class itself).
type Md = InstanceType<typeof MarkdownIt>;

/** What the tokenizer extracts from one poll block. */
export type PollData = { question: string; options: string[] };

/** Grammar limits from ADR 003. */
export const POLL_LIMITS = {
  question: 200,
  option: 100,
  minOptions: 2,
  maxOptions: 10,
} as const;

const OPEN = ':::poll';
const CLOSE = ':::';

export function pollPlugin(md: Md): void {
  // TOKENIZER: markdown-it calls this at the start of every block.
  // It returns true if it recognised a poll, false to let other rules try.
  md.block.ruler.before(
    'fence',
    'pollBlock',
    (state, startLine, endLine, silent) => {
      // The text of one line, without the indentation markdown-it tracks separately.
      const read = (line: number): string =>
        state.src
          .slice(state.bMarks[line] + state.tShift[line], state.eMarks[line])
          .trim();

      // Four or more spaces of indentation is a code block, not a poll.
      if (state.sCount[startLine] - state.blkIndent >= 4) return false;

      // 1. Opening line:  :::poll "question"
      const header = read(startLine);
      if (!header.startsWith(OPEN)) return false;
      const afterKeyword = header.slice(OPEN.length);
      if (afterKeyword[0] !== ' ' && afterKeyword[0] !== '\t') return false;
      const quoted = afterKeyword.trim();
      if (
        quoted.length < 2 ||
        !quoted.startsWith('"') ||
        !quoted.endsWith('"')
      ) {
        return false;
      }
      const question = quoted.slice(1, -1).trim();
      if (question === '' || question.length > POLL_LIMITS.question) {
        return false;
      }

      // 2. Option lines ("- text") until the closing ":::" line.
      const options: string[] = [];
      let line = startLine + 1;
      for (; line < endLine; line++) {
        if (state.sCount[line] < state.blkIndent) return false;
        const text = read(line);
        if (text === CLOSE) break;
        if (!text.startsWith('- ')) return false;
        const option = text.slice(2).trim();
        if (option === '' || option.length > POLL_LIMITS.option) return false;
        options.push(option);
        if (options.length > POLL_LIMITS.maxOptions) return false;
      }

      // 3. Validate: we must have found the closing fence and enough options.
      if (line >= endLine) return false;
      if (options.length < POLL_LIMITS.minOptions) return false;

      // In "silent" mode markdown-it only asks "would you match here?".
      if (silent) return true;

      // 4. Add one leaf node of our own type to the token stream.
      const token = state.push('pollBlock', '', 0);
      token.block = true;
      token.map = [startLine, line + 1];
      token.meta = { question, options } satisfies PollData;
      state.line = line + 1; // continue parsing after the closing fence
      return true;
    },
    // Let a poll start right after a paragraph, quote or list without a blank line.
    { alt: ['paragraph', 'reference', 'blockquote', 'list'] },
  );

  // RENDERER: turns a pollBlock token into HTML. Text is escaped, never trusted.
  md.renderer.rules.pollBlock = (tokens, idx) => {
    const { question, options } = tokens[idx].meta as PollData;
    const items = options
      .map((option) => `<li>${md.utils.escapeHtml(option)}</li>`)
      .join('');
    return (
      '<div class="poll">' +
      `<p class="poll-question">${md.utils.escapeHtml(question)}</p>` +
      `<ol class="poll-options">${items}</ol>` +
      '</div>\n'
    );
  };
}
