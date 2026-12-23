
// index.js — сервер лаунчера PROJECT RP
// Запуск: node index.js  (порт 3000)
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');

const app = express();
app.set('trust proxy', true);
const PORT = 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const ACC_FILE = path.join(__dirname, 'accounts.json');

// ---------- Список серверов (правь под себя) ----------
const SERVERS = [
  { id: 1, name: 'Столичный RP',  ip: '127.0.0.1:7777' },
  { id: 2, name: 'Приморский RP', ip: '127.0.0.1:7778' },
  { id: 3, name: 'Северный RP',   ip: '127.0.0.1:7779' },
];

function loadAcc() { try { return JSON.parse(fs.readFileSync(ACC_FILE, 'utf8')); } catch (e) { return {}; } }
function saveAcc(a) { fs.writeFileSync(ACC_FILE, JSON.stringify(a, null, 2)); }
let accounts = loadAcc();

// grants: ник персонажа -> { ip, expire, serverId, gender } — «пропуск» в игру на 2 минуты
const grants = {};

const SALT = 'project_rp_salt_2026';
function hashP(p) { return crypto.createHash('sha256').update(SALT + p).digest('hex'); }
function tokenNew() { return crypto.randomBytes(24).toString('hex'); }
function newId() {
  while (true) {
    const id = 'GR-' + String(Math.floor(100000 + Math.random() * 900000));
    if (!accounts[id]) return id;
  }
}
function getAccByToken(t) {
  if (!t) return null;
  for (const id in accounts) {
    const a = accounts[id];
    if (a.token === t && a.tokenExpire > Date.now()) return a;
  }
  return null;
}
function accChars(a, serverId) {
  if (!a.chars) a.chars = {};
  if (!a.chars[serverId]) a.chars[serverId] = [null, null, null];
  return a.chars[serverId];
}
function cleanIp(ip) { return String(ip || '').replace('::ffff:', ''); }

// ---------- API ----------
// Регистрация на сайте: игрок придумывает пароль — сайт сам подбирает ID
app.post('/api/register', (req, res) => {
  const p = String(req.body.password || '');
  if (p.length < 4 || p.length > 24) return res.json({ ok: false, error: 'Пароль от 4 до 24 символов' });
  const id = newId();
  accounts[id] = {
    id: id, password: hashP(p), created: Date.now(),
    token: '', tokenExpire: 0, lastIP: '', chars: {}
  };
  saveAcc(accounts);
  console.log('[REG] Создан аккаунт', id);
  res.json({ ok: true, id: id });
});

// Вход в лаунчере по ID + пароль
app.post('/api/login', (req, res) => {
  const id = String(req.body.id || '').trim().toUpperCase();
  const p = String(req.body.password || '');
  const a = accounts[id];
  if (!a) return res.json({ ok: false, error: 'Такой ID не найден' });
  if (a.password !== hashP(p)) return res.json({ ok: false, error: 'Неверный пароль' });
  if (!a.id) a.id = id;
  a.token = tokenNew();
  a.tokenExpire = Date.now() + 12 * 60 * 60 * 1000;
  a.lastIP = cleanIp(req.ip);
  saveAcc(accounts);
  console.log('[LOGIN]', id);
  res.json({ ok: true, token: a.token, id: id });
});

// Проверка сохранённого входа (автовход в лаунчере)
app.get('/api/check', (req, res) => {
  const a = getAccByToken(String(req.query.token || ''));
  if (!a) return res.json({ ok: false });
  res.json({ ok: true, id: a.id });
});

// Список серверов
app.get('/api/servers', (req, res) => res.json({ ok: true, servers: SERVERS }));

// Персонажи аккаунта на конкретном сервере (3 слота)
app.get('/api/chars', (req, res) => {
  const a = getAccByToken(String(req.query.token || ''));
  if (!a) return res.json({ ok: false, error: 'Войдите заново' });
  const sid = String(req.query.server || '1');
  res.json({ ok: true, chars: accChars(a, sid) });
});

// Создание персонажа: ник + пол
app.post('/api/chars', (req, res) => {
  const a = getAccByToken(String(req.body.token || ''));
  if (!a) return res.json({ ok: false, error: 'Войдите заново' });
  const sid = String(req.body.server || '1');
  const nick = String(req.body.nick || '').trim();
  const gender = parseInt(req.body.gender, 10) === 1 ? 1 : 0;
  if (!/^[A-Za-zА-Яа-яЁё]+_[A-Za-zА-Яа-яЁё]+$/.test(nick))
    return res.json({ ok: false, error: 'Ник в формате Имя_Фамилия' });
  if (nick.length < 3 || nick.length > 24)
    return res.json({ ok: false, error: 'Ник от 3 до 24 символов' });
  const chars = accChars(a, sid);
  if (chars.findIndex(c => c === null) === -1)
    return res.json({ ok: false, error: 'Все 3 слота заняты' });
  for (const id2 in accounts) {
    const cs = accounts[id2].chars && accounts[id2].chars[sid];
    if (cs && cs.some(c => c && c.nick.toLowerCase() === nick.toLowerCase()))
      return res.json({ ok: false, error: 'Этот ник уже занят на сервере' });
  }
  const slot = chars.findIndex(c => c === null);
  chars[slot] = { nick: nick, gender: gender };
  saveAcc(accounts);
  console.log('[CHAR]', a.id, 'сервер', sid, '->', nick, '(слот', slot + ')');
  res.json({ ok: true, slot: slot });
});

// Кнопка «Играть»: выдаём пропуск (ник + IP телефона, живёт 2 минуты)
app.post('/api/play', (req, res) => {
  const a = getAccByToken(String(req.body.token || ''));
  if (!a) return res.json({ ok: false, error: 'Войдите заново' });
  const sid = String(req.body.server || '1');
  const slot = parseInt(req.body.slot, 10);
  const chars = accChars(a, sid);
  if (!(slot >= 0 && slot < 3) || !chars[slot])
    return res.json({ ok: false, error: 'Персонаж не найден' });
  const nick = chars[slot].nick;
  grants[nick.toLowerCase()] = {
    ip: cleanIp(req.ip), expire: Date.now() + 2 * 60 * 1000,
    serverId: sid, gender: chars[slot].gender
  };
  console.log('[PLAY]', nick, '-> сервер', sid);
  res.json({ ok: true, nick: nick });
});

// SA-MP сервер спрашивает: «подключается ник X с IP Y — он из лаунчера?»
app.get('/game/verify', (req, res) => {
  const name = String(req.query.name || '').toLowerCase();
  const ip = cleanIp(req.query.ip);
  const g = grants[name];
  if (g && g.expire > Date.now() && (!g.ip || g.ip === ip)) {
    delete grants[name];
    return res.send('OK ' + g.gender);
  }
  res.send('NO');
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('API on port ' + PORT));