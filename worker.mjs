import { DurableObject } from 'cloudflare:workers';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import ids from './.cloudflare/horse-ids.json';

const horseIds = new Set(ids);
const sessionAge = 30 * 24 * 60 * 60;
const cookieName = '__Host-caderno';
const usernamePattern = /^[a-z0-9_.-]{3,32}$/;
const recordFields = { owned: 'boolean', desired: 'boolean', name: 'string', note: 'string' };
const derive = promisify(scrypt);
const hashPassword = (password, salt) => derive(password, salt, 64, { N: 2 ** 14, r: 8, p: 5, maxmem: 32 * 1024 ** 2 });
const hashToken = token => createHash('sha256').update(token).digest('hex');
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
const routes = new Set([
  'GET /api/session', 'POST /api/register', 'POST /api/login', 'POST /api/logout',
  'PATCH /api/collection', 'GET /api/public-stables', 'PATCH /api/sharing'
]);
const publicPageSize = 30;

function json(body, status = 200, cookie) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (cookie) headers['Set-Cookie'] = cookie;
  return Response.json(body, { status, headers });
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function sessionCookie(value, age) {
  return `${cookieName}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
}

async function readBody(request) {
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') fail(415, 'Formato inválido.');
  const cap = 6 * 1024 ** 2;
  if (!request.body || Number(request.headers.get('Content-Length')) > cap) fail(413, 'Coleção grande demais.');
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let input = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > cap) {
      await reader.cancel();
      fail(413, 'Coleção grande demais.');
    }
    input += decoder.decode(value, { stream: true });
  }
  let body;
  try { body = JSON.parse(input + decoder.decode()); } catch { fail(400, 'Dados inválidos.'); }
  if (!isObject(body)) fail(400, 'Dados inválidos.');
  return body;
}

function readChanges(changes) {
  if (!isObject(changes.records) || !isObject(changes.stable)) fail(400, 'Coleção inválida.');
  const records = Object.entries(changes.records).map(([id, fields]) => {
    if (!horseIds.has(id) || !isObject(fields)) fail(400, 'Ficha inválida.');
    for (const [field, value] of Object.entries(fields)) {
      if (!Object.hasOwn(recordFields, field) || typeof value !== recordFields[field]) fail(400, 'Ficha inválida.');
    }
    return [id, fields.owned === undefined ? null : Number(fields.owned),
      fields.desired === undefined ? null : Number(fields.desired),
      fields.name?.slice(0, 120) ?? null, fields.note?.slice(0, 8000) ?? null];
  });
  const stable = Object.entries(changes.stable);
  for (const [id, cut] of stable) {
    if (!horseIds.has(id) || typeof cut !== 'boolean') fail(400, 'Estábulo inválido.');
  }
  return { records, stable };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (!routes.has(request.method + ' ' + url.pathname)) return json({ error: 'Página indisponível.' }, 404);
    if (request.method !== 'GET' && request.headers.get('Origin') !== url.origin) {
      return json({ error: 'Origem inválida.' }, 403);
    }
    if (url.pathname === '/api/register' || url.pathname === '/api/login') {
      const key = request.headers.get('CF-Connecting-IP') || 'local';
      if (!(await env.AUTH_RATE.limit({ key })).success) {
        return json({ error: 'Muitas tentativas. Aguarde um minuto e tente de novo.' }, 429);
      }
    }
    return env.COLLECTIONS.getByName('caderno').fetch(request);
  }
};

export class CollectionStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.attempts = new Map();
    this.activeAuth = 0;
    this.dummySalt = randomBytes(16).toString('hex');
    this.dummyHash = randomBytes(64);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        username TEXT PRIMARY KEY, salt TEXT NOT NULL, password_hash BLOB NOT NULL, stable_cuts TEXT NOT NULL DEFAULT '[]'
      );
      CREATE TABLE IF NOT EXISTS records (
        username TEXT NOT NULL REFERENCES accounts(username), horse_id TEXT NOT NULL,
        owned INTEGER NOT NULL, desired INTEGER NOT NULL, name TEXT NOT NULL, note TEXT NOT NULL,
        PRIMARY KEY (username, horse_id)
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES accounts(username), expires INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);
      CREATE TABLE IF NOT EXISTS public_stables (
        username TEXT PRIMARY KEY REFERENCES accounts(username) ON DELETE CASCADE
      );
    `);
  }

  sessionUser(tokenHash) {
    return tokenHash && this.sql.exec(
      'SELECT username FROM sessions WHERE token_hash = ? AND expires > ?', tokenHash, Date.now()
    ).toArray()[0]?.username;
  }

  collection(username) {
    const account = this.sql.exec(`
      SELECT stable_cuts, EXISTS(SELECT 1 FROM public_stables WHERE username = ?1) AS public_stable
      FROM accounts WHERE username = ?1
    `, username).one();
    const horses = this.sql.exec('SELECT horse_id, owned, desired, name, note FROM records WHERE username = ?', username);
    const records = Object.fromEntries(horses.toArray().filter(horse => horseIds.has(horse.horse_id))
      .map(({ horse_id, owned, desired, name, note }) => [horse_id, { owned: Boolean(owned), desired: Boolean(desired), name, note }]));
    return { username, records, stableCuts: JSON.parse(account.stable_cuts), publicStable: Boolean(account.public_stable) };
  }

  publicStables(params) {
    const username = params.get('username');
    if (username !== null) {
      if (!usernamePattern.test(username) || !this.sql.exec(
        'SELECT username FROM public_stables WHERE username = ?', username
      ).toArray().length) fail(404, 'Estábulo indisponível.');
      const horses = this.sql.exec(
        'SELECT horse_id AS id, name FROM records WHERE username = ? AND owned = 1 ORDER BY horse_id', username
      ).toArray().filter(horse => horseIds.has(horse.id));
      return { username, horses };
    }
    const after = params.get('after') || '';
    if (after && !usernamePattern.test(after)) fail(400, 'Página inválida.');
    const rows = this.sql.exec(
      'SELECT username FROM public_stables WHERE username > ? ORDER BY username LIMIT ?', after, publicPageSize + 1
    ).toArray();
    const players = rows.slice(0, publicPageSize).map(row => row.username);
    return { players, next: rows.length > publicPageSize ? players.at(-1) : null };
  }

  saveChanges(username, changes) {
    for (const [id, owned, desired, name, note] of changes.records) {
      this.sql.exec(`
        INSERT INTO records VALUES (?, ?, coalesce(?3, 0), coalesce(?4, 0), coalesce(?5, ''), coalesce(?6, ''))
        ON CONFLICT(username, horse_id) DO UPDATE SET
          owned = coalesce(?3, owned), desired = coalesce(?4, desired),
          name = coalesce(?5, name), note = coalesce(?6, note)
      `, username, id, owned, desired, name, note);
    }
    if (changes.stable.length) {
      const stored = this.sql.exec('SELECT stable_cuts FROM accounts WHERE username = ?', username).one();
      const cuts = new Set(JSON.parse(stored.stable_cuts));
      for (const [id, cut] of changes.stable) {
        if (cut) cuts.add(id);
        else cuts.delete(id);
      }
      this.sql.exec('UPDATE accounts SET stable_cuts = ? WHERE username = ?', JSON.stringify([...cuts]), username);
    }
  }

  limitAuth(username) {
    const now = Date.now();
    for (const [name, attempt] of this.attempts) {
      if (attempt.until <= now) this.attempts.delete(name);
    }
    const attempt = this.attempts.get(username);
    if (this.activeAuth >= 2 || attempt?.count >= 8 || (this.attempts.size >= 2000 && !attempt)) {
      fail(429, 'Muitas tentativas. Aguarde alguns minutos e tente de novo.');
    }
    if (attempt) attempt.count++;
    else this.attempts.set(username, { count: 1, until: now + 10 * 60 * 1000 });
  }

  async authenticate(request, registration, previousTokenHash) {
    const body = await readBody(request);
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const password = body.password;
    if (!usernamePattern.test(username) || typeof password !== 'string' || password.length > 128) {
      fail(400, 'Confira o usuário e a senha.');
    }
    if (registration && password.length < 15) fail(400, 'Use uma senha com pelo menos 15 caracteres.');
    this.limitAuth(username);

    let createAccount;
    this.activeAuth++;
    try {
      if (registration) {
        const collection = readChanges(body.collection || {});
        const salt = randomBytes(16).toString('hex');
        const hash = await hashPassword(password, salt);
        createAccount = () => {
          const insert = this.sql.exec(
            'INSERT OR IGNORE INTO accounts (username, salt, password_hash) VALUES (?, ?, ?)', username, salt, Uint8Array.from(hash).buffer
          );
          if (!insert.rowsWritten) fail(409, 'Esse usuário já existe. Entre na conta ou escolha outro nome.');
          this.saveChanges(username, collection);
        };
      } else {
        const account = this.sql.exec('SELECT salt, password_hash FROM accounts WHERE username = ?', username).toArray()[0];
        const hash = await hashPassword(password, account?.salt || this.dummySalt);
        const stored = account ? new Uint8Array(account.password_hash) : this.dummyHash;
        if (!timingSafeEqual(hash, stored) || !account) fail(401, 'Usuário ou senha incorretos.');
      }
    } finally {
      this.activeAuth--;
    }

    const token = randomBytes(32).toString('hex');
    this.ctx.storage.transactionSync(() => {
      createAccount?.();
      this.sql.exec('DELETE FROM sessions WHERE expires <= ?', Date.now());
      if (previousTokenHash) this.sql.exec('DELETE FROM sessions WHERE token_hash = ?', previousTokenHash);
      this.sql.exec('INSERT INTO sessions VALUES (?, ?, ?)', hashToken(token), username, Date.now() + sessionAge * 1000);
    });
    return json(this.collection(username), 200, sessionCookie(token, sessionAge));
  }

  async fetch(request) {
    try {
      const { pathname: path, searchParams } = new URL(request.url);
      if (path === '/api/public-stables') return json(this.publicStables(searchParams));
      const token = request.headers.get('Cookie')?.split(/;\s*/).find(cookie => cookie.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
      const tokenHash = /^[a-f0-9]{64}$/.test(token || '') ? hashToken(token) : null;
      if (path === '/api/register' || path === '/api/login') {
        return await this.authenticate(request, path === '/api/register', tokenHash);
      }
      if (path === '/api/logout') {
        if (tokenHash) this.sql.exec('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
        return json({ username: null }, 200, sessionCookie('', 0));
      }
      if (path === '/api/session') {
        const username = this.sessionUser(tokenHash);
        return json(username ? this.collection(username) : { username: null });
      }

      const body = await readBody(request);
      const username = this.sessionUser(tokenHash);
      if (!username || body.username !== username) fail(401, 'Entre novamente para sincronizar.');
      if (path === '/api/sharing') {
        if (typeof body.publicStable !== 'boolean') fail(400, 'Preferência inválida.');
        this.sql.exec(body.publicStable
          ? 'INSERT OR IGNORE INTO public_stables VALUES (?)'
          : 'DELETE FROM public_stables WHERE username = ?', username);
        return json({ username, publicStable: body.publicStable });
      }
      const changes = readChanges(body);
      this.ctx.storage.transactionSync(() => this.saveChanges(username, changes));
      return json(this.collection(username));
    } catch (error) {
      if (!error.status) console.error(error);
      return json({ error: error.status ? error.message : 'O serviço está indisponível. Tente novamente.' }, error.status || 500);
    }
  }
}
