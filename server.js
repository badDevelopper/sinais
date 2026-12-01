const express = require('express');
const path = require('path');
const cors = require('cors');
const fs = require('fs');

const app = express();
// Load port from process.env.PORT, port.json, site-config.json, or default to 3303
let PORT = process.env.PORT;
if (!PORT) {
  try {
    const portPath = path.join(__dirname, 'port.json');
    if (fs.existsSync(portPath)) {
      const portCfg = JSON.parse(fs.readFileSync(portPath, 'utf8'));
      if (portCfg.port) {
        PORT = portCfg.port;
      }
    }
  } catch (e) {
    console.error('Error reading port.json:', e);
  }
}
if (!PORT) {
  try {
    const cfgPath = path.join(__dirname, 'site-config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (cfg.port) {
        PORT = cfg.port;
      }
    }
  } catch (e) {
    console.error('Error reading site-config.json:', e);
  }
}
if (!PORT) {
  PORT = 3303;
}

app.use(cors());
app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ extended: true, limit: '100mb' }));

const publicDir = __dirname;

// Dynamic index.html – replaces OG/meta tags with site-config values
app.get(['/', '/index.html'], (req, res) => {
  try {
    let html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
    const cfgPath = path.join(__dirname, 'site-config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      const name = cfg.siteName || 'Slot';
      const desc = `${name} - Site de Sinais Slots`;
      html = html.replace(/<title>[^<]*<\/title>/, `<title>${name}</title>`);
      html = html.replace(/(<meta\s+name="description"\s+content=")[^"]*"/, `$1${desc}"`);
      html = html.replace(/(<meta\s+property="og:title"\s+content=")[^"]*"/, `$1${name}"`);
      html = html.replace(/(<meta\s+property="og:description"\s+content=")[^"]*"/, `$1${desc}"`);
    }
    res.type('html').send(html);
  } catch (e) {
    res.sendFile(path.join(publicDir, 'index.html'));
  }
});

app.use(express.static(publicDir));

/* ===================================================
   VISITOR COUNTER - persisted across restarts
   =================================================== */
const visitorStatsFile = path.join(__dirname, 'visitor-stats.json');

function localDayKey(date = new Date()) {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function randomDailyVisits() {
  return Math.floor(Math.random() * 41) + 10;
}

function randomFirstMinuteVisits() {
  return Math.floor(Math.random() * 16) + 5;
}

function randomConnectedNow() {
  return Math.floor(Math.random() * 8) + 2;
}

function createVisitorStats() {
  // A base nasce em zero. O bônus de primeiro minuto é controlado separadamente.
  return {
    total: 0,
    lastDailyIncrease: localDayKey(),
    createdAt: Date.now(),
    firstMinuteBonusApplied: false,
    firstVisitRegistered: false,
    connectedNow: randomConnectedNow(),
    lastConnectedUpdate: Date.now()
  };
}

function readVisitorStats() {
  try {
    if (fs.existsSync(visitorStatsFile)) {
      const stats = JSON.parse(fs.readFileSync(visitorStatsFile, 'utf8'));
      if (Number.isFinite(stats.total) && stats.lastDailyIncrease) return stats;
    }
  } catch (error) {
    console.error('Erro ao ler contador de acessos:', error);
  }

  const stats = createVisitorStats();
  fs.writeFileSync(visitorStatsFile, JSON.stringify(stats, null, 2), 'utf8');
  return stats;
}

function saveVisitorStats(stats) {
  fs.writeFileSync(visitorStatsFile, JSON.stringify(stats, null, 2), 'utf8');
}

function applyDailyVisits(stats) {
  const today = localDayKey();
  if (stats.lastDailyIncrease !== today) {
    stats.total += randomDailyVisits();
    stats.lastDailyIncrease = today;
  }
}

function applyFirstMinuteBonus(stats) {
  if (stats.firstMinuteBonusApplied) return false;

  // O registro do primeiro início permanece salvo e não é reiniciado pelo servidor.
  if (!Number.isFinite(stats.createdAt)) stats.createdAt = Date.now();
  if (Date.now() - stats.createdAt < 60000) return false;

  stats.total += randomFirstMinuteVisits();
  stats.firstMinuteBonusApplied = true;
  return true;
}

function syncVisitorStats(stats) {
  const totalBefore = stats.total;
  applyDailyVisits(stats);
  applyFirstMinuteBonus(stats);
  return stats.total !== totalBefore;
}

function getConnectedNow(stats) {
  const now = Date.now();
  if (!Number.isInteger(stats.connectedNow) || !Number.isFinite(stats.lastConnectedUpdate)) {
    stats.connectedNow = randomConnectedNow();
    stats.lastConnectedUpdate = now;
    return true;
  }

  if (now - stats.lastConnectedUpdate >= 30000) {
    const previousConnected = stats.connectedNow;
    const nextConnected = randomConnectedNow();

    // Quando há mais pessoas conectadas, simula a mesma quantidade de novos acessos.
    if (nextConnected > previousConnected) {
      stats.total += nextConnected - previousConnected;
    }

    stats.connectedNow = nextConnected;
    stats.lastConnectedUpdate = now;
    return true;
  }

  return false;
}

// Cada carregamento da página é contabilizado, inclusive um F5/atualização.
app.post('/api/visitor-stats/visit', (req, res) => {
  const stats = readVisitorStats();
  syncVisitorStats(stats);
  // Mantém o primeiro carregamento em zero; os seguintes (inclusive F5) contam +1.
  if (stats.firstVisitRegistered) {
    stats.total += 1;
  } else {
    stats.firstVisitRegistered = true;
  }
  getConnectedNow(stats);
  saveVisitorStats(stats);

  res.set('Cache-Control', 'no-store');
  res.json({
    total: stats.total,
    connectedNow: stats.connectedNow
  });
});

// Valor compartilhado e persistente, renovado no máximo uma vez a cada 30 segundos.
app.get('/api/visitor-stats/online', (req, res) => {
  const stats = readVisitorStats();
  const statsChanged = syncVisitorStats(stats);
  if (getConnectedNow(stats) || statsChanged) saveVisitorStats(stats);

  res.set('Cache-Control', 'no-store');
  res.json({ total: stats.total, connectedNow: stats.connectedNow });
});

/* ===================================================
   GAME DATA - All providers loaded from scrapper/export
   =================================================== */

const exportDir = path.join(__dirname, 'scrapper', 'export');

// Provider config: maps export folder -> frontend provider key
const PROVIDERS = [
  { folder: 'pg', key: 'pg' },
  { folder: 'pragmatic', key: 'pp' },
  { folder: 'wg-games', key: 'wg' },
  { folder: 'tada-games', key: 'tada' },
];

// Load all export JSONs for each provider
const providerData = {};
for (const p of PROVIDERS) {
  const dir = path.join(exportDir, p.folder);
  const allFile = path.join(dir, 'all.json');
  const hotFile = path.join(dir, 'hot.json');
  const newFile = path.join(dir, 'new.json');

  const allGames = fs.existsSync(allFile) ? JSON.parse(fs.readFileSync(allFile, 'utf8')) : [];
  const hotGames = fs.existsSync(hotFile) ? JSON.parse(fs.readFileSync(hotFile, 'utf8')) : [];
  const newGames = fs.existsSync(newFile) ? JSON.parse(fs.readFileSync(newFile, 'utf8')) : [];

  providerData[p.key] = {
    all: allGames,
    hotSet: new Set(hotGames.map(g => g.cardNo)),
    newSet: new Set(newGames.map(g => g.cardNo)),
  };

  console.log(`📦 ${p.key}: ${allGames.length} jogos (${hotGames.length} hot, ${newGames.length} new)`);
}

/* ===================================================
   SIGNAL PAGES - one signal page for every game
   =================================================== */
const gerarSinaisFile = path.join(exportDir, 'gerar-sinais', 'list.json');
const gerarSinaisData = fs.existsSync(gerarSinaisFile)
  ? JSON.parse(fs.readFileSync(gerarSinaisFile, 'utf8'))
  : [];
const legacySignalSlugs = new Set(gerarSinaisData.map(game => game.slug));

function slugifyGameName(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function getSignalSlug(title, provider) {
  const baseSlug = slugifyGameName(title);
  return legacySignalSlugs.has(baseSlug) ? baseSlug : `${baseSlug}-${provider}`;
}

function getAllSignalGames() {
  const games = [...gerarSinaisData];
  const slugs = new Set(games.map(game => game.slug));

  for (const [providerKey, data] of Object.entries(providerData)) {
    data.all.forEach(game => {
      const slug = getSignalSlug(game.title, providerKey);
      if (slugs.has(slug)) return;
      slugs.add(slug);
      games.push({
        slug,
        title: game.title,
        image: buildLocalImgUrl(providerKey, game.cardNo, game.image, 'banner'),
        bgColor: game.bgColor || 'rgb(30, 30, 40)'
      });
    });
  }

  return games;
}

/* ===================================================
   SIGNAL GENERATOR - dynamic, changes every 5 minutes
   =================================================== */
function generateSignal(gameName, field) {
  const now = new Date();
  const period = Math.floor(now.getTime() / 300000);
  let hash = 0;
  const str = gameName + field + period;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash % 101);
}

/* ===================================================
   IMAGE URL BUILDERS - serve locally
   =================================================== */
const IMG_FOLDERS = {
  pg: { banner: 'games-pg', icon: 'games-pg-icon' },
  pp: { banner: 'capa-games-pp', icon: 'icons-pp' },
  wg: { banner: 'games-wg', icon: 'games-wg' },
  tada: { banner: 'games-tada', icon: 'games-tada' },
};

/** Extrai extensão de uma URL (fallback .webp) */
function getExtFromUrl(url) {
  if (!url) return '.webp';
  try {
    const pathname = new URL(url).pathname;
    const ext = path.extname(pathname);
    if (ext && ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'].includes(ext.toLowerCase())) {
      return ext.toLowerCase();
    }
  } catch (e) { }
  return '.webp';
}

/** Constrói URL local: /image/<folder>/<cardNo><ext> */
function buildLocalImgUrl(providerKey, cardNo, originalUrl, type) {
  const folders = IMG_FOLDERS[providerKey] || IMG_FOLDERS.pg;
  const folder = type === 'icon' ? folders.icon : folders.banner;
  const ext = getExtFromUrl(originalUrl);
  return `/image/${folder}/${cardNo}${ext}`;
}

/* ===================================================
   IMAGE PROXY ROUTE - local cache + remote fallback
   =================================================== */
const REMOTE_BASE = 'https://www.grupofpsinais.com/image';

function generatePlaceholderSVG(text) {
  const label = text || 'Game';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
    <defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" style="stop-color:#1a1a2e"/>
      <stop offset="100%" style="stop-color:#16213e"/>
    </linearGradient></defs>
    <rect width="400" height="400" fill="url(#g)"/>
    <text x="200" y="190" text-anchor="middle" fill="#e0e0e0" font-family="Arial,sans-serif" font-size="18" font-weight="bold">${label}</text>
    <text x="200" y="220" text-anchor="middle" fill="#888" font-family="Arial,sans-serif" font-size="13">Imagem indisponível</text>
  </svg>`;
}

app.get('/image/:folder/:file', async (req, res) => {
  const { folder, file } = req.params;
  // Sanitize inputs
  if (folder.includes('..') || file.includes('..')) return res.status(400).send('Bad request');

  const localDir = path.join(__dirname, 'assets', 'games', folder);
  const localPath = path.join(localDir, file);

  // 1. Try exact file
  if (fs.existsSync(localPath)) {
    return res.sendFile(localPath);
  }

  // 1b. Try alternative extensions
  const baseName = file.replace(/\.[^.]+$/, '');
  const tryExts = ['.webp', '.png', '.jpg', '.jpeg', '.avif', '.gif'];
  for (const ext of tryExts) {
    const altPath = path.join(localDir, baseName + ext);
    if (fs.existsSync(altPath)) {
      return res.sendFile(altPath);
    }
  }

  // 2. Fetch from remote, cache locally
  try {
    const remoteUrl = `${REMOTE_BASE}/${folder}/${file}`;
    const response = await fetch(remoteUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'image/webp,image/*,*/*',
        'Referer': 'https://www.grupofpsinais.com/',
      },
      signal: AbortSignal.timeout(5000),
    });

    if (response.ok) {
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > 500) {
        fs.mkdirSync(localDir, { recursive: true });
        fs.writeFileSync(localPath, buffer);
        res.set('Content-Type', response.headers.get('content-type') || 'image/webp');
        return res.send(buffer);
      }
    }

    // 2b. Try PNG from remote
    const remotePng = `${REMOTE_BASE}/${folder}/${pngFile}`;
    const pngResponse = await fetch(remotePng, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'image/*,*/*',
        'Referer': 'https://www.grupofpsinais.com/',
      },
      signal: AbortSignal.timeout(5000),
    });

    if (pngResponse.ok) {
      const buffer = Buffer.from(await pngResponse.arrayBuffer());
      if (buffer.length > 500) {
        fs.mkdirSync(localDir, { recursive: true });
        fs.writeFileSync(localPng, buffer);
        res.set('Content-Type', 'image/png');
        return res.send(buffer);
      }
    }
  } catch (e) {
    // Remote fetch failed, continue to placeholder
  }

  // 3. Return placeholder SVG
  const gameName = file.replace(/\.(webp|png)$/, '');
  res.set('Content-Type', 'image/svg+xml');
  res.send(generatePlaceholderSVG(`Jogo #${gameName}`));
});

/* ===================================================
   API ENDPOINT - single /api/games returns ALL games
   =================================================== */
app.get('/api/games', (req, res) => {
  let globalId = 1;
  const allGames = [];

  // Loop all providers from export data
  for (const [providerKey, data] of Object.entries(providerData)) {
    data.all.forEach((g) => {
      const min = generateSignal(g.title, 'min');
      const pad = generateSignal(g.title, 'pad');
      const max = generateSignal(g.title, 'max');
      const rtp = Math.max(min, pad, max, generateSignal(g.title, 'dist'));

      allGames.push({
        id: globalId++,
        nome: g.title,
        cor: g.bgColor || 'rgb(30, 30, 40)',
        link: g.href,
        icon: buildLocalImgUrl(providerKey, g.cardNo, g.icon, 'icon'),
        banner: buildLocalImgUrl(providerKey, g.cardNo, g.image, 'banner'),
        rtp: rtp,
        min: min,
        padrao: pad,
        max: max,
        badge: g.badge,
        provider: providerKey,
        signalSlug: getSignalSlug(g.title, providerKey),
        hot: data.hotSet.has(g.cardNo),
        isNew: data.newSet.has(g.cardNo),
      });
    });
  }

  res.json(allGames);
});

/* ===================================================
   GERAR SINAIS API
   =================================================== */
app.get('/api/gerar-sinais', (req, res) => {
  res.json(getAllSignalGames());
});

/* ===================================================
   PLATFORMS API
   =================================================== */
const platformsFile = path.join(__dirname, 'platforms.json');
const platformsDir = path.join(__dirname, 'assets', 'platforms');
if (!fs.existsSync(platformsDir)) {
  try { fs.mkdirSync(platformsDir, { recursive: true }); } catch (_) {}
}

function normalizePlatformUrl(raw) {
  if (!raw) return '';
  let url = String(raw).trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) {
    url = 'https://' + url;
  }
  return url;
}

// Procurar imagem personalizada local na pasta assets/platforms/
function findPlatformLocalIcon(platform) {
  if (!fs.existsSync(platformsDir)) return null;
  try {
    const files = fs.readdirSync(platformsDir);
    const id = String(platform.id || '');
    const nomeSlug = String(platform.nome || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');

    const candidates = [
      `plat-${id}`,
      `${id}`,
      `plat-fav-${id}`,
      `plat-${nomeSlug}`,
      `${nomeSlug}`
    ];

    for (const file of files) {
      const ext = path.extname(file).toLowerCase();
      if (!['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.ico'].includes(ext)) continue;
      const base = path.basename(file, ext).toLowerCase();
      if (candidates.includes(base)) {
        return `/assets/platforms/${file}`;
      }
    }
  } catch (_) {}
  return null;
}

// Baixar e salvar favicon automaticamente na pasta assets/platforms/
async function downloadPlatformFavicon(link, id) {
  try {
    const norm = normalizePlatformUrl(link);
    if (!norm) return null;
    const origin = new URL(norm).origin;
    const serviceUrl = `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(origin)}&size=128`;
    const res = await fetch(serviceUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: AbortSignal.timeout(6000)
    });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 80) {
        if (!fs.existsSync(platformsDir)) fs.mkdirSync(platformsDir, { recursive: true });
        const filename = `plat-fav-${id}.png`;
        const filePath = path.join(platformsDir, filename);
        fs.writeFileSync(filePath, buf);
        return `/assets/platforms/${filename}?v=${Date.now()}`;
      }
    }
  } catch (e) {
    console.warn('Auto favicon fetch skipped:', e.message);
  }
  return null;
}

// Helper to read platforms
function readPlatforms() {
  if (fs.existsSync(platformsFile)) {
    try {
      const data = JSON.parse(fs.readFileSync(platformsFile, 'utf8'));
      if (Array.isArray(data)) {
        return data.map(p => {
          if (p.link) p.link = normalizePlatformUrl(p.link);
          if (!p.icon || !p.icon.trim()) {
            const localIcon = findPlatformLocalIcon(p);
            if (localIcon) p.icon = localIcon;
          }
          return p;
        });
      }
    } catch (_) {}
  }
  return [];
}

// Helper to write platforms
function writePlatforms(data) {
  fs.writeFileSync(platformsFile, JSON.stringify(data, null, 2), 'utf8');
}

// GET platforms (public)
app.get('/api/platforms', (req, res) => {
  res.json(readPlatforms());
});

// GET platforms (admin)
app.get('/api/admin/platforms', requireAuth, (req, res) => {
  res.json(readPlatforms());
});

// POST new platform
app.post('/api/admin/platforms', requireAuth, async (req, res) => {
  try {
    let { nome, link, icon, badge } = req.body;
    if (!nome || !link) return res.status(400).json({ error: 'Nome e link são obrigatórios' });

    link = normalizePlatformUrl(link);
    const id = Date.now().toString();

    // Se o ícone não foi informado, tenta baixar automaticamente o favicon para assets/platforms/
    if (!icon || !icon.trim()) {
      const autoIcon = await downloadPlatformFavicon(link, id);
      if (autoIcon) icon = autoIcon;
    }

    const platforms = readPlatforms();
    platforms.push({
      id,
      nome,
      link,
      icon: icon || '',
      badge: badge || ''
    });
    writePlatforms(platforms);
    res.json({ success: true, id, icon, link });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// PUT update platform
app.put('/api/admin/platforms/:id', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    let { nome, link, icon, badge } = req.body;
    if (!nome || !link) return res.status(400).json({ error: 'Nome e link são obrigatórios' });

    link = normalizePlatformUrl(link);
    const platforms = readPlatforms();
    const index = platforms.findIndex(p => p.id === id);
    if (index === -1) return res.status(404).json({ error: 'Plataforma não encontrada' });

    // Se o ícone estiver vazio, tenta baixar automaticamente o favicon
    if (!icon || !icon.trim()) {
      const autoIcon = await downloadPlatformFavicon(link, id);
      if (autoIcon) icon = autoIcon;
    }

    platforms[index].nome = nome;
    platforms[index].link = link;
    if (icon !== undefined) platforms[index].icon = icon;
    if (badge !== undefined) platforms[index].badge = badge;
    writePlatforms(platforms);
    res.json({ success: true, icon: platforms[index].icon, link });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// DELETE platform
app.delete('/api/admin/platforms/:id', requireAuth, (req, res) => {
  try {
    const { id } = req.params;
    let platforms = readPlatforms();
    platforms = platforms.filter(p => p.id !== id);
    writePlatforms(platforms);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ===================================================
   ADMIN PANEL - manage game links
   =================================================== */

// Helper: folder key -> provider key mapping
const PROVIDER_FOLDER_MAP = {};
for (const p of PROVIDERS) {
  PROVIDER_FOLDER_MAP[p.key] = p.folder;
}

// Helper: reload a provider's data from disk
function reloadProviderData(providerKey) {
  const folder = PROVIDER_FOLDER_MAP[providerKey];
  if (!folder) return;
  const dir = path.join(exportDir, folder);
  const allFile = path.join(dir, 'all.json');
  const hotFile = path.join(dir, 'hot.json');
  const newFile = path.join(dir, 'new.json');

  const allGames = fs.existsSync(allFile) ? JSON.parse(fs.readFileSync(allFile, 'utf8')) : [];
  const hotGames = fs.existsSync(hotFile) ? JSON.parse(fs.readFileSync(hotFile, 'utf8')) : [];
  const newGames = fs.existsSync(newFile) ? JSON.parse(fs.readFileSync(newFile, 'utf8')) : [];

  providerData[providerKey] = {
    all: allGames,
    hotSet: new Set(hotGames.map(g => g.cardNo)),
    newSet: new Set(newGames.map(g => g.cardNo)),
  };
}

/* --- AUTH SYSTEM --- */
const crypto = require('crypto');
const credentialsFile = path.join(__dirname, 'credentials.json');

function loadCredentials() {
  if (fs.existsSync(credentialsFile)) {
    return JSON.parse(fs.readFileSync(credentialsFile, 'utf8'));
  }
  return { username: 'admin', password: 'admin123' };
}

// Active tokens (in-memory, cleared on restart)
const activeTokens = new Set();

// Login endpoint (no auth required)
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body;
  const creds = loadCredentials();

  if (username === creds.username && password === creds.password) {
    const token = crypto.randomBytes(32).toString('hex');
    activeTokens.add(token);
    return res.json({ success: true, token });
  }

  res.status(401).json({ error: 'Usuário ou senha incorretos' });
});

// Logout endpoint
app.post('/api/admin/logout', (req, res) => {
  const token = req.headers['x-admin-token'];
  if (token) activeTokens.delete(token);
  res.json({ success: true });
});

// Auth middleware for protected routes
function requireAuth(req, res, next) {
  const token = req.headers['x-admin-token'];
  if (!token || !activeTokens.has(token)) {
    return res.status(401).json({ error: 'Não autorizado. Faça login novamente.' });
  }
  next();
}

// Change credentials endpoint (requires auth)
app.post('/api/admin/change-credentials', requireAuth, (req, res) => {
  try {
    const { currentPassword, newUsername, newPassword } = req.body;
    if (!currentPassword || !newUsername || !newPassword) {
      return res.status(400).json({ error: 'Todos os campos são obrigatórios' });
    }
    if (newPassword.length < 4) {
      return res.status(400).json({ error: 'Senha deve ter no mínimo 4 caracteres' });
    }

    const creds = loadCredentials();
    if (currentPassword !== creds.password) {
      return res.status(403).json({ error: 'Senha atual incorreta' });
    }

    const newCreds = { username: newUsername, password: newPassword };
    fs.writeFileSync(credentialsFile, JSON.stringify(newCreds, null, 2), 'utf8');

    // Invalidate all existing tokens (force re-login)
    activeTokens.clear();

    res.json({ success: true });
  } catch (e) {
    console.error('Change credentials error:', e);
    res.status(500).json({ error: e.message });
  }
});

// Serve admin page (no auth - the page handles login UI)
const adminHtml = path.join(__dirname, 'admin.html');
app.get('/admin', (req, res) => res.sendFile(adminHtml));

// GET unified games for a provider
app.get('/api/admin/games', requireAuth, (req, res) => {
  const providerKey = req.query.provider || 'pg';
  const folder = PROVIDER_FOLDER_MAP[providerKey];
  if (!folder) return res.status(400).json({ error: 'Provider inválido' });

  const dir = path.join(exportDir, folder);
  const allFile = path.join(dir, 'all.json');
  const hotFile = path.join(dir, 'hot.json');
  const newFile = path.join(dir, 'new.json');

  const allGames = fs.existsSync(allFile) ? JSON.parse(fs.readFileSync(allFile, 'utf8')) : [];
  const hotGames = fs.existsSync(hotFile) ? JSON.parse(fs.readFileSync(hotFile, 'utf8')) : [];
  const newGames = fs.existsSync(newFile) ? JSON.parse(fs.readFileSync(newFile, 'utf8')) : [];

  const hotSet = new Set(hotGames.map(g => g.cardNo));
  const newSet = new Set(newGames.map(g => g.cardNo));

  // Build unified list from all.json as the source of truth
  const unified = allGames.map(g => ({
    cardNo: g.cardNo,
    title: g.title,
    href: g.href,
    icon: buildLocalImgUrl(providerKey, g.cardNo, g.icon, 'icon'),
    inHot: hotSet.has(g.cardNo),
    inNew: newSet.has(g.cardNo),
  }));

  res.json(unified);
});

// POST update a single game's href across all JSONs
app.post('/api/admin/games/update', requireAuth, (req, res) => {
  try {
    const { provider, cardNo, href } = req.body;
    if (!provider || cardNo == null || !href) {
      return res.status(400).json({ error: 'Campos provider, cardNo e href são obrigatórios' });
    }

    const folder = PROVIDER_FOLDER_MAP[provider];
    if (!folder) return res.status(400).json({ error: 'Provider inválido' });

    const dir = path.join(exportDir, folder);
    const files = ['all.json', 'hot.json', 'new.json'];
    let updatedCount = 0;

    for (const fname of files) {
      const filePath = path.join(dir, fname);
      if (!fs.existsSync(filePath)) continue;

      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      let changed = false;

      for (const game of data) {
        if (game.cardNo === cardNo) {
          game.href = href;
          changed = true;
          updatedCount++;
        }
      }

      if (changed) {
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
      }
    }

    // Also update top-level export files (if they exist - they mirror the pg folder)
    if (provider === 'pg') {
      for (const fname of files) {
        const topFile = path.join(exportDir, fname);
        if (!fs.existsSync(topFile)) continue;
        const data = JSON.parse(fs.readFileSync(topFile, 'utf8'));
        let changed = false;
        for (const game of data) {
          if (game.cardNo === cardNo) {
            game.href = href;
            changed = true;
          }
        }
        if (changed) {
          fs.writeFileSync(topFile, JSON.stringify(data, null, 2), 'utf8');
        }
      }
    }

    // Reload in-memory data
    reloadProviderData(provider);

    res.json({ success: true, updated: updatedCount });
  } catch (e) {
    console.error('Admin update error:', e);
    res.status(500).json({ error: e.message });
  }
});

// POST bulk update all games of a provider to the same href
app.post('/api/admin/games/bulk-update', requireAuth, (req, res) => {
  try {
    const { provider, href } = req.body;
    if (!provider || !href) {
      return res.status(400).json({ error: 'Campos provider e href são obrigatórios' });
    }

    const folder = PROVIDER_FOLDER_MAP[provider];
    if (!folder) return res.status(400).json({ error: 'Provider inválido' });

    const dir = path.join(exportDir, folder);
    const files = ['all.json', 'hot.json', 'new.json'];
    let totalUpdated = 0;

    for (const fname of files) {
      const filePath = path.join(dir, fname);
      if (!fs.existsSync(filePath)) continue;

      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      for (const game of data) {
        game.href = href;
        totalUpdated++;
      }
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    }

    // Also update top-level export files for pg
    if (provider === 'pg') {
      for (const fname of files) {
        const topFile = path.join(exportDir, fname);
        if (!fs.existsSync(topFile)) continue;
        const data = JSON.parse(fs.readFileSync(topFile, 'utf8'));
        for (const game of data) {
          game.href = href;
        }
        fs.writeFileSync(topFile, JSON.stringify(data, null, 2), 'utf8');
      }
    }

    // Reload in-memory data
    reloadProviderData(provider);

    res.json({ success: true, updated: totalUpdated });
  } catch (e) {
    console.error('Admin bulk-update error:', e);
    res.status(500).json({ error: e.message });
  }
});

/* ===================================================
   SITE CONFIG API - social card + site customization
   =================================================== */
const siteConfigFile = path.join(__dirname, 'site-config.json');
const announcementsDir = path.join(__dirname, 'assets', 'announcements');
const MAX_ANNOUNCEMENTS = 4;

function normalizeAnnouncementItem(item, idx) {
  const fallbackId = `ann_${idx + 1}`;
  const rawId = item && item.id ? String(item.id).trim() : '';
  return {
    id: rawId || fallbackId,
    enabled: Boolean(item && item.enabled),
    link: String((item && item.link) || '').trim(),
    image: String((item && item.image) || '').trim(),
    title: String((item && item.title) || '').trim(),
    description: String((item && item.description) || '').trim(),
  };
}

function normalizeAnnouncements(rawList, legacyAnnouncement) {
  if (Array.isArray(rawList)) {
    return rawList.slice(0, MAX_ANNOUNCEMENTS).map((item, idx) => normalizeAnnouncementItem(item, idx));
  }
  if (
    legacyAnnouncement &&
    (legacyAnnouncement.enabled ||
      String(legacyAnnouncement.link || '').trim() ||
      String(legacyAnnouncement.image || '').trim())
  ) {
    return [normalizeAnnouncementItem(legacyAnnouncement, 0)];
  }
  return [];
}

function syncLegacyAnnouncement(announcements) {
  const chosen = announcements.find(item => item.enabled) || announcements[0];
  if (!chosen) {
    return { enabled: false, link: '', image: '', title: '', description: '' };
  }
  return {
    enabled: Boolean(chosen.enabled),
    link: chosen.link || '',
    image: chosen.image || '',
    title: chosen.title || '',
    description: chosen.description || '',
  };
}

function readSiteConfig() {
  let config = {
    siteName: 'Slot',
    favicon: '/assets/favicon.png',
    themeColor: '#d4007a',
    cardColor: '#b5006e',
    platformsColor: '#b5006e',
    platformsDisplayMode: 'list',
    platformsTitle: 'PLATAFORMA',
    platformsSubtitle: '',
    showChart: true,
    updateColor: '#b5006e',
    bgColor: '#1a0011',
    buttonColor: '#d4007a',
    banners: ['/assets/jcsinais01.png', '/assets/jcsinais02.png', '/assets/jcsinais03.png', '/assets/jcsinais04.png'],
    profilePhoto: '/assets/favicon.png',
    displayName: 'GRUPO Slot',
    username: '@noellyalcantara12',
    whatsapp: { enabled: true, label: 'WhatsApp', link: '', color: '#25d366' },
    instagram: { enabled: true, label: 'Instagram', link: '', color: '#e1306c' },
    facebook: { enabled: false, label: 'Facebook', link: '', color: '#1877f2' },
    telegram: { enabled: false, label: 'Telegram', link: '', color: '#2ca5e0' },
    announcement: { enabled: false, link: '', image: '', title: '', description: '' },
    announcements: [],
    visitorCounterBgColor: '#15171b'
  };

  let parsed = null;
  if (fs.existsSync(siteConfigFile)) {
    try {
      parsed = JSON.parse(fs.readFileSync(siteConfigFile, 'utf8'));
      config = { ...config, ...parsed };
    } catch(e) {}
  }

  config.announcements = normalizeAnnouncements(
    parsed && Array.isArray(parsed.announcements) ? parsed.announcements : null,
    config.announcement
  );
  config.announcement = syncLegacyAnnouncement(config.announcements);

  // Merge port from port.json if exists
  try {
    const portPath = path.join(__dirname, 'port.json');
    if (fs.existsSync(portPath)) {
      const portCfg = JSON.parse(fs.readFileSync(portPath, 'utf8'));
      if (portCfg.port) {
        config.port = portCfg.port;
      }
    }
  } catch(e) {}

  // Migrate socialLinks dynamically for backward compatibility
  if (!config.socialLinks) {
    config.socialLinks = [];
    if (config.whatsapp) {
      config.socialLinks.push({
        id: 'wa_default',
        type: 'whatsapp',
        label: config.whatsapp.label || 'WhatsApp',
        link: config.whatsapp.link || '',
        color: config.whatsapp.color || '#25d366',
        enabled: config.whatsapp.enabled !== false
      });
    }
    if (config.instagram) {
      config.socialLinks.push({
        id: 'ig_default',
        type: 'instagram',
        label: config.instagram.label || 'Instagram',
        link: config.instagram.link || '',
        color: config.instagram.color || '#e1306c',
        enabled: config.instagram.enabled !== false
      });
    }
    if (config.facebook) {
      config.socialLinks.push({
        id: 'fb_default',
        type: 'facebook',
        label: config.facebook.label || 'Facebook',
        link: config.facebook.link || '',
        color: config.facebook.color || '#1877f2',
        enabled: !!config.facebook.enabled
      });
    }
    if (config.telegram) {
      config.socialLinks.push({
        id: 'tg_default',
        type: 'telegram',
        label: config.telegram.label || 'Telegram',
        link: config.telegram.link || '',
        color: config.telegram.color || '#2ca5e0',
        enabled: !!config.telegram.enabled
      });
    }
  }

  return config;
}

function writeSiteConfig(data) {
  fs.writeFileSync(siteConfigFile, JSON.stringify(data, null, 2), 'utf8');
}

// Public route - used by index.html
app.get('/api/site-config', (req, res) => {
  res.json(readSiteConfig());
});

// Admin route - same data but requires auth
app.get('/api/admin/site-config', requireAuth, (req, res) => {
  res.json(readSiteConfig());
});

// Update site config
app.put('/api/admin/site-config', requireAuth, (req, res) => {
  try {
    const { siteName, themeColor, cardColor, platformsColor, platformsDisplayMode, platformsTitle, platformsSubtitle, showChart, updateColor, bgColor, buttonColor, navbarBgColor, footerBgColor, footerTextColor, visitorCounterBgColor, displayName, username, whatsapp, instagram, facebook, telegram, port, top3Games, socialLinks, announcement, announcements } = req.body;
    const current = readSiteConfig();

    if (siteName !== undefined) current.siteName = siteName;
    if (themeColor !== undefined) current.themeColor = themeColor;
    if (cardColor !== undefined) current.cardColor = cardColor;
    if (platformsColor !== undefined) current.platformsColor = platformsColor;
    if (platformsDisplayMode !== undefined) current.platformsDisplayMode = platformsDisplayMode;
    if (platformsTitle !== undefined) current.platformsTitle = platformsTitle;
    if (platformsSubtitle !== undefined) current.platformsSubtitle = platformsSubtitle;
    if (showChart !== undefined) current.showChart = Boolean(showChart);
    if (updateColor !== undefined) current.updateColor = updateColor;
    if (bgColor !== undefined) current.bgColor = bgColor;
    if (buttonColor !== undefined) current.buttonColor = buttonColor;
    if (navbarBgColor !== undefined) current.navbarBgColor = navbarBgColor;
    if (footerBgColor !== undefined) current.footerBgColor = footerBgColor;
    if (footerTextColor !== undefined) current.footerTextColor = footerTextColor;
    if (visitorCounterBgColor !== undefined) current.visitorCounterBgColor = visitorCounterBgColor;
    if (displayName !== undefined) current.displayName = displayName;
    if (username !== undefined) current.username = username;
    if (top3Games !== undefined) current.top3Games = top3Games;
    if (announcements !== undefined) {
      if (!Array.isArray(announcements)) {
        return res.status(400).json({ error: 'Formato inválido para a lista de anúncios.' });
      }
      const sanitized = [];
      const list = announcements.slice(0, MAX_ANNOUNCEMENTS);
      for (let idx = 0; idx < list.length; idx++) {
        const item = list[idx] || {};
        let link = String(item.link || '').trim();
        if (link) {
          try {
            const url = new URL(link);
            if (!['http:', 'https:'].includes(url.protocol)) throw new Error('protocol');
            link = url.href;
          } catch (_) {
            return res.status(400).json({ error: `Anúncio #${idx + 1}: o link deve começar com http:// ou https://.` });
          }
        }

        const image = String(item.image || '').trim();
        if (image) {
          const isLocalAsset = image.startsWith('/assets/') && !image.includes('..');
          let isHttpUrl = false;
          if (!isLocalAsset) {
            try {
              const imgUrl = new URL(image);
              isHttpUrl = ['http:', 'https:'].includes(imgUrl.protocol);
            } catch (_) {}
          }
          if (!isLocalAsset && !isHttpUrl) {
            return res.status(400).json({ error: `Anúncio #${idx + 1}: caminho da foto inválido.` });
          }
        }

        const enabled = Boolean(item.enabled);
        if (enabled && !link && !image) {
          return res.status(400).json({ error: `Anúncio #${idx + 1}: informe um link ou envie uma foto antes de ativar.` });
        }

        const title = String(item.title || '').trim().slice(0, 120);
        const description = String(item.description || '').trim().slice(0, 300);
        const id = String(item.id || `ann_${idx + 1}`).trim() || `ann_${idx + 1}`;
        sanitized.push({ id, enabled, link, image, title, description });
      }
      current.announcements = sanitized;
      current.announcement = syncLegacyAnnouncement(sanitized);
    } else if (announcement !== undefined) {
      let link = String(announcement?.link || '').trim();
      if (link) {
        try {
          const url = new URL(link);
          if (!['http:', 'https:'].includes(url.protocol)) throw new Error('protocol');
          link = url.href;
        } catch (_) {
          return res.status(400).json({ error: 'O link do anúncio deve começar com http:// ou https://.' });
        }
      }
      const updatedFirst = normalizeAnnouncementItem({
        ...(Array.isArray(current.announcements) && current.announcements[0] ? current.announcements[0] : {}),
        enabled: Boolean(announcement?.enabled),
        link
      }, 0);
      if (!Array.isArray(current.announcements)) current.announcements = [];
      if (current.announcements.length === 0) {
        current.announcements.push(updatedFirst);
      } else {
        current.announcements[0] = updatedFirst;
      }
      current.announcement = syncLegacyAnnouncement(current.announcements);
    }
    
    // Save socialLinks
    if (socialLinks !== undefined) {
      current.socialLinks = socialLinks;
      
      // Keep legacy fields in sync for backward compatibility (using first link of each type)
      const firstWa = socialLinks.find(l => l.type === 'whatsapp');
      const firstIg = socialLinks.find(l => l.type === 'instagram');
      const firstFb = socialLinks.find(l => l.type === 'facebook');
      const firstTg = socialLinks.find(l => l.type === 'telegram');
      
      current.whatsapp = {
        enabled: firstWa ? firstWa.enabled : false,
        label: firstWa ? firstWa.label : 'WhatsApp',
        link: firstWa ? firstWa.link : '',
        color: firstWa ? firstWa.color : '#25d366'
      };
      
      current.instagram = {
        enabled: firstIg ? firstIg.enabled : false,
        label: firstIg ? firstIg.label : 'Instagram',
        link: firstIg ? firstIg.link : '',
        color: firstIg ? firstIg.color : '#e1306c'
      };
      
      current.facebook = {
        enabled: firstFb ? firstFb.enabled : false,
        label: firstFb ? firstFb.label : 'Facebook',
        link: firstFb ? firstFb.link : '',
        color: firstFb ? firstFb.color : '#1877f2'
      };
      
      current.telegram = {
        enabled: firstTg ? firstTg.enabled : false,
        label: firstTg ? firstTg.label : 'Telegram',
        link: firstTg ? firstTg.link : '',
        color: firstTg ? firstTg.color : '#2ca5e0'
      };
    } else {
      // Legacy behavior fallback
      if (whatsapp) {
        if (!current.whatsapp) current.whatsapp = { enabled: true, label: 'WhatsApp', link: '', color: '#25d366' };
        if (whatsapp.enabled !== undefined) current.whatsapp.enabled = whatsapp.enabled;
        if (whatsapp.label !== undefined) current.whatsapp.label = whatsapp.label;
        if (whatsapp.link !== undefined) current.whatsapp.link = whatsapp.link;
        if (whatsapp.color !== undefined) current.whatsapp.color = whatsapp.color;
      }
      if (instagram) {
        if (!current.instagram) current.instagram = { enabled: true, label: 'Instagram', link: '', color: '#e1306c' };
        if (instagram.enabled !== undefined) current.instagram.enabled = instagram.enabled;
        if (instagram.label !== undefined) current.instagram.label = instagram.label;
        if (instagram.link !== undefined) current.instagram.link = instagram.link;
        if (instagram.color !== undefined) current.instagram.color = instagram.color;
      }
      if (facebook !== undefined) {
        if (!current.facebook) current.facebook = { enabled: false, label: 'Facebook', link: '', color: '#1877f2' };
        if (facebook.enabled !== undefined) current.facebook.enabled = facebook.enabled;
        if (facebook.label !== undefined) current.facebook.label = facebook.label;
        if (facebook.link !== undefined) current.facebook.link = facebook.link;
        if (facebook.color !== undefined) current.facebook.color = facebook.color;
      }
      if (telegram !== undefined) {
        if (!current.telegram) current.telegram = { enabled: false, label: 'Telegram', link: '', color: '#2ca5e0' };
        if (telegram.enabled !== undefined) current.telegram.enabled = telegram.enabled;
        if (telegram.label !== undefined) current.telegram.label = telegram.label;
        if (telegram.link !== undefined) current.telegram.link = telegram.link;
        if (telegram.color !== undefined) current.telegram.color = telegram.color;
      }
    }

    let portChanged = false;
    if (port !== undefined) {
      const newPortVal = port ? parseInt(port, 10) : null;
      if (current.port !== newPortVal) {
        current.port = newPortVal;
        portChanged = true;

        // Write port directly to port.json for external editing/access
        try {
          fs.writeFileSync(path.join(__dirname, 'port.json'), JSON.stringify({ port: newPortVal }, null, 2), 'utf8');
        } catch (e) {
          console.error('Error writing port.json:', e);
        }
      }
    }

    writeSiteConfig(current);
    res.json({ success: true, portChanged });

    if (portChanged) {
      console.log(`[PORT CHANGE] Port changed to ${current.port}. Restarting process...`);
      setTimeout(() => {
        process.exit(0);
      }, 1000);
    }
  } catch (e) {
    console.error('Site config update error:', e);
    res.status(500).json({ error: e.message });
  }
});

// Multer setup for image uploads
const multer = require('multer');

function createUploader(filenamePrefix) {
  return multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => cb(null, path.join(__dirname, 'assets')),
      filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase() || '.png';
        cb(null, filenamePrefix + ext);
      }
    }),
    limits: { fileSize: 50 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
      const allowed = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.ico'];
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, allowed.includes(ext));
    }
  });
}

const uploadProfile = createUploader('profile-photo');
const uploadFavicon = createUploader('favicon');

const uploadPlatIcon = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      if (!fs.existsSync(platformsDir)) fs.mkdirSync(platformsDir, { recursive: true });
      cb(null, platformsDir);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.png';
      cb(null, 'plat-' + Date.now() + ext);
    }
  }),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.ico', '.svg'];
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, allowed.includes(ext));
  }
});

// Upload platform icon (salva direto em assets/platforms/)
app.post('/api/admin/platforms/upload-icon', requireAuth, uploadPlatIcon.single('icon'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Nenhuma imagem enviada' });
    const iconPath = '/assets/platforms/' + req.file.filename + '?v=' + Date.now();
    res.json({ success: true, iconPath });
  } catch (e) {
    console.error('Platform icon upload error:', e);
    res.status(500).json({ error: e.message });
  }
});

// Buscar e salvar favicon automaticamente em assets/platforms/
app.post('/api/admin/platforms/auto-favicon', requireAuth, async (req, res) => {
  try {
    const { link, id } = req.body;
    if (!link) return res.status(400).json({ error: 'Link é obrigatório' });
    const platId = id || Date.now().toString();
    const savedPath = await downloadPlatformFavicon(link, platId);
    if (savedPath) {
      return res.json({ success: true, iconPath: savedPath });
    }
    const norm = normalizePlatformUrl(link);
    const origin = new URL(norm).origin;
    const directFallback = `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(origin)}&size=128`;
    res.json({ success: true, iconPath: directFallback, fallback: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Listar ícones disponíveis na pasta assets/platforms/
app.get('/api/admin/platforms/local-icons', requireAuth, (req, res) => {
  try {
    if (!fs.existsSync(platformsDir)) return res.json([]);
    const files = fs.readdirSync(platformsDir).filter(f => {
      const ext = path.extname(f).toLowerCase();
      return ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.ico', '.svg'].includes(ext);
    });
    res.json(files.map(f => ({
      name: f,
      url: '/assets/platforms/' + f
    })));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Banner uploads use unique timestamped names
const uploadBanner = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, path.join(__dirname, 'assets')),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.png';
      cb(null, 'banner-' + Date.now() + ext);
    }
  }),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.mp4', '.webm', '.mov', '.ogg'];
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, allowed.includes(ext));
  }
});

const uploadAnnouncementImage = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      if (!fs.existsSync(announcementsDir)) fs.mkdirSync(announcementsDir, { recursive: true });
      cb(null, announcementsDir);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.png';
      cb(null, 'announcement-' + Date.now() + '-' + Math.round(Math.random() * 1e4) + ext);
    }
  }),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, allowed.includes(ext));
  }
});

// Upload promotional announcement image
app.post('/api/admin/announcement/upload-image', requireAuth, uploadAnnouncementImage.single('image'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Nenhuma imagem enviada' });
    const imagePath = '/assets/announcements/' + req.file.filename;
    res.json({ success: true, imagePath });
  } catch (e) {
    console.error('Announcement image upload error:', e);
    res.status(500).json({ error: e.message });
  }
});

// Upload profile photo
app.post('/api/admin/site-config/upload-photo', requireAuth, uploadProfile.single('photo'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Nenhuma imagem enviada' });
    const photoPath = '/assets/' + req.file.filename;
    const config = readSiteConfig();
    config.profilePhoto = photoPath + '?v=' + Date.now();
    writeSiteConfig(config);
    res.json({ success: true, photoPath: config.profilePhoto });
  } catch (e) {
    console.error('Photo upload error:', e);
    res.status(500).json({ error: e.message });
  }
});

// Upload favicon
app.post('/api/admin/site-config/upload-favicon', requireAuth, uploadFavicon.single('favicon'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Nenhuma imagem enviada' });
    const faviconPath = '/assets/' + req.file.filename;
    const config = readSiteConfig();
    config.favicon = faviconPath + '?v=' + Date.now();
    writeSiteConfig(config);
    res.json({ success: true, faviconPath: config.favicon });
  } catch (e) {
    console.error('Favicon upload error:', e);
    res.status(500).json({ error: e.message });
  }
});

// Upload banner image (adds to the array)
app.post('/api/admin/site-config/upload-banner', requireAuth, uploadBanner.single('banner'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Nenhuma imagem enviada' });
    const bannerPath = '/assets/' + req.file.filename;
    const config = readSiteConfig();
    if (!config.banners) config.banners = [];
    config.banners.push(bannerPath);
    writeSiteConfig(config);
    res.json({ success: true, bannerPath, banners: config.banners });
  } catch (e) {
    console.error('Banner upload error:', e);
    res.status(500).json({ error: e.message });
  }
});

// Delete a banner (by index)
app.delete('/api/admin/site-config/banner/:index', requireAuth, (req, res) => {
  try {
    const index = parseInt(req.params.index);
    const config = readSiteConfig();
    if (!config.banners || index < 0 || index >= config.banners.length) {
      return res.status(400).json({ error: 'Índice inválido' });
    }
    config.banners.splice(index, 1);
    writeSiteConfig(config);
    res.json({ success: true, banners: config.banners });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Reorder banners
app.put('/api/admin/site-config/banners-order', requireAuth, (req, res) => {
  try {
    const { banners } = req.body;
    if (!Array.isArray(banners)) return res.status(400).json({ error: 'Array de banners obrigatório' });
    const config = readSiteConfig();
    config.banners = banners;
    writeSiteConfig(config);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Run system updates via GitHub script
app.post('/api/admin/update-system', requireAuth, (req, res) => {
  console.log('[UPDATE] Admin triggered system update...');
  const { exec } = require('child_process');
  
  const isWin = process.platform === 'win32';
  const cmd = isWin 
    ? 'powershell.exe -ExecutionPolicy Bypass -File ./update.ps1' 
    : 'bash update.sh';
    
  exec(cmd, (err, stdout, stderr) => {
    if (err) {
      console.error('[UPDATE] Error executing update script:', err);
      return res.status(500).json({ 
        error: err.message, 
        stdout: stdout, 
        stderr: stderr 
      });
    }
    
    console.log('[UPDATE] System update completed successfully. Restarting process...');
    res.json({ success: true, log: stdout });
    
    // Exit process with 0 so docker/pterodactyl/pm2 can restart it
    setTimeout(() => {
      process.exit(0);
    }, 1500);
  });
});

/* ===================================================
   PAGE ROUTES - serve correct HTML for each path
   =================================================== */
const indexFile = path.join(__dirname, 'index.html');
const gerarSinaisHtml = path.join(__dirname, 'gerar-sinais.html');
const gerarSinaisGameHtml = path.join(__dirname, 'gerar-sinais-game.html');

app.get('/pp-games', (req, res) => res.sendFile(indexFile));
app.get('/wg-games', (req, res) => res.sendFile(indexFile));
app.get('/tada-games', (req, res) => res.sendFile(indexFile));
app.get('/gerar-sinais', (req, res) => res.sendFile(gerarSinaisHtml));
app.get('/gerar-sinais/:g', (req, res) => res.sendFile(gerarSinaisGameHtml));
app.get('/download-app', (req, res) => res.sendFile(indexFile));

// Global error handler (handles Multer LIMIT_FILE_SIZE, Payload Too Large, etc.)
app.use((err, req, res, next) => {
  if (err) {
    if (err.code === 'LIMIT_FILE_SIZE' || err.status === 413 || err.statusCode === 413) {
      return res.status(413).json({ error: 'Arquivo muito grande. O limite máximo permitido é 50MB (100MB para banners).' });
    }
    console.error('[SERVER ERROR]', err);
    return res.status(err.status || 500).json({ error: err.message || 'Erro no servidor' });
  }
  next();
});

app.listen(PORT, () => {
  console.log(`Servidor rodando em http://localhost:${PORT}`);
});
