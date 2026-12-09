import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { createStore } from '../src/store.js';
import { listPolls } from '../src/poll-plugin.js';

type Store = ReturnType<typeof createStore>;
const SOURCE = ':::poll "Backend?"\n- Node.js\n- Go\n- Python\n:::';

function setup() {
  const store = createStore(':memory:');
  const alice = store.addUser('a@test.invalid', 'Alice', 'unused');
  const bob = store.addUser('b@test.invalid', 'Bob', 'unused');
  const doc = store.create('Poll document', alice.id, SOURCE);
  const [poll] = listPolls(SOURCE);
  return { store, alice, bob, doc, poll };
}
function votes(store: Store, id: number) {
  const y = store.state(id);
  try {
    return y.getMap('polls').toJSON();
  } finally {
    y.destroy();
  }
}
function fork(store: Store, id: number) {
  const y = store.state(id);
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(y));
  y.destroy();
  return copy;
}

test('each user holds one vote and can change it', () => {
  const { store, alice, bob, doc, poll } = setup();
  assert.ok(store.vote(doc.id, poll.id, alice.id, 0));
  assert.ok(store.vote(doc.id, poll.id, alice.id, 2)); // changes, does not add
  assert.ok(store.vote(doc.id, poll.id, bob.id, 2));
  assert.deepEqual(votes(store, doc.id), {
    [poll.id]: { [alice.id]: 2, [bob.id]: 2 },
  });
});

test('votes for unknown polls or out-of-range options are rejected', () => {
  const { store, alice, doc, poll } = setup();
  assert.equal(store.vote(doc.id, 'nosuchpoll', alice.id, 0), null);
  for (const option of [-1, 3, 1.5])
    assert.equal(store.vote(doc.id, poll.id, alice.id, option), null);
  assert.deepEqual(votes(store, doc.id), {});
});

test('updates that write votes directly are rejected; text edits still apply', () => {
  const { store, doc } = setup();
  const forger = fork(store, doc.id);
  const forgerMark = Y.encodeStateVector(forger);
  forger.getMap('polls').set('forged', 'hack');
  const forged = Y.encodeStateAsUpdate(forger, forgerMark);
  assert.throws(() => store.apply(doc.id, forged), /Votes can only be changed/);
  assert.deepEqual(votes(store, doc.id), {});

  const editor = fork(store, doc.id);
  const mark = Y.encodeStateVector(editor);
  editor.getText('markdown').insert(0, 'Hello ');
  const edit = Y.encodeStateAsUpdate(editor, mark);
  assert.ok(store.apply(doc.id, edit).markdown.startsWith('Hello '));
  forger.destroy();
  editor.destroy();
});

test('saving the document keeps its votes', () => {
  const { store, alice, doc, poll } = setup();
  store.vote(doc.id, poll.id, alice.id, 1);
  assert.ok(store.save(doc.id, 'Poll document', SOURCE + '\n\nMore text', 1));
  assert.deepEqual(votes(store, doc.id), { [poll.id]: { [alice.id]: 1 } });
});

test('poll ids are stable, and repeated questions get distinct ids', () => {
  const [first] = listPolls(SOURCE);
  const [moved] = listPolls('Some text above\n\n' + SOURCE);
  assert.equal(first.id, moved.id);
  const [a, b] = listPolls(SOURCE + '\n\n' + SOURCE);
  assert.notEqual(a.id, b.id);
});
