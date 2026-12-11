import { readFile } from 'node:fs/promises';
import { attachWritingTools, type AssistantConfig } from './writing-tools.js';
import { attachSemanticAuditor } from './semantic-auditor.js';
import { attachComments } from './comments.js';
import { community } from './community.js';
import express from 'express';
import { attachAccessRoutes } from './access-routes.js';
import rateLimit from 'express-rate-limit';
import { createServer } from 'node:http';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { attachPresence } from './presence.js';
import { digest, tokenFrom } from './session.js';
import { createStore } from './store.js';
import { renderMarkdown } from './markdown.js';

const derive = promisify(scrypt);
async function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex');
  const hash = (await derive(password, salt, 64)) as Buffer;
  return salt + ':' + hash.toString('hex');
}
async function matches(password: string, stored: string) {
  const [salt, expected] = stored.split(':');
  const actual = (await derive(password, salt, 64)) as Buffer;
  return timingSafeEqual(actual, Buffer.from(expected, 'hex'));
}
export function createApplication(
  database: string,
  origin: string,
  options: { heartbeatMs?: number; assistant?: AssistantConfig } = {},
) {
  const store = createStore(database);
  const app = express();
  const social = community(store);
  const server = createServer(app);
  const presence = attachPresence(server, store, origin, options.heartbeatMs);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.locals.editorNonce = randomBytes(16).toString('base64');
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'self'; script-src 'self'; style-src 'self' 'nonce-${res.locals.editorNonce}'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '512kb' }));
  app.use('/api', (req, res, next) => {
    if (
      !['GET', 'HEAD'].includes(req.method) &&
      req.headers.origin !== origin
    ) {
      res.status(403).json({ error: 'Untrusted request origin.' });
      return;
    }
    next();
  });
  const authLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many attempts. Try again in 15 minutes.' },
  });
  function issueCode(id: number) {
    const code = randomBytes(16).toString('hex');
    store.db
      .prepare(
        'INSERT OR REPLACE INTO recovery_codes(user_id,code_hash) VALUES (?,?)',
      )
      .run(id, digest(code));
    return code;
  }
  app.post('/api/reset-password', authLimit, async (req, res) => {
    const { email, code, password } = req.body ?? {};
    if (
      typeof password !== 'string' ||
      password.length < 12 ||
      password.length > 128
    ) {
      res
        .status(400)
        .json({ error: 'Choose a password of 12–128 characters.' });
      return;
    }
    const user =
      typeof email === 'string'
        ? store.user(email.trim().toLowerCase())
        : undefined;
    const key = typeof code === 'string' ? code.trim().toLowerCase() : '';
    const invalid = () =>
      res.status(400).json({ error: 'Check your email and recovery code.' });
    if (!user || !/^[a-f0-9]{32}$/.test(key)) {
      invalid();
      return;
    }
    const hash = digest(key);
    if (
      !store.db
        .prepare('SELECT 1 FROM recovery_codes WHERE user_id=? AND code_hash=?')
        .get(user.id, hash)
    ) {
      invalid();
      return;
    }
    const replacement = await passwordHash(password);
    store.db.exec('BEGIN IMMEDIATE');
    let sessions;
    try {
      if (
        !store.db
          .prepare('DELETE FROM recovery_codes WHERE user_id=? AND code_hash=?')
          .run(user.id, hash).changes
      ) {
        store.db.exec('ROLLBACK');
        invalid();
        return;
      }
      store.db
        .prepare('UPDATE users SET password=? WHERE id=?')
        .run(replacement, user.id);
      sessions = store.db
        .prepare('SELECT token FROM sessions WHERE user_id=?')
        .all(user.id);
      store.db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
      store.db.exec('COMMIT');
    } catch (error) {
      store.db.exec('ROLLBACK');
      throw error;
    }
    for (const session of sessions) presence.revoke(String(session.token));
    res.json({ ok: true });
  });
  app.post(['/api/signup', '/api/login'], authLimit, async (req, res, next) => {
    try {
      const { email, password, name } = req.body ?? {};
      if (
        typeof email !== 'string' ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
        email.length > 254 ||
        typeof password !== 'string' ||
        password.length < 12 ||
        password.length > 128
      ) {
        res.status(400).json({
          error: 'Enter a valid email and a password of 12–128 characters.',
        });
        return;
      }
      const normalized = email.trim().toLowerCase();
      let user = store.user(normalized);
      let recoveryCode: string | undefined;
      if (req.path === '/api/signup') {
        if (typeof name !== 'string' || !name.trim() || name.length > 60) {
          res.status(400).json({ error: 'Name must be 1–60 characters.' });
          return;
        }
        if (user) {
          res
            .status(409)
            .json({ error: 'Unable to create this account. Try signing in.' });
          return;
        }
        const hash = await passwordHash(password);
        // Concurrent signups may race after the async hash; the database UNIQUE constraint remains authoritative.
        if (store.user(normalized)) {
          res
            .status(409)
            .json({ error: 'Unable to create this account. Try signing in.' });
          return;
        }
        store.addUser(normalized, name.trim(), hash);
        user = store.user(normalized)!;
        recoveryCode = issueCode(user.id);
      } else {
        const stored = user?.password ?? `${'0'.repeat(32)}:${'0'.repeat(128)}`;
        if (
          !(await matches(password, stored)) ||
          !user ||
          store.user(normalized)?.password !== stored
        ) {
          res.status(401).json({ error: 'Email or password is incorrect.' });
          return;
        }
      }
      const token = randomBytes(32).toString('hex');
      const remembered = req.body.remember === true;
      const lifetime = (remembered ? 30 : 1) * 86400000;
      store.addSession(digest(token), user.id, lifetime);
      res.cookie('session', token, {
        httpOnly: true,
        sameSite: 'strict',
        secure: origin.startsWith('https:'),
        ...(remembered ? { maxAge: lifetime } : {}),
        path: '/',
      });
      res.json({
        id: user.id,
        name: user.name,
        email: user.email,
        recoveryCode,
      });
    } catch (error) {
      next(error);
    }
  });
  social.publicRoutes(app);
  app.use('/api', (req, res, next) => {
    const user = store.session(digest(tokenFrom(req.headers.cookie)));
    if (!user) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }
    res.locals.user = user;
    next();
  });
  app.post('/api/recovery-code', authLimit, async (req, res) => {
    const user = res.locals.user;
    const password = req.body?.password;
    if (
      typeof password !== 'string' ||
      password.length > 128 ||
      !(await matches(password, user.password)) ||
      !store.session(digest(tokenFrom(req.headers.cookie))) ||
      store.user(user.email)?.password !== user.password
    ) {
      res.status(403).json({ error: 'Enter your current password.' });
      return;
    }
    res.json({ recoveryCode: issueCode(user.id) });
  });
  app.get('/api/me', (_req, res) => {
    const { id, name, email } = res.locals.user;
    res.json({ id, name, email });
  });
  app.post('/api/logout', (req, res) => {
    const token = digest(tokenFrom(req.headers.cookie));
    store.removeSession(token);
    presence.revoke(token);
    res.clearCookie('session', { path: '/' }).json({ ok: true });
  });
  app.get('/api/documents', (_req, res) =>
    res.json(store.list(res.locals.user.id)),
  );
  const view = (id: number, user: number) => {
    const doc = store.document(id)!;
    const { y_state: _state, ...safe } = doc;
    void _state;
    return {
      ...safe,
      role: store.role('document', id, user),
      canManage: store.owner('document', id, user),
    };
  };
  const content = (
    body: unknown,
  ): body is {
    title: string;
    markdown: string;
    version: number;
    projectId?: number;
    folderId?: number;
  } => {
    if (!body || typeof body !== 'object') return false;
    const b = body as Record<string, unknown>;
    return (
      typeof b.title === 'string' &&
      b.title.trim().length > 0 &&
      b.title.length <= 160 &&
      typeof b.markdown === 'string' &&
      b.markdown.length <= 100000
    );
  };
  app.post('/api/documents', (req, res) => {
    if (!content(req.body)) {
      res.status(400).json({
        error:
          'Provide a title (1–160 characters) and Markdown (up to 100,000 characters).',
      });
      return;
    }
    const project = req.body.projectId ?? null,
      folder = req.body.folderId ?? null;
    if (
      project !== null &&
      (!Number.isSafeInteger(project) ||
        !['owner', 'edit'].includes(
          store.role('project', project, res.locals.user.id) ?? '',
        ))
    ) {
      res.status(403).json({ error: 'Project editing access required.' });
      return;
    }
    if (
      folder !== null &&
      (!Number.isSafeInteger(folder) ||
        store.folder(folder)?.project_id !== project)
    ) {
      res.status(400).json({ error: 'Invalid folder.' });
      return;
    }
    const doc = store.create(
      req.body.title.trim(),
      res.locals.user.id,
      req.body.markdown,
    );
    store.place(doc.id, project, folder);
    res.status(201).json(view(doc.id, res.locals.user.id));
  });
  app.param('id', (_req, res, next, value) => {
    if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value))) {
      res.status(400).json({ error: 'Invalid document ID.' });
      return;
    }
    next();
  });
  attachAccessRoutes(app, store, () => presence.changed());
  social.privateRoutes(app);
  attachComments(app, store);
  attachWritingTools(
    app,
    store,
    options.assistant ?? {
      key: process.env.OPENAI_API_KEY,
      model: process.env.OPENAI_MODEL,
    },
  );
  const assistantConfig = options.assistant ?? {
    key: process.env.OPENAI_API_KEY,
    model: process.env.OPENAI_MODEL,
  };
  attachSemanticAuditor(
    app,
    store,
    (documentId, delta) =>
      presence.changed(documentId, undefined, undefined, delta),
    assistantConfig,
  );
  app.get('/api/documents/:id', (req, res) => {
    const doc = store.document(Number(req.params.id));
    if (!doc || !store.role('document', doc.id, res.locals.user.id)) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.json(view(doc.id, res.locals.user.id));
  });
  app.put('/api/documents/:id', (req, res) => {
    if (
      !content(req.body) ||
      !Number.isSafeInteger(req.body.version) ||
      req.body.version < 1
    ) {
      res.status(400).json({ error: 'Invalid document or version.' });
      return;
    }
    const id = Number(req.params.id);
    if (!store.role('document', id, res.locals.user.id)) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (store.role('document', id, res.locals.user.id) === 'read') {
      res.status(403).json({ error: 'Read-only access.' });
      return;
    }
    if (
      !store.save(
        id,
        req.body.title.trim(),
        req.body.markdown,
        req.body.version,
      )
    ) {
      res.status(409).json({
        error:
          'Another editor saved a newer version. Copy your changes, then reload the document.',
      });
      return;
    }
    presence.changed(id);
    res.json(view(id, res.locals.user.id));
  });
  app.post('/api/preview', (req, res) => {
    if (
      typeof req.body?.markdown !== 'string' ||
      req.body.markdown.length > 100000
    ) {
      res.status(400).json({ error: 'Invalid Markdown.' });
      return;
    }
    res.json({ html: renderMarkdown(req.body.markdown) });
  });
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });
  app.get(['/', '/index.html'], async (_req, res) => {
    const html = await readFile('public/index.html', 'utf8');
    res.setHeader('Cache-Control', 'no-store');
    res
      .type('html')
      .send(html.replace('__EDITOR_NONCE__', res.locals.editorNonce));
  });
  app.use(express.static('public'));
  app.use(
    (
      error: { status?: number },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      res
        .status(error.status === 413 ? 413 : error.status === 400 ? 400 : 500)
        .json({
          error:
            error.status === 413
              ? 'Request too large.'
              : 'Request could not be processed.',
        });
    },
  );
  return {
    app,
    server,
    store,
    async close() {
      await presence.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.db.close();
    },
  };
}
