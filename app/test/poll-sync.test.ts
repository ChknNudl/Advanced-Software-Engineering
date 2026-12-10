import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createApplication } from '../src/app.js';
import { listPolls } from '../src/poll-plugin.js';
import { Replica } from '../public/collaboration.js';

const ORIGIN = 'http://localhost:3000';
const SOURCE = ':::poll "Backend?"\n- Node.js\n- Go\n- Python\n:::';

type ServerMessage = {
  type: string;
  update?: string;
  ack?: number;
  error?: string;
};

async function until(check: () => boolean, what: string, ms = 4000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

async function start() {
  const dir = mkdtempSync(join(tmpdir(), 'marksync-poll-'));
  const app = createApplication(join(dir, 'test.sqlite'), ORIGIN);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const address = app.server.address();
  assert(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}`;

  async function signup(name: string) {
    const res = await fetch(url + '/api/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({
        email: `${name}@example.com`,
        name,
        password: 'a long test password',
      }),
    });
    assert.equal(res.status, 200);
    return res.headers.get('set-cookie')!.split(';')[0];
  }
  const aliceCookie = await signup('alice');
  const bobCookie = await signup('bob');
  const alice = app.store.user('alice@example.com')!;
  const bob = app.store.user('bob@example.com')!;
  const document = app.store.create('Poll document', alice.id, SOURCE);
  // Bob can open the document but is read-only.
  const link = app.store.createLink('document', document.id, 'read', alice.id);
  app.store.redeem(link.token, bob.id);
  const [poll] = listPolls(SOURCE);

  const clients: WebSocket[] = [];
  async function connect(cookie: string) {
    const replica = new Replica();
    const ws = new WebSocket(url.replace('http:', 'ws:') + '/ws', {
      headers: { cookie, origin: ORIGIN },
    });
    clients.push(ws);
    const client = {
      ws,
      replica,
      errors: [] as string[],
      closeCode: 0,
    };
    ws.on('message', (data) => {
      const message = JSON.parse(data.toString()) as ServerMessage;
      if (message.type === 'sync' && message.update)
        replica.receive(message.update, message.ack);
      if (message.type === 'poll-error' && message.error)
        client.errors.push(message.error);
    });
    ws.on('close', (code) => {
      client.closeCode = code;
    });
    await once(ws, 'open');
    ws.send(JSON.stringify(replica.joinMessage(document.id)));
    await until(() => replica.text.length > 0, 'the first sync');
    return client;
  }
  const shown = (client: { replica: Replica }) =>
    client.replica.doc.getMap('polls').toJSON();

  return {
    app,
    alice,
    bob,
    aliceCookie,
    bobCookie,
    document,
    poll,
    connect,
    shown,
    async close() {
      for (const ws of clients) ws.terminate();
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('votes from an editor and a read-only user reach every client, and a changed vote moves', async () => {
  const t = await start();
  try {
    const a = await t.connect(t.aliceCookie);
    const b = await t.connect(t.bobCookie);

    a.ws.send(JSON.stringify({ type: 'vote', pollId: t.poll.id, option: 0 }));
    await until(
      () => t.shown(a)[t.poll.id]?.[t.alice.id] === 0,
      "Alice's vote on her own screen",
    );
    await until(
      () => t.shown(b)[t.poll.id]?.[t.alice.id] === 0,
      "Alice's vote on Bob's screen",
    );

    // Bob is read-only and may still vote. The extra `user` field is ignored:
    // the server takes the voter from the session, so Bob cannot vote as Alice.
    b.ws.send(
      JSON.stringify({
        type: 'vote',
        pollId: t.poll.id,
        option: 2,
        user: t.alice.id,
      }),
    );
    await until(
      () => t.shown(a)[t.poll.id]?.[t.bob.id] === 2,
      "Bob's vote on Alice's screen",
    );

    // Alice changes her vote: it moves, it does not add a second one.
    a.ws.send(JSON.stringify({ type: 'vote', pollId: t.poll.id, option: 1 }));
    await until(
      () => t.shown(b)[t.poll.id]?.[t.alice.id] === 1,
      "Alice's changed vote on Bob's screen",
    );

    const expected = { [t.poll.id]: { [t.alice.id]: 1, [t.bob.id]: 2 } };
    assert.deepEqual(t.shown(a), expected);
    assert.deepEqual(t.shown(b), expected);
    assert.equal(a.closeCode, 0);
    assert.equal(b.closeCode, 0);
  } finally {
    await t.close();
  }
});

test('a vote for a missing poll or option gets an error and changes nothing', async () => {
  const t = await start();
  try {
    const a = await t.connect(t.aliceCookie);
    a.ws.send(JSON.stringify({ type: 'vote', pollId: t.poll.id, option: 9 }));
    await until(() => a.errors.length === 1, 'a poll-error for a bad option');
    a.ws.send(
      JSON.stringify({ type: 'vote', pollId: 'nosuchpoll', option: 0 }),
    );
    await until(() => a.errors.length === 2, 'a poll-error for a bad poll');
    assert.deepEqual(t.shown(a), {});
    assert.equal(a.closeCode, 0); // the connection stays open
  } finally {
    await t.close();
  }
});

test('a client that writes votes directly is disconnected and nothing is stored', async () => {
  const t = await start();
  try {
    const a = await t.connect(t.aliceCookie);
    a.replica.doc.transact(
      () => a.replica.doc.getMap('polls').set('forged', 'x'),
      'local',
    );
    const update = a.replica.batch();
    assert(update);
    a.ws.send(JSON.stringify({ type: 'update', ...update }));
    await until(() => a.closeCode === 1008, 'the forged update to be rejected');
    const y = t.app.store.state(t.document.id);
    try {
      assert.deepEqual(y.getMap('polls').toJSON(), {});
    } finally {
      y.destroy();
    }
  } finally {
    await t.close();
  }
});
