import {
  Compartment,
  EditorState,
  StateEffect,
  StateField,
  Transaction,
} from '@codemirror/state';
import { Decoration, EditorView, WidgetType, keymap } from '@codemirror/view';
import { Lexer } from 'marked';

class InlinePicture extends WidgetType {
  constructor(src, alt) {
    super();
    this.src = src;
    this.alt = alt;
  }
  eq(other) {
    return this.src === other.src && this.alt === other.alt;
  }
  toDOM() {
    const img = document.createElement('img');
    img.className = 'writing-picture';
    img.src = this.src;
    img.alt = this.alt;
    return img;
  }
}
class PeerCaret extends WidgetType {
  constructor(name) {
    super();
    this.name = name;
  }
  eq(other) {
    return this.name === other.name;
  }
  toDOM() {
    const caret = document.createElement('span');
    caret.className = 'writing-peer';
    caret.dataset.name = this.name;
    return caret;
  }
}
const classPattern =
  /^ms-(?:font-(?:sans|serif|mono)|size-(?:14|18|24|32)|ink-(?:black|blue|red|green|purple))$/;
export function presentation(doc) {
  const source = doc.toString(),
    blocks = Lexer.lex(source);
  const displayed = [],
    hidden = [];
  const hide = (a, b, widget) => {
    if (b <= a) return;
    const range = Decoration.replace(widget ? { widget } : {}).range(a, b);
    hidden.push(range);
    displayed.push(range);
  };
  const mark = (a, b, cls) => {
    if (b > a) displayed.push(Decoration.mark({ class: cls }).range(a, b));
  };
  function inline(tokens, offset) {
    const stack = [];
    for (const t of tokens ?? []) {
      const a = offset,
        b = a + t.raw.length;
      offset = b;
      if (['strong', 'em', 'del', 'codespan'].includes(t.type)) {
        const n =
          t.type === 'codespan'
            ? t.raw.match(/^`+/)[0].length
            : t.type === 'em'
              ? 1
              : 2;
        hide(a, a + n);
        hide(b - n, b);
        mark(a + n, b - n, 'writing-' + t.type);
        if (t.tokens) inline(t.tokens, a + n);
      } else if (t.type === 'html') {
        const open = t.raw.match(
          /^<(mark|span|em|strong)(?: class="([^"]+)")?>$/i,
        );
        const close = t.raw.match(/^<\/(mark|span|em|strong)>$/i);
        if (open && (open[1] !== 'span' || classPattern.test(open[2] ?? ''))) {
          stack.push({
            tag: open[1],
            start: a,
            end: b,
            cls:
              open[2] ||
              (open[1] === 'mark' ? 'writing-highlight' : 'writing-' + open[1]),
          });
        } else if (close && stack.at(-1)?.tag === close[1]) {
          const item = stack.pop();
          hide(item.start, item.end);
          hide(a, b);
          mark(item.end, a, item.cls);
        }
      } else if (
        t.type === 'image' &&
        /^data:image\/(?:png|webp|jpeg);base64,/i.test(t.href)
      ) {
        hide(a, b, new InlinePicture(t.href, t.text));
      } else if (t.type === 'link' && t.raw.startsWith('[')) {
        const n = t.raw.indexOf(']');
        if (n > 0) {
          hide(a, a + 1);
          hide(a + n, b);
          mark(a + 1, a + n, 'writing-link');
          inline(t.tokens, a + 1);
        }
      }
    }
  }
  const lexer = new Lexer();
  lexer.tokens.links = blocks.links;
  let pos = 0;
  for (const t of blocks) {
    const a = source.indexOf(t.raw, pos);
    if (a < 0) continue;
    pos = a + t.raw.length;
    if (t.type === 'paragraph' || t.type === 'heading') {
      const start = a + t.raw.indexOf(t.text);
      if (t.type === 'heading' && start > a) {
        hide(a, start);
        mark(start, start + t.text.length, 'writing-heading');
      }
      inline(t.tokens, start);
    }
    if (['list', 'blockquote', 'table'].includes(t.type)) {
      let lineStart = a;
      for (const line of t.raw.split('\n')) {
        inline(lexer.inlineTokens(line), lineStart);
        lineStart += line.length + 1;
      }
    }
    if (
      t.type === 'def' &&
      /^picture-[\w-]+$/i.test(t.tag) &&
      /^data:image\//.test(t.href)
    )
      hide(a, a + t.raw.trimEnd().length);
  }
  return {
    decorations: Decoration.set(displayed, true),
    atomic: Decoration.set(hidden, true),
  };
}
const appearance = StateField.define({
  create: (s) => presentation(s.doc),
  update: (previous, tr) =>
    tr.docChanged ? presentation(tr.newDoc) : previous,
  provide: (f) => [
    EditorView.decorations.from(f, (x) => x.decorations),
    EditorView.atomicRanges.of((v) => v.state.field(f).atomic),
  ],
});
const awareness = StateEffect.define();
const peers = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(awareness)) return e.value;
    return value.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function createWritingEditor({
  parent,
  input,
  edit,
  selectionChanged,
  undo,
  wrap,
  composition,
  paste,
  notice,
}) {
  const access = new Compartment();
  const editable = (yes) => [
    EditorState.readOnly.of(!yes),
    EditorView.editable.of(yes),
  ];
  let enabled = false,
    active = true,
    own = false;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      extensions: [
        EditorState.transactionFilter.of((tr) => {
          if (!own && tr.docChanged && tr.newDoc.length > 100000) {
            notice(new Error('The document limit is 100,000 characters.'));
            return [];
          }
          return tr;
        }),
        appearance,
        peers,
        access.of(editable(false)),
        EditorView.lineWrapping,
        EditorView.cspNonce.of(
          document.querySelector('meta[name=editor-nonce]').content,
        ),
        EditorView.contentAttributes.of({
          'aria-label': 'Document text',
          role: 'textbox',
          'aria-multiline': 'true',
        }),
        keymap.of(
          ['Mod-z', 'Mod-Shift-z', 'Mod-y', 'Mod-b', 'Mod-i'].map((key, i) => ({
            key,
            run: () => {
              if (!enabled) return false;
              if (i < 3) undo(i !== 0);
              else wrap(i === 3 ? 'bold' : 'italic');
              return true;
            },
          })),
        ),
        EditorView.domEventHandlers({
          compositionstart: () => {
            composition(true);
          },
          compositionend: () => {
            queueMicrotask(() => composition(false));
          },
          paste: (e) => paste(e),
        }),
        EditorView.updateListener.of((u) => {
          if (own || !active) return;
          const sel = u.state.selection.main;
          if (u.docChanged) {
            input.value = u.state.doc.toString();
            edit();
          }
          input.setSelectionRange(
            sel.from,
            sel.to,
            sel.anchor > sel.head ? 'backward' : 'forward',
          );
          if (u.selectionSet || u.docChanged || u.focusChanged)
            selectionChanged();
        }),
      ],
    }),
  });
  function dispatch(spec) {
    own = true;
    try {
      view.dispatch(spec);
    } finally {
      own = false;
    }
  }
  return {
    get active() {
      return active;
    },
    get focused() {
      return view.hasFocus;
    },
    selectMode(on) {
      active = on;
      parent.hidden = !on;
      input.parentElement.hidden = on;
    },
    setEditable(on) {
      if (enabled !== on) {
        enabled = on;
        dispatch({ effects: access.reconfigure(editable(on)) });
      }
    },
    update(value, selection) {
      if (!active) return;
      const old = view.state.doc.toString();
      let changes;
      if (old !== value) {
        let start = 0,
          end = 0;
        while (
          start < old.length &&
          start < value.length &&
          old[start] === value[start]
        )
          start++;
        while (
          end < old.length - start &&
          end < value.length - start &&
          old[old.length - 1 - end] === value[value.length - 1 - end]
        )
          end++;
        changes = {
          from: start,
          to: old.length - end,
          insert: value.slice(start, value.length - end),
        };
      }
      if (changes || selection)
        dispatch({
          changes,
          selection,
          annotations: Transaction.addToHistory.of(false),
        });
    },
    focus() {
      view.focus();
    },
    showPeers(list, replica) {
      if (!active) return;
      const ranges = [];
      for (const peer of list) {
        const r = replica?.resolve(peer.cursor);
        if (!r || Math.max(r.start, r.end) > view.state.doc.length) continue;
        if (r.start !== r.end)
          ranges.push(
            Decoration.mark({ class: 'writing-peer-selection' }).range(
              Math.min(r.start, r.end),
              Math.max(r.start, r.end),
            ),
          );
        ranges.push(
          Decoration.widget({
            widget: new PeerCaret(peer.name),
            side: 1,
          }).range(r.end),
        );
      }
      dispatch({ effects: awareness.of(Decoration.set(ranges, true)) });
    },
  };
}
