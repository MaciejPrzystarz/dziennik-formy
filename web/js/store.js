/* Dziennik formy: loading and saving data.
   Data lives in data/health.json in a GitHub repo, read and written through the GitHub Contents API.
   Day to day the app and Claude write to a working branch (`staging`, default "bufor"), not to main.
   Every Sunday at 23:00 a workflow moves the week ending that day (Monday to Sunday) to main as one
   commit (weeklyMerge below) and rebuilds the working branch on top of it. Claude edits the same
   file from chat, so every save re-reads the file first and merges field by field instead of
   overwriting it. */
(function (DF) {
  'use strict';

  const U = DF.utils;

  const KEY_GITHUB = 'dziennik-formy.github';
  const KEY_TOKEN = 'dziennik-formy.token';
  const KEY_CACHE = 'dziennik-formy.cache'; // the last file read from GitHub, for days without internet
  const API = 'https://api.github.com';
  const REQUEST_MS = 20000;
  const LOCAL_FILE = '../data/health.json';
  const DEFAULT_STAGING = 'bufor';

  const DEFAULT_SETTINGS = Object.freeze({
    name: 'Maciej',
    startDate: '2026-09-28',
    startWeight: 86.5,
    targetWeight: 78,
    targetDate: '2027-03-31',
    kcalTarget: 2450,
    weeklyTrainings: 4,
    trainings: Object.freeze(['Upper A', 'Lower', 'Upper B', 'Rower'])
  });
  // Macro targets in grams. Optional: without them macros are shown, just not judged.
  const MACRO_TARGETS = ['proteinTarget', 'fatTarget', 'carbsTarget'];
  // Key order in the file. The macro targets sit next to the calorie target.
  const SETTING_KEYS = ['name', 'startDate', 'startWeight', 'targetWeight', 'targetDate', 'kcalTarget',
    ...MACRO_TARGETS, 'weeklyTrainings', 'trainings'];
  // Fields the entry form edits. Saving the form touches only these.
  const FORM_FIELDS = ['weight', 'kcal', 'protein', 'fat', 'carbs', 'training', 'mood', 'sleep', 'sleepScore', 'note'];
  // Filled by the Garmin sync (scripts/garmin_fetch.py), read-only in the app.
  const GARMIN_FIELDS = ['steps', 'restingHr', 'stress', 'bodyBatteryHigh', 'bodyBatteryLow', 'hrv', 'hrvStatus', 'vo2max', 'activity'];
  // Gym session as written in the notes app, one exercise per line: "Pull up 20 - 2x6, 1x5"
  // (web/js/workouts.js reads it). Saved from its own form, so the entry form never touches it.
  const WORKOUT_LINES = 40;
  const WORKOUT_LINE = 160;
  // Where the calories came from: "fitatu" when the sync wrote them. Typed calories have no such key.
  const FOOD_FIELDS = ['kcal', 'protein', 'fat', 'carbs'];
  // "free" = the free day (once every three weeks), "sick" = "Coś mnie bierze" (48 h without the gym).
  const DAY_TYPES = ['free', 'sick'];
  // Key order in the file: what you log, then Garmin's numbers, the gym session, the note last.
  const ENTRY_FIELDS = ['weight', ...FOOD_FIELDS, 'kcalFrom', 'training', 'mood', 'sleep', 'sleepScore', 'dayType',
    ...GARMIN_FIELDS, 'gym', 'workout', 'note'];
  const HRV_STATUSES = ['balanced', 'unbalanced', 'low', 'poor'];

  // Valid ranges, shared by the file parser and the forms so both accept the same values.
  const LIMITS = Object.freeze({
    weight: [20, 400],
    kcal: [0, 20000],
    kcalTarget: [800, 10000],
    macro: [0, 1000],
    macroTarget: [1, 1000],
    weeklyTrainings: [0, 14],
    sleep: [0, 24],
    sleepScore: [0, 100],
    steps: [0, 200000],
    restingHr: [20, 250],
    stress: [0, 100],
    bodyBattery: [0, 100],
    hrv: [1, 300],
    vo2max: [10, 100]
  });

  class StoreError extends Error {
    constructor(kind, message, status) {
      super(message);
      this.name = 'StoreError';
      this.kind = kind;
      this.status = status || 0;
    }
  }

  // ---------- browser storage ----------

  function readLocal(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }

  function writeLocal(key, value) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch (_) { /* storage blocked: the app still works for this session */ }
  }

  // ---------- data format ----------

  function normalizeSettings(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const d = DEFAULT_SETTINGS;
    const num = (v, fallback, lo, hi) => {
      const n = U.parseNumber(v);
      return n != null && n >= lo && n <= hi ? n : fallback;
    };
    const L = LIMITS;
    const out = {
      name: typeof src.name === 'string' ? src.name.trim().slice(0, 40) : d.name,
      startDate: U.isValidKey(src.startDate) ? src.startDate : d.startDate,
      startWeight: num(src.startWeight, d.startWeight, ...L.weight),
      targetWeight: num(src.targetWeight, d.targetWeight, ...L.weight),
      targetDate: U.isValidKey(src.targetDate) ? src.targetDate : d.targetDate,
      kcalTarget: Math.round(num(src.kcalTarget, d.kcalTarget, ...L.kcalTarget)),
      weeklyTrainings: Math.round(num(src.weeklyTrainings, d.weeklyTrainings, ...L.weeklyTrainings)),
      trainings: Array.isArray(src.trainings)
        ? [...new Set(src.trainings.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim()))]
        : d.trainings.slice()
    };
    MACRO_TARGETS.forEach((k) => {
      const n = num(src[k], null, ...L.macroTarget);
      if (n != null) out[k] = Math.round(n);
    });
    // Keys this app doesn't know about survive a save untouched.
    Object.keys(src).forEach((k) => { if (!(k in out) && !MACRO_TARGETS.includes(k)) out[k] = src[k]; });
    return out;
  }

  function cleanEntry(raw) {
    if (!raw || typeof raw !== 'object' || !U.isValidKey(raw.date)) return null;
    const e = { date: raw.date };
    const weight = U.parseNumber(raw.weight);
    if (weight != null && weight > 0) e.weight = Math.round(weight * 100) / 100;
    const kcal = U.parseNumber(raw.kcal);
    if (kcal != null && kcal >= 0) e.kcal = Math.round(kcal);
    DF.stats.MACROS.forEach(({ key }) => {
      const g = U.parseNumber(raw[key]);
      if (g != null && g >= LIMITS.macro[0] && g <= LIMITS.macro[1]) e[key] = Math.round(g);
    });
    if (raw.kcalFrom === 'fitatu' && e.kcal !== undefined) e.kcalFrom = 'fitatu';
    if (typeof raw.training === 'string' && raw.training.trim()) e.training = raw.training.trim();
    const mood = U.parseNumber(raw.mood);
    if (mood != null && mood >= 1 && mood <= 5) e.mood = Math.round(mood);
    const sleep = U.parseNumber(raw.sleep);
    if (sleep != null && sleep >= 0 && sleep <= 24) e.sleep = Math.round(sleep * 100) / 100;
    const sleepScore = U.parseNumber(raw.sleepScore);
    if (sleepScore != null && sleepScore >= 0 && sleepScore <= 100) e.sleepScore = Math.round(sleepScore);
    if (DAY_TYPES.includes(raw.dayType)) e.dayType = raw.dayType;
    const int = (k, [lo, hi]) => {
      const n = U.parseNumber(raw[k]);
      if (n != null && n >= lo && n <= hi) e[k] = Math.round(n);
    };
    int('steps', LIMITS.steps);
    int('restingHr', LIMITS.restingHr);
    int('stress', LIMITS.stress);
    int('bodyBatteryHigh', LIMITS.bodyBattery);
    int('bodyBatteryLow', LIMITS.bodyBattery);
    int('hrv', LIMITS.hrv);
    const status = typeof raw.hrvStatus === 'string' ? raw.hrvStatus.trim().toLowerCase() : '';
    if (HRV_STATUSES.includes(status)) e.hrvStatus = status;
    const vo2 = U.parseNumber(raw.vo2max);
    if (vo2 != null && vo2 >= LIMITS.vo2max[0] && vo2 <= LIMITS.vo2max[1]) e.vo2max = Math.round(vo2 * 10) / 10;
    if (typeof raw.activity === 'string' && raw.activity.trim()) e.activity = raw.activity.trim().slice(0, 200);
    if (typeof raw.gym === 'string' && raw.gym.trim()) e.gym = raw.gym.trim().slice(0, 40);
    if (Array.isArray(raw.workout)) {
      const lines = raw.workout
        .filter((x) => typeof x === 'string' && x.trim())
        .map((x) => x.trim().replace(/\s+/g, ' ').slice(0, WORKOUT_LINE))
        .slice(0, WORKOUT_LINES);
      if (lines.length) e.workout = lines;
    }
    if (typeof raw.note === 'string' && raw.note.trim()) e.note = raw.note.trim().slice(0, 280);
    Object.keys(raw).forEach((k) => {
      if (k === 'date' || ENTRY_FIELDS.includes(k)) return;
      if (raw[k] !== null && raw[k] !== undefined && raw[k] !== '') e[k] = raw[k];
    });
    return Object.keys(e).length > 1 ? e : null;
  }

  // One entry per day, sorted by date. Duplicated days are merged, later values win.
  function normalize(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const byDate = new Map();
    (Array.isArray(src.entries) ? src.entries : []).forEach((r) => {
      const e = cleanEntry(r);
      if (e) byDate.set(e.date, Object.assign(byDate.get(e.date) || {}, e));
    });
    const data = {
      settings: normalizeSettings(src.settings),
      entries: [...byDate.values()].sort(DF.stats.byDate)
    };
    Object.keys(src).forEach((k) => { if (k !== 'settings' && k !== 'entries') data[k] = src[k]; });
    return data;
  }

  // Lists (the gym session) with a space after each comma, like the rest of the line.
  const inlineValue = (v) => (Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(', ')}]` : JSON.stringify(v));
  const inlineJson = (obj, keys) =>
    '{' + keys.map((k) => `${JSON.stringify(k)}: ${inlineValue(obj[k])}`).join(', ') + '}';

  function entryKeys(e) {
    return ['date',
      ...ENTRY_FIELDS.filter((k) => e[k] !== undefined),
      ...Object.keys(e).filter((k) => k !== 'date' && !ENTRY_FIELDS.includes(k))];
  }

  function settingValue(v) {
    if (Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object')) {
      return '[' + v.map((x) => JSON.stringify(x)).join(', ') + ']';
    }
    return JSON.stringify(v);
  }

  // Settings one key per line, entries one per line: small, readable diffs in every commit.
  function serialize(data) {
    const s = data.settings;
    const sKeys = [...SETTING_KEYS.filter((k) => s[k] !== undefined), ...Object.keys(s).filter((k) => !SETTING_KEYS.includes(k))];
    const settings = '{\n' + sKeys.map((k) => `    ${JSON.stringify(k)}: ${settingValue(s[k])}`).join(',\n') + '\n  }';
    const entries = data.entries.length
      ? '[\n' + data.entries.map((e) => '    ' + inlineJson(e, entryKeys(e))).join(',\n') + '\n  ]'
      : '[]';
    const extra = Object.keys(data)
      .filter((k) => k !== 'settings' && k !== 'entries')
      .map((k) => `,\n  ${JSON.stringify(k)}: ${JSON.stringify(data[k])}`)
      .join('');
    return `{\n  "settings": ${settings},\n  "entries": ${entries}${extra}\n}\n`;
  }

  function parse(text, path) {
    if (!text.trim()) return normalize({});
    let raw;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      throw new StoreError('parse',
        `Plik ${path} ma błąd składni JSON (${err.message}). Popraw go w repozytorium. Do tego czasu aplikacja nic nie zapisze.`);
    }
    return normalize(raw);
  }

  // ---------- configuration ----------

  // https://<owner>.github.io/<repo>/ means the app knows its repo without any setup.
  function detectFromLocation() {
    if (typeof location === 'undefined') return null;
    const m = /^([a-z0-9-]+)\.github\.io$/i.exec(location.hostname);
    if (!m) return null;
    const first = location.pathname.split('/').filter(Boolean)[0];
    const repo = first && !/\.html?$/i.test(first) ? decodeURIComponent(first) : `${m[1]}.github.io`;
    return { owner: m[1], repo };
  }

  function readSavedConfig() {
    try { return JSON.parse(readLocal(KEY_GITHUB) || 'null'); } catch (_) { return null; }
  }

  // First complete source wins: this browser's settings, then config.js, then the page address.
  function getConfig() {
    const sources = [
      ['browser', readSavedConfig()],
      ['config.js', typeof window !== 'undefined' ? window.APP_CONFIG : null],
      ['address', detectFromLocation()]
    ];
    for (const [source, c] of sources) {
      if (c && typeof c.owner === 'string' && c.owner.trim() && typeof c.repo === 'string' && c.repo.trim()) {
        const branch = (typeof c.branch === 'string' && c.branch.trim()) || 'main';
        const staging = (typeof c.staging === 'string' && c.staging.trim()) || DEFAULT_STAGING;
        return {
          owner: c.owner.trim(),
          repo: c.repo.trim(),
          branch,
          staging, // the same as `branch` means saving straight to main, one commit per save
          path: ((typeof c.path === 'string' && c.path.trim()) || (typeof c.dataPath === 'string' && c.dataPath.trim()) || 'data/health.json').replace(/^\/+/, ''),
          source
        };
      }
    }
    return null;
  }

  function saveConfig(cfg) {
    writeLocal(KEY_GITHUB, JSON.stringify({
      owner: cfg.owner.trim(), repo: cfg.repo.trim(),
      branch: (cfg.branch || '').trim() || 'main',
      staging: (cfg.staging || '').trim() || DEFAULT_STAGING,
      path: ((cfg.path || '').trim() || 'data/health.json').replace(/^\/+/, '')
    }));
  }

  const clearConfig = () => writeLocal(KEY_GITHUB, null);
  const getToken = () => (readLocal(KEY_TOKEN) || '').trim();
  const setToken = (token) => writeLocal(KEY_TOKEN, token.trim() || null);
  const clearToken = () => writeLocal(KEY_TOKEN, null);

  function fileUrl(cfg, branch = cfg.branch) {
    const path = cfg.path.split('/').map(encodeURIComponent).join('/');
    return `https://github.com/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/blob/${encodeURIComponent(branch)}/${path}`;
  }

  // ---------- GitHub Contents API ----------

  function decodeBase64(b64) {
    const bin = atob(b64.replace(/\s/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function encodeBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }

  const repoUrl = (cfg) => `${API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;

  function contentsUrl(cfg) {
    const path = cfg.path.split('/').map(encodeURIComponent).join('/');
    return `${repoUrl(cfg)}/contents/${path}`;
  }

  async function httpError(res, cfg, method, branch = cfg.branch) {
    let detail = '';
    try { detail = (await res.json()).message || ''; } catch (_) { /* body isn't JSON */ }
    const s = res.status;
    const hasToken = !!getToken();
    if (s === 401) {
      return new StoreError('auth', 'GitHub odrzucił token (401). Mógł wygasnąć albo został wklejony z błędem. Wygeneruj nowy i wklej go w ustawieniach.', s);
    }
    if (s === 429 || (s === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(detail)))) {
      return new StoreError('rate', hasToken
        ? 'Limit zapytań do GitHuba na tę godzinę się wyczerpał. Spróbuj za kilka minut.'
        : 'Limit zapytań do GitHuba bez tokenu (60 na godzinę) się wyczerpał. Dodaj token w ustawieniach albo spróbuj później.', s);
    }
    if (s === 403) {
      return new StoreError('forbidden', `Token nie ma dostępu do ${cfg.owner}/${cfg.repo}${detail ? ` (${detail})` : ''}. ` +
        `W ustawieniach tokenu na GitHubie: Repository access → Only select repositories → ${cfg.repo}, ` +
        'a w Repository permissions → Contents: Read and write. Sam wybór „Public repositories” daje tylko odczyt.', s);
    }
    if (s === 404) {
      const where = `${cfg.path} w ${cfg.owner}/${cfg.repo} (gałąź ${branch})`;
      if (method === 'GET') {
        return new StoreError('not-found', hasToken
          ? `Nie znaleziono ${where}. Jeśli nazwy się zgadzają, pierwszy zapis utworzy ten plik.`
          : `Nie znaleziono ${where}. Jeśli repozytorium jest prywatne, dodaj token w ustawieniach.`, s);
      }
      return new StoreError('not-found', `Nie można zapisać do ${where}. Sprawdź nazwę repozytorium i gałęzi oraz to, czy token ma do nich dostęp.`, s);
    }
    if (s === 409 || (s === 422 && /sha/i.test(detail))) {
      return new StoreError('conflict', 'Plik na GitHubie zmienił się w trakcie zapisu. Spróbuj jeszcze raz.', s);
    }
    if (s === 422) return new StoreError('invalid', `GitHub odrzucił zapis: ${detail || 'nieprawidłowe dane'}.`, s);
    return new StoreError('http', `GitHub zwrócił błąd ${s}${detail ? `: ${detail}` : ''}.`, s);
  }

  async function request(cfg, method, url, body, branch) {
    const headers = { Accept: 'application/vnd.github+json' };
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body) headers['Content-Type'] = 'application/json';
    // A gym basement: the request may hang instead of failing, so it gets a time limit.
    const abort = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = abort ? setTimeout(() => abort.abort(), REQUEST_MS) : 0;
    try {
      let res;
      try {
        res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', signal: abort ? abort.signal : undefined });
        if (res.ok) return await res.json();
      } catch (_) {
        throw new StoreError('network', 'Brak połączenia z GitHubem. Sprawdź internet i spróbuj ponownie.');
      }
      throw await httpError(res, cfg, method, branch);
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchBranchFile(cfg, branch) {
    const json = await request(cfg, 'GET', `${contentsUrl(cfg)}?ref=${encodeURIComponent(branch)}`, null, branch);
    if (Array.isArray(json) || json.type !== 'file') {
      throw new StoreError('invalid', `${cfg.path} w repozytorium nie jest plikiem.`);
    }
    if (typeof json.content !== 'string' || (json.content === '' && json.size > 0)) {
      throw new StoreError('invalid', `${cfg.path} jest za duży dla GitHub Contents API (limit 1 MB).`);
    }
    return { data: parse(decodeBase64(json.content), cfg.path), sha: json.sha, branch };
  }

  // The working branch first. Before the first save it doesn't exist yet, so main is read instead.
  async function fetchFile(cfg) {
    if (cfg.staging === cfg.branch) return fetchBranchFile(cfg, cfg.branch);
    try {
      return await fetchBranchFile(cfg, cfg.staging);
    } catch (err) {
      if (err.kind !== 'not-found') throw err;
      return fetchBranchFile(cfg, cfg.branch);
    }
  }

  // Working branch from the current tip of main. A branch that appeared in the meantime is fine.
  async function createStaging(cfg) {
    const ref = await request(cfg, 'GET', `${repoUrl(cfg)}/git/ref/heads/${encodeURIComponent(cfg.branch)}`);
    try {
      await request(cfg, 'POST', `${repoUrl(cfg)}/git/refs`, { ref: `refs/heads/${cfg.staging}`, sha: ref.object.sha }, cfg.staging);
    } catch (err) {
      if (!(err.kind === 'invalid' && /already exists/i.test(err.message))) throw err;
    }
  }

  function putFile(cfg, text, sha, message) {
    const body = { message, content: encodeBase64(text), branch: cfg.staging };
    if (sha) body.sha = sha;
    return request(cfg, 'PUT', contentsUrl(cfg), body, cfg.staging);
  }

  // ---------- state ----------

  const state = {
    mode: 'empty', // 'github' | 'local' (read-only file next to the app) | 'demo' | 'empty'
    data: normalize({}),
    sha: null,
    branch: null, // where the data came from: the working branch, or main before its first save
    config: null,
    loadedAt: 0,
    cachedAt: 0, // when the copy on this phone was made, if that's what is shown
    error: null
  };
  let beforeDemo = null;

  // The last good copy stays in this browser, so the diary opens (and the gym form knows the last
  // weights) without internet. Saving still goes through GitHub only.
  const cacheId = (cfg) => `${cfg.owner}/${cfg.repo}/${cfg.path}`;
  function writeCache(cfg) {
    writeLocal(KEY_CACHE, JSON.stringify({ id: cacheId(cfg), at: Date.now(), text: serialize(state.data) }));
  }
  function readCache(cfg) {
    try {
      const c = JSON.parse(readLocal(KEY_CACHE) || 'null');
      if (!c || c.id !== cacheId(cfg)) return;
      Object.assign(state, { data: parse(c.text, cfg.path), cachedAt: c.at });
    } catch (_) { /* no usable copy: the banner says what's wrong */ }
  }

  async function load() {
    if (state.mode === 'demo') return state;
    const cfg = getConfig();
    state.config = cfg;
    if (cfg) {
      try {
        const file = await fetchFile(cfg);
        Object.assign(state, { mode: 'github', data: file.data, sha: file.sha, branch: file.branch, error: null, cachedAt: 0 });
        writeCache(cfg);
      } catch (err) {
        if (err.kind === 'network' && !state.loadedAt) readCache(cfg);
        // Keep whatever was shown before; the banner explains what went wrong.
        Object.assign(state, { mode: 'github', error: err instanceof StoreError ? err : new StoreError('http', String(err)) });
      }
      state.loadedAt = Date.now();
      return state;
    }
    // No repo configured: try the data file next to the app (IntelliJ preview, local server).
    try {
      const res = await fetch(LOCAL_FILE, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      Object.assign(state, { mode: 'local', data: parse(await res.text(), 'data/health.json'), sha: null, error: null });
    } catch (err) {
      if (err instanceof StoreError) Object.assign(state, { mode: 'local', error: err });
      else Object.assign(state, { mode: 'empty', data: normalize({}), sha: null, error: null });
    }
    state.loadedAt = Date.now();
    return state;
  }

  function canWrite() {
    if (state.mode === 'demo') return true;
    return state.mode === 'github' && !!getToken() && !(state.error && state.error.kind === 'parse');
  }

  const clone = (x) => JSON.parse(JSON.stringify(x));
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Every save: fetch the current file and sha, apply the change to that, write it back to the
  // working branch (created from main on the first save). A 409 means someone (usually Claude)
  // saved in between, so the whole cycle repeats.
  async function commit(mutate, message) {
    if (state.mode === 'demo') {
      state.data = normalize(mutate(clone(state.data)));
      return { url: null };
    }
    if (!canWrite()) {
      throw new StoreError('readonly', 'Tylko podgląd. Dodaj token w ustawieniach, żeby zapisywać.');
    }
    const cfg = getConfig();
    for (let attempt = 1; ; attempt++) {
      let fresh;
      try {
        fresh = await fetchFile(cfg);
      } catch (err) {
        if (err.kind !== 'not-found') throw err;
        fresh = { data: normalize({}), sha: null, branch: null }; // no file yet: this save creates it
      }
      const next = normalize(mutate(clone(fresh.data)));
      if (fresh.sha && serialize(next) === serialize(fresh.data)) {
        Object.assign(state, { mode: 'github', data: next, sha: fresh.sha, branch: fresh.branch, error: null, loadedAt: Date.now(), cachedAt: 0 });
        writeCache(cfg);
        return { url: null, unchanged: true };
      }
      const msg = typeof message === 'function' ? message(next) : message;
      try {
        if (fresh.branch !== cfg.staging) await createStaging(cfg);
        const res = await putFile(cfg, serialize(next), fresh.sha, msg);
        Object.assign(state, { mode: 'github', data: next, sha: res.content ? res.content.sha : null, branch: cfg.staging, error: null, loadedAt: Date.now(), cachedAt: 0 });
        writeCache(cfg);
        return { url: res.commit && res.commit.html_url ? res.commit.html_url : null };
      } catch (err) {
        if (err.kind === 'conflict' && attempt < 3) {
          await sleep(500 * attempt);
          continue;
        }
        throw err;
      }
    }
  }

  const blank = (v) => v === undefined || v === null || v === '';
  const sameValue = (a, b) => (blank(a) ? undefined : a) === (blank(b) ? undefined : b);

  function entryMessage(e, date) {
    if (!e) return `log: ${date}`;
    const parts = [];
    if (e.weight != null) parts.push(`${e.weight} kg`);
    if (e.kcal != null) parts.push(`${e.kcal} kcal`);
    DF.stats.MACROS.forEach(({ key, short }) => { if (e[key] != null) parts.push(`${short} ${e[key]} g`); });
    if (e.training) parts.push(e.training);
    if (e.mood != null) parts.push(`${e.mood}/5`);
    if (e.sleep != null) parts.push(`${e.sleep} h snu`);
    if (e.sleepScore != null) parts.push(`sen ${e.sleepScore}/100`);
    if (!parts.length && e.note) parts.push('notatka');
    return parts.length ? `log: ${date} (${parts.join(', ')})` : `log: ${date}`;
  }

  // `values` is the form content, `original` the entry as it looked when the form was filled.
  // Fields the user didn't touch keep the value that is on GitHub now, so an edit made from
  // chat in the meantime isn't overwritten by stale form data. Garmin fields aren't in the form
  // and always stay as they are.
  function mergeForm(server, values, original) {
    const merged = Object.assign({}, server || {}, { date: values.date });
    FORM_FIELDS.forEach((f) => {
      const mine = values[f];
      const touched = !server || !sameValue(mine, original ? original[f] : undefined);
      if (!touched) return;
      if (blank(mine)) delete merged[f];
      else merged[f] = mine;
      if (FOOD_FIELDS.includes(f)) delete merged.kcalFrom; // typed by hand: the sync leaves it alone from now on
    });
    return merged;
  }

  function upsertEntry(values, original) {
    const date = values.date;
    return commit((data) => {
      const i = data.entries.findIndex((e) => e.date === date);
      const merged = mergeForm(i >= 0 ? data.entries[i] : null, values, original);
      if (i >= 0) data.entries[i] = merged;
      else data.entries.push(merged);
      return data;
    }, (next) => entryMessage(next.entries.find((e) => e.date === date), date));
  }

  // Gym sessions: [{ date, training, gym, lines }], one commit for all of them (a whole pasted note).
  // Sets `workout` and, when given, `training` and `gym`; empty `lines` removes the session but keeps the day.
  function saveWorkouts(days) {
    const list = (days || []).filter((d) => d && U.isValidKey(d.date));
    if (!list.length) return Promise.resolve({ url: null, unchanged: true });
    return commit((data) => putWorkouts(data, list), workoutMessage(list));
  }

  function putWorkouts(data, list) {
    list.forEach((d) => {
      const i = data.entries.findIndex((e) => e.date === d.date);
      const e = i >= 0 ? data.entries[i] : { date: d.date };
      const lines = (d.lines || []).filter((x) => typeof x === 'string' && x.trim());
      if (lines.length) e.workout = lines;
      else { delete e.workout; delete e.gym; }
      if (d.training) e.training = d.training;
      if (d.gym && lines.length) e.gym = d.gym;
      if (i >= 0) data.entries[i] = e;
      else data.entries.push(e);
    });
    return data;
  }

  // The file as it will look once the sessions waiting on this phone are sent.
  const withWorkouts = (data, list) => (list.length ? normalize(putWorkouts(clone(data), list)) : data);

  // "free", "sick" or null for a day.
  function setDayType(date, type) {
    const word = type === 'free' ? 'wolny dzień' : type === 'sick' ? 'coś mnie bierze' : 'zwykły dzień';
    return commit((data) => {
      const i = data.entries.findIndex((e) => e.date === date);
      const e = i >= 0 ? data.entries[i] : { date };
      if (type) e.dayType = type;
      else delete e.dayType;
      if (i >= 0) data.entries[i] = e;
      else data.entries.push(e);
      return data;
    }, `log: ${date} (${word})`);
  }

  function workoutMessage(days) {
    const n = (d) => (d.lines || []).length;
    if (days.length === 1) {
      const d = days[0];
      if (!n(d)) return `trening: usuń ${d.date}`;
      return `trening: ${d.date} (${d.training ? `${d.training}, ` : ''}${n(d)} ${U.plural(n(d), 'ćwiczenie', 'ćwiczenia', 'ćwiczeń')})`;
    }
    const dates = days.map((d) => d.date).sort();
    return `trening: ${dates.join(', ')} (${days.length} ${U.plural(days.length, 'trening', 'treningi', 'treningów')})`;
  }

  function deleteEntry(date) {
    return commit((data) => {
      data.entries = data.entries.filter((e) => e.date !== date);
      return data;
    }, `log: usuń ${date}`);
  }

  // A patch value of null removes that setting (used for cleared macro targets).
  function saveSettings(patch) {
    return commit((data) => {
      const merged = Object.assign({}, data.settings, patch);
      Object.keys(merged).forEach((k) => { if (merged[k] === null) delete merged[k]; });
      data.settings = normalizeSettings(merged);
      return data;
    }, (next) => settingsMessage(next.settings));
  }

  function settingsMessage(s) {
    const macros = DF.stats.MACROS
      .filter(({ key }) => s[`${key}Target`] != null)
      .map(({ key, short }) => `${short} ${s[`${key}Target`]} g`);
    return `settings: cel ${s.targetWeight} kg do ${s.targetDate}, ${s.kcalTarget} kcal` +
      `${macros.length ? `, ${macros.join(', ')}` : ''}, ${s.weeklyTrainings} treningi/tydz.`;
  }

  // ---------- Garmin ----------

  // Garmin activity types (activityType.typeKey) → a Polish label. Training names from the settings
  // ("Rower", "Bieganie") are matched against these labels.
  const GARMIN_ACTIVITIES = [
    [/cycl|biking|ride|bike/, 'Rower'],
    [/run/, 'Bieganie'],
    [/strength/, 'Siłownia'],
    [/swim/, 'Pływanie'],
    [/hik/, 'Wędrówka'],
    [/walk/, 'Spacer'],
    [/yoga|pilates/, 'Joga'],
    [/elliptical|rowing|stair|cardio|hiit/, 'Cardio']
  ];
  const CARDIO = ['Rower', 'Bieganie', 'Pływanie', 'Cardio'];

  function garminLabel(a) {
    const type = String(a.type || '').toLowerCase();
    const hit = GARMIN_ACTIVITIES.find(([re]) => re.test(type));
    return hit ? hit[1] : (String(a.name || '').trim() || 'Aktywność');
  }

  function fmtMinutes(min) {
    const m = Math.round(min);
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  }

  // "Rower 40,2 km, 1 h 32 min; Siłownia 58 min"
  function activitySummary(list) {
    return list.map((a) => {
      const parts = [garminLabel(a)];
      const km = U.parseNumber(a.km);
      if (km != null && km >= 0.1) parts.push(`${String(Math.round(km * 10) / 10).replace('.', ',')} km${a.min ? ',' : ''}`);
      const min = U.parseNumber(a.min);
      if (min != null && min >= 1) parts.push(fmtMinutes(min));
      return parts.join(' ');
    }).join('; ').slice(0, 200);
  }

  // A training name from the settings for the day's Garmin activities, or null. Strength sessions
  // can't be told apart (Upper A or Lower?), so only named cardio is matched: "Rower", "Bieganie",
  // else "Inne Cardio" when the settings have it.
  function garminTraining(list, trainings) {
    const longest = list.slice().sort((a, b) => (U.parseNumber(b.min) || 0) - (U.parseNumber(a.min) || 0));
    for (const a of longest) {
      const label = garminLabel(a);
      if (trainings.includes(label)) return label;
      if (CARDIO.includes(label) && trainings.includes('Inne Cardio')) return 'Inne Cardio';
    }
    return null;
  }

  // Days from scripts/garmin_fetch.py → the diary. Garmin-only fields are Garmin's and get updated.
  // Sleep, sleep score, weight and training are filled only when empty: what you type always wins.
  // A missing key or null means "Garmin didn't say", never "delete".
  function applyGarmin(data, days) {
    const next = clone(data);
    const changed = [];
    (Array.isArray(days) ? days : []).forEach((g) => {
      if (!g || !U.isValidKey(g.date)) return;
      const i = next.entries.findIndex((e) => e.date === g.date);
      const before = i >= 0 ? next.entries[i] : null;
      const e = Object.assign({ date: g.date }, before || {});
      const has = (k) => g[k] !== undefined && g[k] !== null;
      GARMIN_FIELDS.forEach((k) => { if (k !== 'activity' && has(k)) e[k] = g[k]; });
      if (Array.isArray(g.activities)) {
        if (g.activities.length) e.activity = activitySummary(g.activities);
        else delete e.activity;
        const training = garminTraining(g.activities, next.settings.trainings || []);
        if (training && !e.training) e.training = training;
      }
      ['sleep', 'sleepScore', 'weight'].forEach((k) => { if (has(k) && e[k] === undefined) e[k] = g[k]; });
      const clean = cleanEntry(e);
      if (!clean || JSON.stringify(clean) === JSON.stringify(before && cleanEntry(before))) return;
      if (i >= 0) next.entries[i] = clean;
      else next.entries.push(clean);
      changed.push(g.date);
    });
    return { data: normalize(next), days: changed.sort() };
  }

  const garminMessage = (days) => `garmin: ${days.join(', ')}`;

  // ---------- Fitatu ----------

  // Daily totals from the phone (relay/fitatu-relay.gs) → the diary. They come several times a day and
  // each one replaces the previous. Calories or macros typed by hand (no `kcalFrom`) always win.
  function applyFitatu(data, days, today = U.todayKey()) {
    const next = clone(data);
    const changed = [];
    (Array.isArray(days) ? days : []).forEach((d) => {
      if (!d || !U.isValidKey(d.date) || d.date > today || U.diffDays(d.date, today) > 31) return;
      const kcal = U.parseNumber(d.kcal);
      if (kcal == null || kcal <= 0 || kcal > LIMITS.kcal[1]) return;
      const i = next.entries.findIndex((e) => e.date === d.date);
      const before = i >= 0 ? next.entries[i] : { date: d.date };
      if (before.kcalFrom !== 'fitatu' && FOOD_FIELDS.some((k) => before[k] !== undefined)) return;
      const e = Object.assign({}, before, { kcal, kcalFrom: 'fitatu' });
      DF.stats.MACROS.forEach(({ key }) => {
        const g = U.parseNumber(d[key]);
        if (g != null) e[key] = g;
        else delete e[key];
      });
      const clean = cleanEntry(e);
      if (JSON.stringify(clean) === JSON.stringify(cleanEntry(before))) return;
      if (i >= 0) next.entries[i] = clean;
      else next.entries.push(clean);
      changed.push(clean);
    });
    return { data: normalize(next), days: changed.sort(DF.stats.byDate) };
  }

  const fitatuMessage = (days) => `fitatu: ${days.map((e) => `${e.date} (${e.kcal} kcal)`).join(', ')}`;

  // ---------- weekly commit to main ----------

  // The finished week on a given day: Monday to the last Sunday before `today`.
  // On Monday 2027-01-11 that is 2027-01-04 to 2027-01-10.
  function weekWindow(today) {
    const end = U.addDays(U.weekStart(today), -1); // the Sunday before the current week
    return { start: U.addDays(end, -6), end };
  }

  // Three-way merge by day: what the working branch changed since `base` (where it split off main)
  // wins, everything else stays as on main. So a stale working branch never wipes days that were
  // saved straight to main (on 2026-10-18 that deleted 2026-10-11..16). Without `base` the working
  // branch wins everywhere.
  function combine(main, staged, base = main) {
    const byDate = (d) => new Map(d.entries.map((e) => [e.date, JSON.stringify(e)]));
    const [m, s, b] = [byDate(main), byDate(staged), byDate(base)];
    const entries = [...new Set([...m.keys(), ...s.keys()])]
      .map((k) => (s.get(k) !== b.get(k) ? s.get(k) : m.get(k)))
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const keep = JSON.stringify(staged.settings) === JSON.stringify(base.settings) ? main : staged;
    return normalize(Object.assign({}, keep, { entries }));
  }

  // main + the working branch → the new main (`data`) and the new working branch (`staged`). Days up
  // to `end` and the settings come from the working branch (so edits and deletions of older days come
  // along too), later days stay as they are on main and wait for their own week.
  function weeklyMerge(main, staged, end, base) {
    const all = combine(main, staged, base);
    const data = normalize(Object.assign({}, all, {
      entries: [...all.entries.filter((e) => e.date <= end), ...main.entries.filter((e) => e.date > end)]
    }));
    const line = (d) => new Map(d.entries.filter((e) => e.date <= end).map((e) => [e.date, JSON.stringify(e)]));
    const before = line(main);
    const after = line(data);
    const days = [...new Set([...before.keys(), ...after.keys()])]
      .filter((k) => before.get(k) !== after.get(k))
      .sort();
    const settings = JSON.stringify(main.settings) !== JSON.stringify(data.settings);
    return { data, staged: all, days, settings, changed: serialize(data) !== serialize(main) };
  }

  function weeklyMessage(win, merged) {
    const inWeek = merged.data.entries.filter((e) => e.date >= win.start && e.date <= win.end).length;
    const older = merged.days.filter((d) => d < win.start);
    const parts = [`${inWeek} ${U.plural(inWeek, 'dzień', 'dni', 'dni')} z wpisem`];
    if (older.length > 5) parts.push(`poprawki: ${older.length} dni, ${older[0]} – ${older[older.length - 1]}`);
    else if (older.length) parts.push(`poprawki: ${older.join(', ')}`);
    if (merged.settings) parts.push('cele');
    return `log: tydzień ${win.start} – ${win.end} (${parts.join(', ')})`;
  }

  // ---------- demo ----------

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Ten weeks of believable data ending today: slow downward trend, water bumps on Mondays,
  // a few heavy weekends, one plan of 4 sessions a week kept about 90% of the time.
  function demoData(today) {
    const end = today || U.todayKey();
    const rnd = mulberry32(20260928);
    const DAYS = 70;
    const start = U.addDays(end, -(DAYS - 1));
    const settings = normalizeSettings(Object.assign({}, DEFAULT_SETTINGS, {
      startDate: start, startWeight: 85, targetDate: U.addDays(start, 184),
      proteinTarget: 160, fatTarget: 70, carbsTarget: 290
    }));
    const missed = new Set([9, 23, 24, 41, 57]);
    const plan = { 0: 'Upper A', 2: 'Lower', 3: 'Upper B', 6: 'Rower' };
    const entries = [];
    for (let i = 0; i < DAYS; i++) {
      const r = [rnd(), rnd(), rnd(), rnd(), rnd(), rnd()]; // fixed draws per day keep the data stable
      if (missed.has(i)) continue;
      const date = U.addDays(start, i);
      const wd = U.weekdayIndex(date);
      const isToday = i === DAYS - 1;
      const e = { date };
      if (r[0] > 0.06 || isToday) {
        e.weight = Math.round((85.2 - 0.055 * i + (r[1] - 0.5) * 0.7 + (wd === 0 ? 0.35 : 0)) * 10) / 10;
      }
      if (!isToday) {
        const binge = wd >= 5 && r[2] < 0.35;
        e.kcal = Math.round((binge ? 2800 + r[3] * 500 : 2300 + r[3] * 300) / 10) * 10;
        if (plan[wd] && r[4] < 0.9) e.training = plan[wd];
        const mood = 3.4 + (r[5] - 0.5) * 2.2 + (e.training ? 0.5 : 0) - (binge ? 0.3 : 0);
        e.mood = U.clamp(Math.round(mood), 2, 5);
        // Derived from the day's existing draws, so adding sleep didn't reshuffle the other fields.
        e.sleep = Math.round((6.1 + r[5] * 2 + (r[1] - 0.5) * 0.6) * 4) / 4;
        e.sleepScore = U.clamp(Math.round(52 + r[5] * 38 + (r[3] - 0.5) * 10), 40, 96);
        if (r[0] > 0.18) { // macros on most days, carbs fill the rest of the calories
          e.protein = Math.round(140 + r[4] * 45 - (binge ? 15 : 0));
          e.fat = Math.round(58 + r[2] * 30 + (binge ? 25 : 0));
          e.carbs = Math.max(80, Math.round((e.kcal - 4 * e.protein - 9 * e.fat) / 4));
        }
      }
      // What a Garmin watch would add, from the same draws: steps, resting heart rate, HRV, Body Battery.
      e.steps = Math.round((isToday ? 2400 + r[4] * 2500 : 6200 + r[4] * 6000 + (e.training === 'Rower' ? 3500 : 0)) / 10) * 10;
      e.restingHr = Math.round(58 + (1 - r[5]) * 6 - i * 0.05);
      e.stress = Math.round(20 + r[3] * 26 + (e.mood === 2 ? 12 : 0));
      e.bodyBatteryHigh = Math.min(100, Math.round(58 + r[5] * 40));
      e.bodyBatteryLow = Math.round(isToday ? 45 + r[2] * 20 : 8 + r[2] * 24);
      e.hrv = Math.round(40 + r[5] * 20 + i * 0.06);
      e.hrvStatus = e.hrv >= 50 ? 'balanced' : e.hrv >= 44 ? 'unbalanced' : 'low';
      e.vo2max = Math.round((45.2 + i * 0.012) * 10) / 10;
      entries.push(e);
    }
    const note = (test, text) => {
      const e = entries.find(test);
      if (e && !e.note) e.note = text;
    };
    const idx = (e) => U.diffDays(start, e.date);
    note((e) => e.training === 'Lower' && idx(e) >= 4, 'Przysiad 100 kg × 5, nowy rekord.');
    note((e) => e.mood === 2 && idx(e) >= 12, 'Słabo spałem, trening na pół gwizdka.');
    note((e) => e.kcal >= 3000 && idx(e) >= 25, 'Wesele u znajomych.');
    note((e) => e.training === 'Rower' && idx(e) >= 40, 'Rower 48 km, spokojne tempo.');
    note((e) => e.training === 'Upper B' && idx(e) >= 55, 'Wyciskanie 80 kg × 6.');
    // Gym notes for the strength days, slowly getting stronger.
    const PLANS = {
      'Upper A': [['Pull up', 10, 2.5, 6], ['M bench press', 80, 2.5, 8], ['CSR', 110, 5, 8], ['DB side delts', 10, 1, 10], ['C triceps pushdown', 40, 2.5, 10], ['Allahy', 50, 5, 10]],
      Lower: [['Squat', 90, 2.5, 6], ['RDL', 90, 5, 8], ['Leg press', 160, 10, 10], ['Leg curl', 50, 2.5, 10], ['Calves', 80, 5, 12]],
      'Upper B': [['Lat pulldown', 70, 2.5, 8], ['M bench press', 80, 2.5, 8], ['C lats pullover', 45, 2.5, 8], ['DB side delts', 10, 1, 10], ['DB incline biceps', 14, 1, 8], ['C overhead triceps', 45, 2.5, 8]]
    };
    entries.forEach((e) => {
      const plan = PLANS[e.training];
      if (!plan || e.date === end) return;
      const week = Math.floor(idx(e) / 7);
      e.workout = plan.map(([name, kg, step, reps], k) => {
        const w = kg + step * Math.floor((week + k) / 3);
        const top = reps + ((week + k) % 3);
        const sets = top > reps ? `1x${top}, 1x${top - 1}` : `2x${top}`;
        return `${name} ${String(w).replace('.', ',')} - ${sets}`;
      });
    });
    return normalize({ settings, entries });
  }

  function enterDemo() {
    if (state.mode !== 'demo') {
      beforeDemo = { mode: state.mode, data: state.data, sha: state.sha, error: state.error, loadedAt: state.loadedAt, config: state.config };
    }
    Object.assign(state, { mode: 'demo', data: demoData(), sha: null, error: null });
  }

  function exitDemo() {
    if (state.mode !== 'demo') return;
    Object.assign(state, beforeDemo || { mode: 'empty', data: normalize({}), sha: null, error: null, loadedAt: 0, config: null });
    beforeDemo = null;
  }

  DF.store = {
    DEFAULT_SETTINGS, ENTRY_FIELDS, MACRO_TARGETS, LIMITS, StoreError, state,
    load, canWrite, upsertEntry, deleteEntry, saveSettings, saveWorkouts, withWorkouts, setDayType, workoutMessage, enterDemo, exitDemo,
    readLocal, writeLocal,
    getConfig, saveConfig, clearConfig, getToken, setToken, clearToken, fileUrl,
    normalize, normalizeSettings, cleanEntry, serialize, parse, entryMessage, settingsMessage, demoData,
    weekWindow, weeklyMerge, weeklyMessage,
    FORM_FIELDS, GARMIN_FIELDS, HRV_STATUSES, mergeForm, applyGarmin, activitySummary, garminMessage, applyFitatu, fitatuMessage
  };
})(window.DF = window.DF || {});
