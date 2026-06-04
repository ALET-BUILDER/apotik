// ============================================================
// AXKA BUILDER - FULL BACKEND
// Real-time via Socket.IO (tanpa Firebase)
// ============================================================

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const axios = require('axios');
const sharp = require('sharp');
const http = require('http');
const socketIo = require('socket.io');
const config = require('./config');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || config.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || config.JWT_SECRET;

// Socket.IO
const io = socketIo(server, {
    cors: { origin: '*', methods: ['GET', 'POST'], credentials: true }
});

const ADMIN_USERNAME = config.ADMIN_USERNAME;
const ADMIN_PASSWORD = config.ADMIN_PASSWORD;

// ============================================================
// FOLDERS
// ============================================================
const dirs = [
    'data', 'uploads/apk', 'uploads/icons', 'uploads/proof', 'uploads/deploy',
    'uploads/apk-analyzer', 'uploads/images', 'public/deployments',
    'uploads/downloads', 'uploads/arduino', 'uploads/builds', 'uploads/qris',
    'uploads/imbgg'
];
dirs.forEach(d => {
    const full = path.join(__dirname, d);
    if (!fs.existsSync(full)) fs.mkdirSync(full, { recursive: true });
});

// ============================================================
// DATABASE (JSON)
// ============================================================
const DATA_DIR = path.join(__dirname, 'data');

const DB_FILES = {
    users: path.join(DATA_DIR, 'users.json'),
    payments: path.join(DATA_DIR, 'payments.json'),
    builds: path.join(DATA_DIR, 'builds.json'),
    chats: path.join(DATA_DIR, 'chats.json'),
    deploys: path.join(DATA_DIR, 'deploys.json'),
    settings: path.join(DATA_DIR, 'settings.json'),
    analysis: path.join(DATA_DIR, 'analysis.json'),
};

Object.values(DB_FILES).forEach(f => { if (!fs.existsSync(f)) fs.writeFileSync(f, '[]'); });
if (fs.readFileSync(DB_FILES.settings, 'utf8') === '[]') {
    fs.writeFileSync(DB_FILES.settings, JSON.stringify({ web_apk_limit: 5, web_ard_limit: 5, web_dl_limit: 10 }));
}

function readDB(name) { return JSON.parse(fs.readFileSync(DB_FILES[name], 'utf8')); }
function writeDB(name, data) { fs.writeFileSync(DB_FILES[name], JSON.stringify(data, null, 2)); }

const db = {
    findUser: (q) => readDB('users').find(u =>
        (q.id && u.id === q.id) || (q.email && u.email === q.email) ||
        (q.username && u.username === q.username) || (q.apiKey && u.apiKey === q.apiKey)),
    getAllUsers: () => readDB('users'),
    createUser: (data) => {
        const users = readDB('users');
        const newUser = {
            id: uuidv4(), role: 'free', status: 'active', limit: 5, dailyUsed: 0,
            lastUsedDate: null, totalApk: 0, totalArd: 0, isReseller: false,
            isBuilder: false, proExpiry: null, proExpiryDate: null, apiKey: null,
            apiUsedToday: 0, apiLastUsedDate: null, totalApiBuilds: 0,
            createdAt: new Date().toISOString(), ...data
        };
        users.push(newUser);
        writeDB('users', users);
        return newUser;
    },
    updateUser: (id, updates) => {
        const users = readDB('users');
        const idx = users.findIndex(u => u.id === id);
        if (idx === -1) return null;
        users[idx] = { ...users[idx], ...updates };
        writeDB('users', users);
        return users[idx];
    },
    getPayments: () => readDB('payments'),
    createPayment: (data) => {
        const payments = readDB('payments');
        const p = { id: uuidv4(), ...data, status: 'pending', createdAt: new Date().toISOString() };
        payments.push(p);
        writeDB('payments', payments);
        return p;
    },
    updatePayment: (id, updates) => {
        const payments = readDB('payments');
        const idx = payments.findIndex(p => p.id === id);
        if (idx === -1) return null;
        payments[idx] = { ...payments[idx], ...updates };
        writeDB('payments', payments);
        return payments[idx];
    },
    getBuilds: (uid) => { const b = readDB('builds'); return uid ? b.filter(x => x.userId === uid) : b; },
    createBuild: (data) => {
        const builds = readDB('builds');
        const b = { id: uuidv4(), ...data, createdAt: new Date().toISOString() };
        builds.push(b);
        if (builds.length > 500) builds.splice(0, builds.length - 500);
        writeDB('builds', builds);
        return b;
    },
    deleteBuild: (buildId) => {
        const builds = readDB('builds');
        const idx = builds.findIndex(b => b.buildId === buildId || b.id === buildId);
        if (idx === -1) return false;
        builds.splice(idx, 1);
        writeDB('builds', builds);
        return true;
    },
    getChats: (uid) => { const c = readDB('chats'); return uid ? c.filter(x => x.userId === uid) : c; },
    getAllChats: () => readDB('chats'),
    createChat: (data) => {
        const chats = readDB('chats');
        const c = { id: uuidv4(), ...data, createdAt: new Date().toISOString() };
        chats.push(c);
        writeDB('chats', chats);
        return c;
    },
    updateChatMessages: (uid, updates) => {
        const chats = readDB('chats');
        chats.forEach((c, i) => { if (c.userId === uid) chats[i] = { ...c, ...updates }; });
        writeDB('chats', chats);
    },
    deleteChatMessage: (id) => {
        const chats = readDB('chats');
        const idx = chats.findIndex(c => c.id === id);
        if (idx === -1) return false;
        chats.splice(idx, 1);
        writeDB('chats', chats);
        return true;
    },
    getDeploys: (uid) => { const d = readDB('deploys'); return uid ? d.filter(x => x.userId === uid) : d; },
    createDeploy: (data) => {
        const deploys = readDB('deploys');
        const d = { id: uuidv4(), ...data, createdAt: new Date().toISOString() };
        deploys.push(d);
        writeDB('deploys', deploys);
        return d;
    },
    deleteDeploy: (id) => {
        const deploys = readDB('deploys');
        const idx = deploys.findIndex(d => d.id === id);
        if (idx === -1) return false;
        deploys.splice(idx, 1);
        writeDB('deploys', deploys);
        return true;
    },
    getSettings: () => readDB('settings'),
    updateSettings: (k, v) => {
        const s = readDB('settings');
        s[k] = v;
        writeDB('settings', s);
        return s;
    },
    getAnalysis: (uid) => { const a = readDB('analysis'); return uid ? a.filter(x => x.userId === uid) : a; },
    createAnalysis: (data) => {
        const analysis = readDB('analysis');
        const a = { id: uuidv4(), ...data, createdAt: new Date().toISOString() };
        analysis.push(a);
        if (analysis.length > 1000) analysis.splice(0, analysis.length - 1000);
        writeDB('analysis', analysis);
        return a;
    },
    deleteAnalysis: (id) => {
        const analysis = readDB('analysis');
        const idx = analysis.findIndex(a => a.id === id);
        if (idx === -1) return false;
        analysis.splice(idx, 1);
        writeDB('analysis', analysis);
        return true;
    }
};

// ============================================================
// SOCKET.IO AUTH
// ============================================================
io.use((socket, next) => {
    const token = socket.handshake.auth.token;
    if (!token) return next(new Error('Authentication error: no token'));
    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        socket.userId = decoded.id;
        if (decoded.isAdmin || decoded.username === ADMIN_USERNAME || decoded.id === 'admin-zk4-001') {
            socket.isAdmin = true;
            socket.username = ADMIN_USERNAME;
        } else {
            socket.isAdmin = false;
            socket.username = decoded.username || 'User';
        }
        next();
    } catch(e) {
        return next(new Error('Invalid token'));
    }
});

io.on('connection', (socket) => {
    if (socket.isAdmin) {
        socket.join('admin_room');
    } else {
        socket.join(`user_${socket.userId}`);
    }
    socket.on('join_admin', () => { if (socket.isAdmin) socket.join('admin_room'); });
    socket.on('join_room', (room) => { if (socket.isAdmin && room === 'admin_room') socket.join('admin_room'); });
    socket.on('disconnect', () => {});
});

// ============================================================
// MIDDLEWARE
// ============================================================
app.use(cors({ origin: '*', credentials: true }));
app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ extended: true, limit: '100mb' }));

// Security headers
app.use((req, res, next) => {
    res.removeHeader('X-Powered-By');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
});

// kontrol.html - no cache, no index
app.use((req, res, next) => {
    if (req.path === '/kontrol.html') {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }
    next();
});

app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ============================================================
// RATE LIMITING & DDOS PROTECTION
// ============================================================
const requestCounts = new Map();
let blockedIPs = new Set();
const ddosTracker = new Map();
const loginAttempts = new Map();

try {
    const blockedFile = path.join(DATA_DIR, 'blocked_ips.json');
    if (fs.existsSync(blockedFile)) {
        const raw = JSON.parse(fs.readFileSync(blockedFile, 'utf8'));
        blockedIPs = new Set(raw.filter(ip =>
            !ip.startsWith('100.64.') && !ip.startsWith('::ffff:100.64.') &&
            !ip.startsWith('10.') && ip !== '::1' && ip !== '127.0.0.1'
        ));
    }
} catch(e) {}

function saveBlockedIPs() {
    try { fs.writeFileSync(path.join(DATA_DIR, 'blocked_ips.json'), JSON.stringify([...blockedIPs], null, 2)); } catch(e) {}
}

function isInternalIP(ip) {
    return ip === '::1' || ip === '127.0.0.1' || ip === '::ffff:127.0.0.1' ||
        ip.startsWith('::ffff:100.64.') || ip.startsWith('100.64.') || ip.startsWith('10.');
}

app.use((req, res, next) => {
    const ip = req.ip || req.connection.remoteAddress || '0.0.0.0';
    const now = Date.now();
    if (isInternalIP(ip)) return next();
    if (req.path.startsWith('/uploads/') || req.path === '/api/health') return next();
    if (blockedIPs.has(ip)) return res.status(403).json({ success: false, error: 'Access denied.' });

    let ddos = ddosTracker.get(ip) || { timestamps: [], score: 0 };
    ddos.timestamps = ddos.timestamps.filter(t => now - t < 10000);
    ddos.timestamps.push(now);
    const req10s = ddos.timestamps.length;
    if (req10s > 80) ddos.score += 5;
    else if (req10s > 50) ddos.score += 3;
    else if (req10s > 30) ddos.score += 1;
    else if (req10s < 5) ddos.score = Math.max(0, ddos.score - 1);
    ddosTracker.set(ip, ddos);

    if (ddos.score >= 20) {
        blockedIPs.add(ip); saveBlockedIPs();
        return res.status(429).json({ success: false, error: 'Too many requests. Blocked.' });
    }
    if (req10s > 30) return res.status(429).json({ success: false, error: 'Slow down.' });

    let rd = requestCounts.get(ip) || { count: 0, reset: now + 60000 };
    if (now > rd.reset) rd = { count: 0, reset: now + 60000 };
    rd.count++;
    requestCounts.set(ip, rd);
    if (rd.count > 150) {
        blockedIPs.add(ip); saveBlockedIPs();
        return res.status(429).json({ success: false, error: 'Rate limit exceeded.' });
    }
    next();
});

setInterval(() => {
    const now = Date.now();
    for (const [ip, d] of ddosTracker) {
        if (!d.timestamps.length || now - Math.max(...d.timestamps) > 600000) ddosTracker.delete(ip);
    }
}, 10 * 60 * 1000);

function checkLoginAttempt(ip) {
    const now = Date.now();
    const data = loginAttempts.get(ip) || { count: 0, lockedUntil: 0 };
    if (data.lockedUntil > now) return { allowed: false, wait: Math.ceil((data.lockedUntil - now) / 1000) };
    return { allowed: true };
}
function recordLoginFail(ip) {
    const now = Date.now();
    const data = loginAttempts.get(ip) || { count: 0, lockedUntil: 0 };
    data.count++;
    if (data.count >= 5) { data.lockedUntil = now + 15 * 60 * 1000; data.count = 0; }
    loginAttempts.set(ip, data);
}
function recordLoginSuccess(ip) { loginAttempts.delete(ip); }

// ============================================================
// robots.txt
// ============================================================
app.get('/robots.txt', (req, res) => {
    res.type('text/plain').send([
        'User-agent: Googlebot\nAllow: /',
        'User-agent: Bingbot\nAllow: /',
        'User-agent: *\nDisallow: /'
    ].join('\n\n'));
});

// ============================================================
// SESSION TOKEN
// ============================================================
const sessionStore = new Map();
app.get('/api/session-token', (req, res) => {
    const token = uuidv4();
    const now = Date.now();
    sessionStore.set(token, { createdAt: now });
    for (const [t, s] of sessionStore) { if (now - s.createdAt > 3600000) sessionStore.delete(t); }
    res.json({ success: true, token });
});

// ============================================================
// AUTH HELPERS
// ============================================================
function generateToken(userId) { return jwt.sign({ id: userId }, JWT_SECRET, { expiresIn: '30d' }); }
function generateAdminToken() {
    return jwt.sign({ id: 'admin-zk4-001', isAdmin: true, username: ADMIN_USERNAME, role: 'admin' }, JWT_SECRET, { expiresIn: '30d' });
}

function verifyToken(req, res, next) {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) return res.json({ success: false, error: 'Token tidak ditemukan', logout: true });
    try {
        const decoded = jwt.verify(auth.split(' ')[1], JWT_SECRET);
        if (decoded.username === ADMIN_USERNAME || decoded.id === 'admin-zk4-001' || decoded.isAdmin) {
            req.user = { id: 'admin-zk4-001', username: ADMIN_USERNAME, role: 'admin', isAdmin: true, isBuilder: true, isDeveloper: true, isPromax: true, isPro: true, limit: -1 };
            return next();
        }
        const user = db.findUser({ id: decoded.id });
        if (!user) return res.json({ success: false, error: 'User tidak ditemukan', logout: true });
        if (user.status === 'banned') return res.json({ success: false, error: 'Akun diblokir', logout: true });
        req.user = user;
        next();
    } catch(e) { return res.json({ success: false, error: 'Token invalid', logout: true }); }
}

function optionalAuth(req, res, next) {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) { req.user = null; return next(); }
    try {
        const decoded = jwt.verify(auth.split(' ')[1], JWT_SECRET);
        if (decoded.isAdmin || decoded.username === ADMIN_USERNAME) {
            req.user = { id: 'admin-zk4-001', username: ADMIN_USERNAME, role: 'admin', isAdmin: true, limit: -1 };
            return next();
        }
        req.user = db.findUser({ id: decoded.id }) || null;
    } catch(e) { req.user = null; }
    next();
}

function verifyAdmin(req, res, next) {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) return res.json({ success: false, error: 'Akses ditolak' });
    try {
        const decoded = jwt.verify(auth.split(' ')[1], JWT_SECRET);
        if (!decoded.isAdmin && decoded.username !== ADMIN_USERNAME) return res.json({ success: false, error: 'Bukan admin' });
        req.admin = decoded;
        next();
    } catch(e) { return res.json({ success: false, error: 'Token admin invalid' }); }
}

// ============================================================
// UPLOAD CONFIG
// ============================================================
const uploadStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, path.join(__dirname, 'uploads/apk')),
    filename: (req, file, cb) => cb(null, uuidv4() + path.extname(file.originalname))
});
const upload = multer({ storage: uploadStorage, limits: { fileSize: 200 * 1024 * 1024 } });
const imageUpload = multer({ dest: path.join(__dirname, 'uploads/images'), limits: { fileSize: 10 * 1024 * 1024 } });
const proofUpload = multer({ dest: path.join(__dirname, 'uploads/proof'), limits: { fileSize: 10 * 1024 * 1024 } });
const apkAnalyzeUpload = multer({ dest: path.join(__dirname, 'uploads/apk-analyzer'), limits: { fileSize: 200 * 1024 * 1024 } });

// ============================================================
// HEALTH CHECK
// ============================================================
app.get('/api/health', (req, res) => {
    res.json({ success: true, uptime: process.uptime(), version: '3.0' });
});

// ============================================================
// AUTH ROUTES
// ============================================================
app.post('/api/auth/register', async (req, res) => {
    const { email, username, password, phone } = req.body;
    if (!email || !username || !password) return res.json({ success: false, error: 'Email, username, password wajib' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.json({ success: false, error: 'Email tidak valid' });
    if (username.length < 3) return res.json({ success: false, error: 'Username minimal 3 karakter' });
    if (password.length < 6) return res.json({ success: false, error: 'Password minimal 6 karakter' });
    if (db.findUser({ email })) return res.json({ success: false, error: 'Email sudah terdaftar' });
    if (db.findUser({ username })) return res.json({ success: false, error: 'Username sudah digunakan' });
    const hashed = await bcrypt.hash(password, 10);
    const user = db.createUser({ email, username, password: hashed, phone });
    const token = generateToken(user.id);
    const { password: _, ...safe } = user;
    res.json({ success: true, token, user: safe });
    getAdminStats().then(stats => io.to('admin_room').emit('admin_stats_update', stats));
});

app.post('/api/auth/login', async (req, res) => {
    const { emailOrUsername, password } = req.body;
    const ip = req.ip || req.connection.remoteAddress || '0.0.0.0';
    const loginCheck = checkLoginAttempt(ip);
    if (!loginCheck.allowed) return res.status(429).json({ success: false, error: `Terlalu banyak percobaan. Tunggu ${loginCheck.wait} detik.` });

    if (emailOrUsername === ADMIN_USERNAME) {
        if (password !== ADMIN_PASSWORD) { recordLoginFail(ip); return res.json({ success: false, error: 'Password admin salah' }); }
        recordLoginSuccess(ip);
        let adminUser = db.findUser({ username: ADMIN_USERNAME });
        if (!adminUser) {
            const hashed = await bcrypt.hash(ADMIN_PASSWORD, 10);
            adminUser = db.createUser({
                id: 'admin-zk4-001', username: ADMIN_USERNAME, email: 'admin@axkabuilder.local',
                password: hashed, role: 'admin', status: 'active', limit: -1,
                isAdmin: true, isBuilder: true, isDeveloper: true, isPromax: true, isPro: true,
                totalApk: 999, apiKey: 'admin_api_key'
            });
        }
        const token = jwt.sign({ id: adminUser.id, isAdmin: true, username: ADMIN_USERNAME, role: 'admin' }, JWT_SECRET, { expiresIn: '30d' });
        return res.json({ success: true, token, user: { id: adminUser.id, username: ADMIN_USERNAME, role: 'admin', isAdmin: true, isBuilder: true, isDeveloper: true, isPromax: true, isPro: true, limit: -1 } });
    }

    try {
        if (!emailOrUsername || !password) return res.json({ success: false, error: 'Email/username dan password wajib' });
        const user = db.findUser({ email: emailOrUsername }) || db.findUser({ username: emailOrUsername });
        if (!user) { recordLoginFail(ip); return res.json({ success: false, error: 'Akun tidak ditemukan' }); }
        if (user.status === 'banned') return res.json({ success: false, error: 'Akun diblokir' });
        const ok = await bcrypt.compare(password, user.password);
        if (!ok) { recordLoginFail(ip); return res.json({ success: false, error: 'Password salah' }); }
        recordLoginSuccess(ip);
        const token = generateToken(user.id);
        const { password: _, ...safe } = user;
        return res.json({ success: true, token, user: safe });
    } catch(e) {
        return res.json({ success: false, error: 'Terjadi kesalahan server' });
    }
});

app.post('/api/admin/login', (req, res) => {
    const ip = req.ip || req.connection.remoteAddress || '0.0.0.0';
    const check = checkLoginAttempt(ip);
    if (!check.allowed) return res.status(429).json({ success: false, error: `Tunggu ${check.wait} detik.` });
    const { password } = req.body;
    if (password === ADMIN_PASSWORD) {
        recordLoginSuccess(ip);
        return res.json({ success: true, token: generateAdminToken() });
    }
    recordLoginFail(ip);
    res.json({ success: false, error: 'Password salah' });
});

// Forgot/Reset password
const resetCodes = new Map();
app.post('/api/auth/forgot-password', (req, res) => {
    const { email } = req.body;
    const user = db.findUser({ email });
    if (!user) return res.json({ success: false, error: 'Email tidak terdaftar' });
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    resetCodes.set(email, { code, expires: Date.now() + 15 * 60 * 1000 });
    console.log(`\n=== KODE RESET PASSWORD ===\nEmail: ${email}\nKode: ${code}\nBerlaku 15 menit\n===========================\n`);
    res.json({ success: true, message: 'Kode reset terkirim! Cek terminal/console.' });
});

app.post('/api/auth/reset-password', async (req, res) => {
    const { email, code, newPassword } = req.body;
    const entry = resetCodes.get(email);
    if (!entry || entry.code !== code || Date.now() > entry.expires) return res.json({ success: false, error: 'Kode tidak valid atau expired' });
    const hashed = await bcrypt.hash(newPassword, 10);
    db.updateUser(db.findUser({ email }).id, { password: hashed });
    resetCodes.delete(email);
    res.json({ success: true, message: 'Password berhasil direset!' });
});

app.post('/api/auth/generate-apikey', verifyToken, (req, res) => {
    const isAdmin = req.user.isAdmin || req.user.role === 'admin';
    const prefix = isAdmin ? 'axka_admin_' : 'axka_';
    const newKey = prefix + uuidv4().replace(/-/g, '');
    const user = db.findUser({ id: req.user.id }) || db.findUser({ username: ADMIN_USERNAME });
    if (user) db.updateUser(user.id, { apiKey: newKey });
    res.json({ success: true, apiKey: newKey });
});

// ============================================================
// USER PROFILE
// ============================================================
app.get('/api/user/profile', verifyToken, (req, res) => {
    if (req.user.isAdmin || req.user.role === 'admin') {
        return res.json({ success: true, user: {
            id: 'admin-zk4-001', username: ADMIN_USERNAME, role: 'admin',
            status: 'active', limit: -1, isAdmin: true, isBuilder: true,
            isDeveloper: true, isPromax: true, isPro: true
        }});
    }
    const user = db.findUser({ id: req.user.id });
    if (!user) return res.json({ success: false, error: 'User tidak ditemukan' });
    const { password, ...safe } = user;
    try {
        const cfg = getQrisConfig();
        if (cfg && cfg.url) safe.adminQrisUrl = cfg.url;
    } catch(e) {}
    res.json({ success: true, user: safe });
});

app.post('/api/user/change-password', verifyToken, async (req, res) => {
    if (req.user.isAdmin) return res.json({ success: false, error: 'Admin tidak bisa ganti password lewat sini' });
    const { oldPassword, newPassword } = req.body;
    if (!newPassword || newPassword.length < 6) return res.json({ success: false, error: 'Password minimal 6 karakter' });
    const user = db.findUser({ id: req.user.id });
    if (!user || !user.password) return res.json({ success: false, error: 'Akun tidak punya password' });
    const ok = await bcrypt.compare(oldPassword, user.password);
    if (!ok) return res.json({ success: false, error: 'Password lama salah' });
    const hashed = await bcrypt.hash(newPassword, 10);
    db.updateUser(user.id, { password: hashed });
    res.json({ success: true, message: 'Password berhasil diubah' });
});

// ============================================================
// LIMIT (3 JAM RESET)
// ============================================================
const LIMIT_WINDOW_MS = 3 * 60 * 60 * 1000;

function getLimitInfo(user) {
    const isUnlimited = user.isAdmin || user.role === 'admin' || user.isBuilder || user.isDeveloper || user.isPromax || user.role === 'promax';
    if (isUnlimited) return { isUnlimited: true, used: 0, limit: -1, remaining: -1, resetAt: null };
    const now = Date.now();
    const lastReset = user.limitResetAt ? new Date(user.limitResetAt).getTime() : 0;
    const used = (now - lastReset < LIMIT_WINDOW_MS) ? (user.dailyUsed || 0) : 0;
    const limit = user.role === 'pro' ? 80 : 5;
    return { isUnlimited: false, used, limit, remaining: Math.max(0, limit - used), resetAt: new Date(lastReset + LIMIT_WINDOW_MS).toISOString() };
}

function consumeLimit(userId, user) {
    const now = Date.now();
    const lastReset = user.limitResetAt ? new Date(user.limitResetAt).getTime() : 0;
    const windowExpired = (now - lastReset >= LIMIT_WINDOW_MS);
    const newUsed = (windowExpired ? 0 : (user.dailyUsed || 0)) + 1;
    db.updateUser(userId, {
        dailyUsed: newUsed,
        lastUsedDate: new Date().toDateString(),
        limitResetAt: windowExpired ? new Date(now).toISOString() : user.limitResetAt,
        totalApk: (user.totalApk || 0) + 1
    });
    return { newUsed };
}

app.post('/api/user/check-limit', verifyToken, (req, res) => {
    const user = db.findUser({ id: req.user.id }) || req.user;
    const info = getLimitInfo(user);
    if (info.isUnlimited) return res.json({ allowed: true, remaining: -1, used: 0, limit: -1, isUnlimited: true });
    const allowed = info.remaining > 0;
    const fresh = getLimitInfo(db.findUser({ id: user.id }) || user);
    res.json({ allowed, remaining: fresh.remaining, used: fresh.used, limit: fresh.limit, resetAt: fresh.resetAt, isUnlimited: false });
});

app.get('/api/user/builds', verifyToken, (req, res) => {
    const builds = db.getBuilds(req.user.id).reverse().slice(0, 50);
    res.json({ success: true, builds });
});

// ============================================================
// ADMIN STATS
// ============================================================
async function getAdminStats() {
    const users = db.getAllUsers();
    const builds = db.getBuilds();
    const payments = db.getPayments();
    const deploys = db.getDeploys();
    const today = new Date().toISOString().split('T')[0];
    const chats = db.getAllChats ? db.getAllChats() : [];
    let unreadMessages = 0;
    chats.forEach(chat => { if (chat.sender === 'user' && !chat.readByAdmin) unreadMessages++; });
    return {
        totalUsers: users.length,
        activeUsers: users.filter(u => u.status === 'active').length,
        bannedUsers: users.filter(u => u.status === 'banned').length,
        proUsers: users.filter(u => u.role === 'pro').length,
        promaxUsers: users.filter(u => u.role === 'promax').length,
        totalBuilds: builds.length,
        todayBuilds: builds.filter(b => b.createdAt?.startsWith(today)).length,
        totalDeploys: deploys.length,
        pendingPayments: payments.filter(p => p.status === 'pending').length,
        totalRevenue: payments.filter(p => p.status === 'approved').reduce((s, p) => s + (p.planType === 'promax' ? 350000 : p.planType === 'pro' ? 150000 : 0), 0),
        unreadMessages
    };
}

// ============================================================
// ADMIN ENDPOINTS
// ============================================================
app.get('/api/admin/stats', verifyAdmin, async (req, res) => {
    const stats = await getAdminStats();
    res.json({ success: true, ...stats });
});

app.get('/api/admin/monitor', verifyAdmin, (req, res) => {
    const os = require('os');
    const cpus = os.cpus();
    const totalMem = os.totalmem(), freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    let cpuLoad = 0;
    if (cpus.length > 0) {
        const cpu = cpus[0];
        const total = Object.values(cpu.times).reduce((a, b) => a + b, 0);
        cpuLoad = Math.round(((total - cpu.times.idle) / total) * 100);
    }
    res.json({ success: true, cpu: { usage: cpuLoad, cores: cpus.length }, memory: { total: totalMem, used: usedMem, free: freeMem, percent: Math.round((usedMem / totalMem) * 100) }, uptime: process.uptime() });
});

app.get('/api/admin/settings-all', verifyAdmin, (req, res) => {
    res.json({ success: true, settings: db.getSettings() });
});

app.get('/api/admin/users', verifyAdmin, (req, res) => {
    const users = db.getAllUsers().map(u => ({
        id: u.id, username: u.username, email: u.email, phone: u.phone,
        role: u.role, status: u.status, isReseller: u.isReseller,
        isBuilder: u.isBuilder, isDeveloper: u.isDeveloper,
        totalApk: u.totalApk || 0, createdAt: u.createdAt,
        proExpiryDate: u.proExpiryDate, apiKey: u.apiKey,
        totalApiBuilds: u.totalApiBuilds || 0
    }));
    res.json({ success: true, users });
});

app.post('/api/admin/set-role', verifyAdmin, (req, res) => {
    const { userId, role } = req.body;
    const limit = (role === 'promax' || role === 'admin' || role === 'builder') ? -1 : (role === 'pro' ? 80 : 5);
    const proExpiryDate = (role === 'pro' || role === 'promax')
        ? new Date(Date.now() + (role === 'promax' ? 60 : 30) * 24 * 60 * 60 * 1000).toISOString() : null;
    const updated = db.updateUser(userId, { role, limit, isBuilder: role === 'builder' || role === 'admin', isDeveloper: role === 'developer' || role === 'admin', proExpiry: proExpiryDate, proExpiryDate });
    if (updated) {
        io.to(`user_${userId}`).emit('role_updated', { userId, role, limit });
        getAdminStats().then(stats => io.to('admin_room').emit('admin_stats_update', stats));
    }
    res.json({ success: true, user: updated });
});

app.post('/api/admin/toggle-ban', verifyAdmin, (req, res) => {
    const { userId } = req.body;
    const user = db.findUser({ id: userId });
    if (!user) return res.json({ success: false, error: 'User tidak ditemukan' });
    const newStatus = user.status === 'banned' ? 'active' : 'banned';
    db.updateUser(userId, { status: newStatus });
    if (newStatus === 'banned') io.to(`user_${userId}`).emit('account_banned', { message: 'Akun Anda telah diblokir.' });
    io.to('admin_room').emit('users_updated', { userId, status: newStatus });
    res.json({ success: true, newStatus });
});

app.post('/api/admin/toggle-reseller', verifyAdmin, (req, res) => {
    const { userId, makeReseller } = req.body;
    db.updateUser(userId, { isReseller: makeReseller });
    io.to(`user_${userId}`).emit('reseller_updated', { isReseller: makeReseller });
    res.json({ success: true });
});

app.post('/api/admin/toggle-builder', verifyAdmin, (req, res) => {
    const { userId, makeBuilder } = req.body;
    db.updateUser(userId, { isBuilder: makeBuilder, limit: makeBuilder ? -1 : 5 });
    io.to(`user_${userId}`).emit('role_updated', { userId, isBuilder: makeBuilder, limit: makeBuilder ? -1 : 5 });
    res.json({ success: true });
});

app.post('/api/admin/set-limit', verifyAdmin, (req, res) => {
    const { userId, limit } = req.body;
    db.updateUser(userId, { limit: parseInt(limit) });
    io.to(`user_${userId}`).emit('limit_updated', { limit: parseInt(limit) });
    res.json({ success: true });
});

app.post('/api/admin/delete-user', verifyAdmin, (req, res) => {
    const { userId } = req.body;
    if (userId === 'admin-zk4-001') return res.json({ success: false, error: 'Tidak bisa hapus admin utama' });
    const users = readDB('users');
    const idx = users.findIndex(u => u.id === userId);
    if (idx === -1) return res.json({ success: false, error: 'User tidak ditemukan' });
    users.splice(idx, 1);
    writeDB('users', users);
    io.to(`user_${userId}`).emit('account_deleted', { message: 'Akun Anda telah dihapus.' });
    io.to('admin_room').emit('users_updated', { userId, deleted: true });
    res.json({ success: true });
});

// ============================================================
// BLOCKED IP MANAGEMENT
// ============================================================
app.get('/api/admin/blocked-ips', verifyAdmin, (req, res) => {
    const list = [...blockedIPs].map(ip => ({
        ip,
        ddosScore: (ddosTracker.get(ip) || {}).score || 0
    }));
    res.json({ success: true, blockedIPs: list, total: list.length });
});

app.post('/api/admin/unblock-ip', verifyAdmin, (req, res) => {
    const { ip } = req.body;
    if (!ip) return res.json({ success: false, error: 'IP wajib' });
    if (blockedIPs.has(ip)) {
        blockedIPs.delete(ip); ddosTracker.delete(ip); requestCounts.delete(ip);
        saveBlockedIPs();
        return res.json({ success: true, message: `IP ${ip} dibuka` });
    }
    res.json({ success: false, error: 'IP tidak ada di daftar blokir' });
});

app.post('/api/admin/unblock-all-ips', verifyAdmin, (req, res) => {
    const count = blockedIPs.size;
    blockedIPs.clear(); ddosTracker.clear();
    saveBlockedIPs();
    res.json({ success: true, message: `${count} IP dibuka semua` });
});

// ============================================================
// PAYMENTS & QRIS
// ============================================================
const qrisUpload = multer({ dest: path.join(__dirname, 'uploads/qris'), limits: { fileSize: 5 * 1024 * 1024 } });
const QRIS_FILE = path.join(DATA_DIR, 'qris_config.json');

function getQrisConfig() { try { return fs.existsSync(QRIS_FILE) ? JSON.parse(fs.readFileSync(QRIS_FILE, 'utf8')) : {}; } catch(e) { return {}; } }
function saveQrisConfig(data) { try { fs.writeFileSync(QRIS_FILE, JSON.stringify(data)); } catch(e) {} }

app.post('/api/admin/upload-qris', verifyAdmin, qrisUpload.single('qris'), (req, res) => {
    try {
        if (!req.file) return res.json({ success: false, error: 'File QRIS wajib' });
        const ext = path.extname(req.file.originalname) || '.jpg';
        const newPath = path.join(__dirname, 'uploads/qris', 'qris_code' + ext);
        const cfg = getQrisConfig();
        if (cfg.filePath && fs.existsSync(cfg.filePath)) try { fs.unlinkSync(cfg.filePath); } catch(e) {}
        fs.renameSync(req.file.path, newPath);
        const qrisUrl = '/uploads/qris/qris_code' + ext;
        saveQrisConfig({ filePath: newPath, url: qrisUrl, updatedAt: new Date().toISOString() });
        io.emit('qris_updated', { url: qrisUrl });
        res.json({ success: true, url: qrisUrl });
    } catch(e) { res.json({ success: false, error: e.message }); }
});

app.delete('/api/admin/delete-qris', verifyAdmin, (req, res) => {
    const cfg = getQrisConfig();
    if (cfg.filePath && fs.existsSync(cfg.filePath)) try { fs.unlinkSync(cfg.filePath); } catch(e) {}
    saveQrisConfig({});
    io.emit('qris_updated', { url: null });
    res.json({ success: true });
});

app.get('/api/admin/get-qris', (req, res) => {
    const cfg = getQrisConfig();
    res.json({ success: !!cfg.url, url: cfg.url || null });
});

app.get('/api/admin/payments', verifyAdmin, (req, res) => {
    res.json({ success: true, payments: db.getPayments() });
});

app.post('/api/admin/verify-payment', verifyAdmin, (req, res) => {
    const { paymentId, approve, rejectReason } = req.body;
    const payment = db.getPayments().find(p => p.id === paymentId);
    if (!payment) return res.json({ success: false, error: 'Payment tidak ditemukan' });
    db.updatePayment(paymentId, { status: approve ? 'approved' : 'rejected', rejectReason: approve ? null : rejectReason, reviewedAt: new Date().toISOString() });
    if (approve) {
        const role = payment.planType === 'promax' ? 'promax' : 'pro';
        const limit = role === 'promax' ? -1 : 80;
        const proExpiryDate = new Date(Date.now() + (role === 'promax' ? 60 : 30) * 24 * 60 * 60 * 1000).toISOString();
        db.updateUser(payment.userId, { role, limit, proExpiry: proExpiryDate, proExpiryDate });
        io.to(`user_${payment.userId}`).emit('payment_status', { status: 'approved', role, limit });
    } else {
        io.to(`user_${payment.userId}`).emit('payment_status', { status: 'rejected', reason: rejectReason });
    }
    io.to('admin_room').emit('payment_verified', { paymentId, status: approve ? 'approved' : 'rejected' });
    getAdminStats().then(stats => io.to('admin_room').emit('admin_stats_update', stats));
    res.json({ success: true });
});

app.get('/api/admin/settings', verifyAdmin, (req, res) => { res.json({ success: true, settings: db.getSettings() }); });
app.post('/api/admin/settings', verifyAdmin, (req, res) => {
    db.updateSettings(req.body.key, req.body.value);
    io.emit('settings_updated', { key: req.body.key, value: req.body.value });
    res.json({ success: true });
});

app.get('/api/admin/resellers', verifyAdmin, (req, res) => {
    const resellers = db.getAllUsers().filter(u => u.isReseller).map(u => ({ id: u.id, username: u.username, email: u.email, phone: u.phone, createdAt: u.createdAt }));
    res.json({ success: true, resellers });
});

// ============================================================
// ADMIN CHAT
// ============================================================
app.get('/api/admin/chats', verifyAdmin, (req, res) => {
    const chats = db.getChats();
    const users = {};
    chats.forEach(c => {
        if (!users[c.userId]) users[c.userId] = { userId: c.userId, username: c.username, messages: [], unreadCount: 0, lastMessage: '', lastTime: '' };
        users[c.userId].messages.push(c);
        if (!c.readByAdmin && c.sender === 'user') users[c.userId].unreadCount++;
        users[c.userId].lastMessage = c.message;
        users[c.userId].lastTime = c.createdAt;
    });
    res.json({ success: true, users: Object.values(users).sort((a, b) => b.lastTime.localeCompare(a.lastTime)) });
});

app.get('/api/admin/chat/:userId', verifyAdmin, (req, res) => {
    const messages = db.getChats(req.params.userId);
    db.updateChatMessages(req.params.userId, { readByAdmin: true });
    io.to('admin_room').emit('messages_read', { userId: req.params.userId });
    res.json({ success: true, messages });
});

app.post('/api/admin/chat/send', verifyAdmin, (req, res) => {
    const { userId, message, adminName } = req.body;
    if (!userId || !message?.trim()) return res.json({ success: false, error: 'userId dan message wajib' });
    const user = db.findUser({ id: userId });
    if (!user) return res.json({ success: false, error: 'User tidak ditemukan' });
    const chat = db.createChat({ userId, username: user.username, message: message.trim(), sender: 'admin', adminName: adminName || 'Admin', readByAdmin: true, readByUser: false });
    io.to(`user_${userId}`).emit('new_message', { id: chat.id, from: 'admin', message: message.trim(), timestamp: chat.createdAt });
    io.to('admin_room').emit('admin_message_sent', { userId, chat });
    res.json({ success: true, chat });
});

// ============================================================
// APK BUILDER
// ============================================================
async function buildAPKTemplate({ appName, packageName, url, htmlContent, zipContent, iconPath, versionName, versionCode, buildId }) {
    const apkName = `${appName.replace(/[^a-zA-Z0-9_]/g, '_')}_v${versionName || '1.0'}_${Date.now()}.apk`;
    const buildsDir = path.join(__dirname, 'uploads/builds');
    if (!fs.existsSync(buildsDir)) fs.mkdirSync(buildsDir, { recursive: true });
    const apkOut = path.join(buildsDir, apkName);

    try {
        const FormData = require('form-data');
        const formData = new FormData();
        formData.append('appName', appName);
        formData.append('packageName', packageName);
        formData.append('versionName', versionName || '1.0');
        formData.append('versionCode', parseInt(versionCode) || 1);

        if (url && !htmlContent && !zipContent) {
            formData.append('url', url);
        } else if (htmlContent) {
            const tmpHtml = path.join(buildsDir, `tmp_${buildId}.html`);
            fs.writeFileSync(tmpHtml, htmlContent);
            formData.append('html', fs.createReadStream(tmpHtml));
        } else if (zipContent) {
            const tmpZip = path.join(buildsDir, `tmp_${buildId}.zip`);
            fs.writeFileSync(tmpZip, zipContent);
            formData.append('zip', fs.createReadStream(tmpZip));
        }
        if (iconPath && fs.existsSync(iconPath)) formData.append('icon', fs.createReadStream(iconPath));

        const response = await axios.post(`${config.RF_API_BASE}/apk/build-api`, formData, {
            headers: { ...formData.getHeaders(), 'X-API-Key': config.RF_API_KEY },
            timeout: 120000
        });

        const data = response.data;
        if (data.success && data.downloadUrl) {
            const apkResponse = await axios.get(data.downloadUrl, { responseType: 'stream' });
            const writer = fs.createWriteStream(apkOut);
            apkResponse.data.pipe(writer);
            await new Promise((resolve, reject) => { writer.on('finish', resolve); writer.on('error', reject); });
            const size = fs.statSync(apkOut).size;
            const downloadUrl = `/uploads/builds/${apkName}`;

            // Update history
            const builds = readDB('builds');
            const idx = builds.findIndex(b => b.buildId === buildId);
            if (idx !== -1) { builds[idx].status = 'success'; builds[idx].fileName = apkName; builds[idx].downloadUrl = downloadUrl; builds[idx].fileSize = size; builds[idx].completedAt = new Date().toISOString(); writeDB('builds', builds); }

            return { success: true, buildId, fileName: apkName, downloadUrl, size };
        } else {
            throw new Error(data.error || 'Build gagal dari API eksternal');
        }
    } catch (error) {
        const builds = readDB('builds');
        const idx = builds.findIndex(b => b.buildId === buildId);
        if (idx !== -1) { builds[idx].status = 'failed'; builds[idx].errorMessage = error.message; builds[idx].completedAt = new Date().toISOString(); writeDB('builds', builds); }
        throw error;
    }
}

app.post('/api/apk/build', optionalAuth, upload.fields([{ name: 'html' }, { name: 'icon' }, { name: 'splash' }, { name: 'zip' }]), async (req, res) => {
    const tempFiles = [];
    const buildId = uuidv4().split('-')[0];
    try {
        const { appName, packageName, url, versionName, versionCode } = req.body;
        if (!appName?.trim()) return res.status(400).json({ success: false, error: 'Nama aplikasi wajib' });
        if (!packageName?.trim()) return res.status(400).json({ success: false, error: 'Package name wajib' });
        if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(packageName)) return res.status(400).json({ success: false, error: 'Package name tidak valid. Contoh: com.example.app' });

        const htmlFile = req.files?.html?.[0];
        const zipFile = req.files?.zip?.[0];
        let htmlContent = null, zipContent = null;
        if (htmlFile) { htmlContent = fs.readFileSync(htmlFile.path, 'utf8'); tempFiles.push(htmlFile.path); }
        if (zipFile) { zipContent = fs.readFileSync(zipFile.path); tempFiles.push(zipFile.path); }
        if (!url && !htmlContent && !zipContent) return res.status(400).json({ success: false, error: 'URL, file HTML, atau ZIP wajib' });

        const iconPath = req.files?.icon?.[0]?.path || null;
        if (iconPath) tempFiles.push(iconPath);

        const userId = req.user ? req.user.id : 'guest';
        const username = req.user ? req.user.username : 'Guest';

        // Save history as processing
        const allBuilds = readDB('builds');
        allBuilds.push({ id: uuidv4(), buildId, userId, username, appName: appName.trim(), packageName: packageName.trim().toLowerCase(), status: 'processing', viaApi: false, createdAt: new Date().toISOString() });
        writeDB('builds', allBuilds);

        const result = await buildAPKTemplate({ appName: appName.trim(), packageName: packageName.trim().toLowerCase(), url: url || null, htmlContent, zipContent, iconPath, versionName: versionName || '1.0', versionCode: versionCode || '1', buildId });

        if (result.success) {
            if (req.user && req.user.id !== 'guest') {
                const currentUser = db.findUser({ id: userId });
                if (currentUser) {
                    const li = getLimitInfo(currentUser);
                    if (!li.isUnlimited) consumeLimit(userId, currentUser);
                    else db.updateUser(userId, { totalApk: (currentUser.totalApk || 0) + 1 });
                }
            }
            getAdminStats().then(stats => io.to('admin_room').emit('admin_stats_update', stats));
            const freshUser = db.findUser({ id: userId });
            const limitInfo = freshUser ? getLimitInfo(freshUser) : {};
            return res.json({ success: true, buildId: result.buildId, fileName: result.fileName, fileSize: result.size, fileSizeMB: (result.size / 1024 / 1024).toFixed(2), downloadUrl: result.downloadUrl, appName: appName.trim(), packageName: packageName.trim().toLowerCase(), message: 'APK berhasil dibangun!', usedToday: limitInfo.used || 0, remaining: limitInfo.remaining !== undefined ? limitInfo.remaining : -1 });
        } else {
            throw new Error(result.error || 'Build gagal');
        }
    } catch (error) {
        return res.status(500).json({ success: false, error: error.message || 'Build gagal', buildId });
    } finally {
        tempFiles.forEach(f => { try { if (f && fs.existsSync(f)) fs.unlinkSync(f); } catch(e) {} });
    }
});

// Build via API Key
app.post('/api/apk/build-api', upload.fields([{ name: 'html' }, { name: 'icon' }, { name: 'zip' }]), async (req, res) => {
    const tempFiles = [];
    try {
        const apiKey = req.headers['x-api-key'];
        if (!apiKey) return res.json({ success: false, error: 'X-API-Key wajib di header' });
        let user = db.findUser({ apiKey });
        if (!user && apiKey === 'admin_api_key') user = db.findUser({ username: ADMIN_USERNAME });
        if (!user) return res.json({ success: false, error: 'API Key tidak valid' });
        if (user.status === 'banned') return res.json({ success: false, error: 'Akun diblokir' });

        const currentUser = db.findUser({ id: user.id }) || user;
        const limitInfo = getLimitInfo(currentUser);
        if (!limitInfo.isUnlimited && limitInfo.remaining <= 0) {
            return res.status(429).json({ success: false, error: `Limit habis. Reset dalam beberapa jam.`, limitReached: true });
        }

        const { appName, packageName, url, versionName, versionCode } = req.body;
        if (!appName || !packageName) return res.json({ success: false, error: 'appName dan packageName wajib' });
        if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(packageName.trim().toLowerCase())) return res.json({ success: false, error: 'Package name tidak valid' });

        const htmlFile = req.files?.html?.[0];
        const zipFile = req.files?.zip?.[0];
        let htmlContent = null, zipContent = null;
        if (htmlFile) { htmlContent = fs.readFileSync(htmlFile.path, 'utf8'); tempFiles.push(htmlFile.path); }
        if (zipFile) { zipContent = fs.readFileSync(zipFile.path); tempFiles.push(zipFile.path); }
        if (!url && !htmlContent && !zipContent) return res.json({ success: false, error: 'URL, HTML, atau ZIP wajib' });

        const iconPath = req.files?.icon?.[0]?.path || null;
        if (iconPath) tempFiles.push(iconPath);

        const buildId = uuidv4().split('-')[0];
        const result = await buildAPKTemplate({ appName: appName.trim(), packageName: packageName.trim().toLowerCase(), url: url || null, htmlContent, zipContent, iconPath, versionName: versionName || '1.0', versionCode: versionCode || '1', buildId });

        if (result.success) {
            if (!limitInfo.isUnlimited) consumeLimit(currentUser.id, db.findUser({ id: currentUser.id }) || currentUser);
            db.updateUser(currentUser.id, { totalApiBuilds: (currentUser.totalApiBuilds || 0) + 1 });
            result.downloadUrl = `${req.protocol}://${req.get('host')}${result.downloadUrl}`;
        }
        res.json(result);
    } catch(e) {
        res.json({ success: false, error: e.message });
    } finally {
        tempFiles.forEach(f => { try { if (f && fs.existsSync(f)) fs.unlinkSync(f); } catch(e) {} });
    }
});

// Remote build sync
app.post('/api/apk/build-remote', upload.fields([{ name: 'html' }, { name: 'icon' }, { name: 'zip' }]), async (req, res) => {
    const tempFiles = [];
    const buildId = uuidv4().split('-')[0];
    try {
        const apiKey = req.headers['x-api-key'];
        if (!apiKey) return res.status(401).json({ success: false, error: 'X-API-Key wajib' });
        let user = db.findUser({ apiKey });
        if (!user && apiKey === 'admin_api_key') user = db.findUser({ username: ADMIN_USERNAME });
        if (!user) return res.status(401).json({ success: false, error: 'API Key tidak valid' });
        if (user.status === 'banned') return res.status(403).json({ success: false, error: 'Akun diblokir' });

        const { appName, packageName, url, versionName, versionCode } = req.body;
        if (!appName?.trim() || !packageName?.trim()) return res.status(400).json({ success: false, error: 'appName dan packageName wajib', buildId });

        const htmlFile = req.files?.html?.[0];
        const zipFile = req.files?.zip?.[0];
        let htmlContent = null, zipContent = null;
        if (htmlFile) { htmlContent = fs.readFileSync(htmlFile.path, 'utf8'); tempFiles.push(htmlFile.path); }
        if (zipFile) { zipContent = fs.readFileSync(zipFile.path); tempFiles.push(zipFile.path); }
        const iconPath = req.files?.icon?.[0]?.path || null;
        if (iconPath) tempFiles.push(iconPath);

        const result = await buildAPKTemplate({ appName: appName.trim(), packageName: packageName.trim().toLowerCase(), url: url || null, htmlContent, zipContent, iconPath, versionName: versionName || '1.0', versionCode: versionCode || '1', buildId });

        if (result.success) {
            db.updateUser(user.id, { totalApiBuilds: (user.totalApiBuilds || 0) + 1, totalApk: (user.totalApk || 0) + 1 });
            const fullUrl = `${req.protocol}://${req.get('host')}${result.downloadUrl}`;
            return res.json({ success: true, buildId, appName: appName.trim(), fileName: result.fileName, fileSize: result.size, fileSizeMB: (result.size / 1024 / 1024).toFixed(2), downloadUrl: fullUrl, completedAt: new Date().toISOString() });
        } else {
            throw new Error(result.error || 'Build gagal');
        }
    } catch(e) {
        return res.status(500).json({ success: false, buildId, error: e.message || 'Build gagal' });
    } finally {
        tempFiles.forEach(f => { try { if (f && fs.existsSync(f)) fs.unlinkSync(f); } catch(e) {} });
    }
});

app.get('/api/apk/status/:buildId', (req, res) => {
    const build = db.getBuilds().find(b => b.buildId === req.params.buildId);
    if (!build) return res.json({ success: false, error: 'Build ID tidak ditemukan' });
    res.json({ success: true, buildId: build.buildId, status: build.status || 'processing', appName: build.appName, fileName: build.fileName || null, downloadUrl: build.downloadUrl ? `${req.protocol}://${req.get('host')}${build.downloadUrl}` : null, errorMessage: build.errorMessage || null, createdAt: build.createdAt, completedAt: build.completedAt || null });
});

app.get('/api/apk/api-key', verifyToken, (req, res) => {
    const isAdmin = req.user.isAdmin || req.user.role === 'admin';
    const dbUser = db.findUser({ id: req.user.id }) || (isAdmin ? db.findUser({ username: ADMIN_USERNAME }) : null);
    if (!dbUser) return res.json({ success: false, error: 'User tidak ditemukan' });
    if (!dbUser.apiKey) {
        const newKey = (isAdmin ? 'axka_admin_' : 'axka_') + uuidv4().replace(/-/g, '');
        db.updateUser(dbUser.id, { apiKey: newKey });
        dbUser.apiKey = newKey;
    }
    const limitInfo = getLimitInfo(dbUser);
    res.json({ success: true, apiKey: dbUser.apiKey, usedToday: limitInfo.isUnlimited ? 0 : limitInfo.used, dailyLimit: limitInfo.isUnlimited ? 'unlimited' : limitInfo.limit, remainingToday: limitInfo.isUnlimited ? 'unlimited' : limitInfo.remaining, totalApiBuilds: dbUser.totalApiBuilds || 0, role: dbUser.role, isUnlimited: limitInfo.isUnlimited });
});

app.post('/api/apk/regenerate-api-key', verifyToken, (req, res) => {
    const isAdmin = req.user.isAdmin || req.user.role === 'admin';
    const newKey = (isAdmin ? 'axka_admin_' : 'axka_') + uuidv4().replace(/-/g, '');
    const userId = isAdmin ? 'admin-zk4-001' : req.user.id;
    db.updateUser(userId, { apiKey: newKey });
    res.json({ success: true, apiKey: newKey });
});

app.get('/api/apk/history', verifyToken, (req, res) => {
    try {
        let builds = (req.user.isAdmin || req.user.role === 'admin' || req.user.username === ADMIN_USERNAME)
            ? db.getBuilds() : db.getBuilds(req.user.id);
        builds = builds.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        res.json({ success: true, builds: builds.map(b => ({ ...b, fileSizeMB: b.fileSize ? (b.fileSize / 1024 / 1024).toFixed(2) : null, date: new Date(b.createdAt).toLocaleString('id-ID') })), total: builds.length });
    } catch(e) { res.json({ success: false, error: e.message, builds: [] }); }
});

app.delete('/api/apk/history/:buildId', verifyToken, (req, res) => {
    const { buildId } = req.params;
    const allBuilds = db.getBuilds();
    const build = (req.user.isAdmin || req.user.username === ADMIN_USERNAME) ? allBuilds.find(b => b.buildId === buildId || b.id === buildId) : db.getBuilds(req.user.id).find(b => b.buildId === buildId || b.id === buildId);
    if (!build) return res.json({ success: false, error: 'Build tidak ditemukan' });
    if (build.fileName) { const p = path.join(__dirname, 'uploads/builds', build.fileName); try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch(e) {} }
    res.json({ success: db.deleteBuild(buildId) });
});

// ============================================================
// APK ANALYZER
// ============================================================
app.post('/api/apk/analyze', optionalAuth, apkAnalyzeUpload.single('apkFile'), async (req, res) => {
    const apkPath = req.file?.path;
    try {
        if (!req.file) return res.json({ success: false, error: 'File APK wajib' });
        const AdmZip = require('adm-zip');
        const size = fs.statSync(apkPath).size;
        let permissions = [], pkgName = 'unknown', appName = req.file.originalname.replace('.apk', ''), versionName = 'unknown';
        try {
            const zip = new AdmZip(apkPath);
            const entry = zip.getEntry('AndroidManifest.xml');
            if (entry) {
                const manifest = entry.getData().toString('utf8', 0, 4096);
                const pkgMatch = manifest.match(/package="([^"]+)"/); if (pkgMatch) pkgName = pkgMatch[1];
                const verMatch = manifest.match(/android:versionName="([^"]+)"/); if (verMatch) versionName = verMatch[1];
                const permMatches = [...manifest.matchAll(/android\.permission\.(\w+)/g)];
                permissions = [...new Set(permMatches.map(m => 'android.permission.' + m[1]))];
            }
        } catch(e) {}
        const dangerous = ['READ_CONTACTS', 'CAMERA', 'RECORD_AUDIO', 'ACCESS_FINE_LOCATION', 'READ_SMS', 'SEND_SMS'];
        const dangerCount = permissions.filter(p => dangerous.some(d => p.includes(d))).length;
        const riskScore = Math.min(100, dangerCount * 20);
        const riskLevel = riskScore >= 60 ? 'HIGH' : riskScore >= 40 ? 'MEDIUM' : 'LOW';
        const result = { success: true, fileName: req.file.originalname, fileSizeMB: (size / 1024 / 1024).toFixed(2), appName, packageName: pkgName, versionName, permissions, dangerousPermissions: permissions.filter(p => dangerous.some(d => p.includes(d))), normalPermissions: permissions.filter(p => !dangerous.some(d => p.includes(d))), riskScore, riskLevel, createdAt: new Date().toISOString() };
        if (req.user) db.createAnalysis({ userId: req.user.id, fileName: req.file.originalname, appName, packageName: pkgName, riskLevel, riskScore, fileSize: size, createdAt: new Date().toISOString() });
        res.json(result);
    } catch(e) { res.json({ success: false, error: 'Analisis gagal: ' + e.message }); }
    finally { if (apkPath && fs.existsSync(apkPath)) try { fs.unlinkSync(apkPath); } catch(e) {} }
});

app.get('/api/apk/analysis/history', verifyToken, (req, res) => {
    res.json({ success: true, history: db.getAnalysis(req.user.id).reverse() });
});

app.delete('/api/apk/analysis/history/:id', verifyToken, (req, res) => {
    const analysis = db.getAnalysis(req.user.isAdmin ? undefined : req.user.id);
    const item = analysis.find(a => a.id === req.params.id);
    if (!item) return res.json({ success: false, error: 'Tidak ditemukan' });
    res.json({ success: db.deleteAnalysis(req.params.id) });
});

app.get('/api/admin/builds', verifyAdmin, (req, res) => {
    res.json({ success: true, builds: db.getBuilds().reverse().slice(0, 100) });
});

// ============================================================
// DOWNLOADER
// ============================================================
const RF_API_BASE = config.RF_API_BASE;
const DL_DIR = path.join(__dirname, 'uploads/downloads');

function detectPlatform(url) {
    const u = url.toLowerCase();
    if (u.includes('youtube.com') || u.includes('youtu.be')) return 'youtube';
    if (u.includes('tiktok.com')) return 'tiktok';
    if (u.includes('instagram.com')) return 'instagram';
    if (u.includes('facebook.com') || u.includes('fb.com')) return 'facebook';
    if (u.includes('twitter.com') || u.includes('x.com')) return 'twitter';
    return 'unknown';
}

async function directDownload(downloadUrl, filePath) {
    for (let i = 0; i < 3; i++) {
        try {
            const writer = fs.createWriteStream(filePath);
            const response = await axios({ method: 'get', url: downloadUrl, responseType: 'stream', timeout: 120000, headers: { 'User-Agent': 'Mozilla/5.0' } });
            response.data.pipe(writer);
            await new Promise((resolve, reject) => { writer.on('finish', resolve); writer.on('error', reject); });
            if (fs.statSync(filePath).size > 0) return true;
        } catch(err) {
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
            if (i < 2) await new Promise(r => setTimeout(r, 2000));
        }
    }
    throw new Error('Gagal download setelah 3 kali percobaan');
}

app.post('/api/download/info', optionalAuth, async (req, res) => {
    const { url } = req.body;
    if (!url) return res.json({ success: false, error: 'URL wajib' });
    try {
        const response = await axios.post(`${RF_API_BASE}/download/info`, { url }, { headers: { 'Content-Type': 'application/json' }, timeout: 30000 });
        const data = response.data;
        if (data.success) return res.json({ success: true, title: data.title || 'Video', thumbnail: data.thumbnail || '', duration: data.duration || 0, uploader: data.uploader || 'Unknown', platform: detectPlatform(url), formats: ['best', '720p', '480p', '360p', 'mp3'] });
        res.json({ success: false, error: data.error || 'Gagal mengambil info' });
    } catch(e) { res.json({ success: false, error: 'Gagal mengambil info: ' + e.message }); }
});

app.post('/api/download/video', optionalAuth, async (req, res) => {
    const { url, quality } = req.body;
    if (!url) return res.json({ success: false, error: 'URL wajib' });
    const platform = detectPlatform(url);
    const qualityMap = { 'best': 'best', '720p': 'best[height<=720]', '480p': 'best[height<=480]', '360p': 'best[height<=360]', 'mp3': 'bestaudio/best' };
    try {
        const response = await axios.post(`${RF_API_BASE}/download/video`, { url, quality: qualityMap[quality || 'best'] || 'best' }, { headers: { 'Content-Type': 'application/json' }, timeout: 180000 });
        const data = response.data;
        if (data.success && data.downloadUrl) {
            let dlUrl = data.downloadUrl;
            if (!dlUrl.startsWith('http')) dlUrl = `https://appbuilder.rfproject.my.id${dlUrl.startsWith('/') ? dlUrl : '/' + dlUrl}`;
            const ext = quality === 'mp3' ? 'mp3' : 'mp4';
            const fileName = `${platform}_${Date.now()}_${quality}.${ext}`;
            const filePath = path.join(DL_DIR, fileName);
            await directDownload(dlUrl, filePath);
            const stats = fs.statSync(filePath);
            return res.json({ success: true, downloadUrl: `/uploads/downloads/${fileName}`, fileName, size: stats.size, quality, platform });
        }
        res.json({ success: false, error: data.error || 'Gagal download' });
    } catch(e) { res.json({ success: false, error: 'Gagal download: ' + e.message }); }
});

app.get('/uploads/downloads/:filename', (req, res) => {
    const filepath = path.join(DL_DIR, req.params.filename);
    if (fs.existsSync(filepath)) res.download(filepath);
    else res.status(404).json({ error: 'File not found' });
});

setInterval(() => {
    const now = Date.now();
    fs.readdir(DL_DIR, (err, files) => {
        if (err) return;
        files.forEach(file => {
            const p = path.join(DL_DIR, file);
            fs.stat(p, (err, stats) => { if (!err && now - stats.mtimeMs > 3600000) fs.unlink(p, () => {}); });
        });
    });
}, 60 * 60 * 1000);

// ============================================================
// IMAGE TOOLS (Remove BG & Upscale)
// ============================================================
app.post('/api/remove-bg', imageUpload.single('image'), async (req, res) => {
    if (!req.file) return res.json({ success: false, error: 'Gambar wajib' });
    try {
        const img = sharp(req.file.path);
        const outPath = path.join(__dirname, 'uploads/images', `nobg_${Date.now()}.png`);
        await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true }).then(({ data, info }) => {
            for (let i = 0; i < data.length; i += 4) { const r = data[i], g = data[i + 1], b = data[i + 2]; if (r > 240 && g > 240 && b > 240) data[i + 3] = 0; }
            return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toFile(outPath);
        });
        const base64 = fs.readFileSync(outPath).toString('base64');
        try { fs.unlinkSync(outPath); } catch(e) {}
        res.json({ success: true, resultUrl: `data:image/png;base64,${base64}` });
    } catch(e) { res.json({ success: false, error: e.message }); }
    finally { try { if (req.file) fs.unlinkSync(req.file.path); } catch(e) {} }
});

app.post('/api/upscale', imageUpload.single('image'), async (req, res) => {
    if (!req.file) return res.json({ success: false, error: 'Gambar wajib' });
    const scale = parseInt(req.body.scale) || 2;
    try {
        const img = sharp(req.file.path);
        const meta = await img.metadata();
        const outPath = path.join(__dirname, 'uploads/images', `upscaled_${Date.now()}.png`);
        await img.resize(meta.width * scale, meta.height * scale, { kernel: sharp.kernel.lanczos3 }).png().toFile(outPath);
        const base64 = fs.readFileSync(outPath).toString('base64');
        try { fs.unlinkSync(outPath); } catch(e) {}
        res.json({ success: true, resultUrl: `data:image/png;base64,${base64}`, originalSize: `${meta.width}x${meta.height}`, newSize: `${meta.width * scale}x${meta.height * scale}` });
    } catch(e) { res.json({ success: false, error: e.message }); }
    finally { try { if (req.file) fs.unlinkSync(req.file.path); } catch(e) {} }
});

// ============================================================
// MEDIA HOSTING
// ============================================================
const IMGBB_DIR = path.join(__dirname, 'uploads/imbgg');
const MEDIA_DB_FILE = path.join(DATA_DIR, 'media.json');
if (!fs.existsSync(MEDIA_DB_FILE)) fs.writeFileSync(MEDIA_DB_FILE, '[]');

function getMediaDb() { try { return JSON.parse(fs.readFileSync(MEDIA_DB_FILE, 'utf8')); } catch(e) { return []; } }
function saveMediaDb(data) { try { fs.writeFileSync(MEDIA_DB_FILE, JSON.stringify(data, null, 2)); } catch(e) {} }

function getMediaLimitByRole(user) {
    if (!user) return { maxFiles: 5, maxImageSize: 10, maxVideoSize: 20 };
    const role = user.role || 'free';
    const isUnlimited = user.isAdmin || role === 'admin' || user.isPromax || role === 'promax';
    const isPro = user.isPro || role === 'pro' || user.isBuilder || user.isDeveloper;
    if (isUnlimited) return { maxFiles: 100, maxImageSize: 20, maxVideoSize: 50 };
    if (isPro) return { maxFiles: 30, maxImageSize: 15, maxVideoSize: 30 };
    return { maxFiles: 10, maxImageSize: 10, maxVideoSize: 20 };
}

async function verifyMediaApiKey(req, res, next) {
    const apiKey = req.headers['x-api-key'];
    if (!apiKey) {
        const auth = req.headers.authorization;
        if (auth && auth.startsWith('Bearer ')) {
            try {
                const decoded = jwt.verify(auth.split(' ')[1], JWT_SECRET);
                if (decoded.isAdmin || decoded.username === ADMIN_USERNAME) { req.user = { id: 'admin-zk4-001', username: ADMIN_USERNAME, role: 'admin', isAdmin: true, isPromax: true }; return next(); }
                const user = db.findUser({ id: decoded.id });
                if (user && user.status !== 'banned') { req.user = user; return next(); }
            } catch(e) {}
        }
        return res.status(401).json({ success: false, error: 'API Key atau token required' });
    }
    if (apiKey === 'admin_api_key') { req.user = { id: 'admin-zk4-001', username: ADMIN_USERNAME, role: 'admin', isAdmin: true, isPromax: true }; return next(); }
    const user = db.findUser({ apiKey });
    if (!user) return res.status(401).json({ success: false, error: 'API Key tidak valid' });
    if (user.status === 'banned') return res.status(403).json({ success: false, error: 'Akun diblokir' });
    req.user = user;
    next();
}

const mediaUpload = multer({
    dest: IMGBB_DIR,
    limits: { fileSize: 50 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const allowed = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'video/mp4', 'video/mov', 'video/avi', 'video/mkv', 'video/webm'];
        cb(allowed.includes(file.mimetype) ? null : new Error('Tipe file tidak didukung'), allowed.includes(file.mimetype));
    }
});

app.post('/api/media/upload', verifyMediaApiKey, mediaUpload.single('file'), async (req, res) => {
    let filePath = null;
    try {
        if (!req.file) return res.status(400).json({ success: false, error: 'File wajib diupload' });
        filePath = req.file.path;
        const expiryTime = Math.min(parseInt(req.body.expiryMinutes) || 5, 10080);
        const expiryDate = new Date(Date.now() + expiryTime * 60 * 1000);
        const limit = getMediaLimitByRole(req.user);
        const mediaDb = getMediaDb();
        const activeCount = mediaDb.filter(m => m.userId === req.user.id && !m.expired).length;
        if (activeCount >= limit.maxFiles) { try { if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch(e) {} return res.status(429).json({ success: false, error: `Limit aktif tercapai (max ${limit.maxFiles})` }); }
        const fileSizeMB = req.file.size / (1024 * 1024);
        const isVideo = req.file.mimetype.startsWith('video/');
        if (isVideo && fileSizeMB > limit.maxVideoSize) { try { if (filePath) fs.unlinkSync(filePath); } catch(e) {} return res.status(400).json({ success: false, error: `Video max ${limit.maxVideoSize}MB` }); }
        if (!isVideo && fileSizeMB > limit.maxImageSize) { try { if (filePath) fs.unlinkSync(filePath); } catch(e) {} return res.status(400).json({ success: false, error: `Gambar max ${limit.maxImageSize}MB` }); }
        const ext = path.extname(req.file.originalname) || (isVideo ? '.mp4' : '.jpg');
        const fileName = `${req.user.id}_${Date.now()}_${uuidv4().slice(0, 8)}${ext}`;
        const finalPath = path.join(IMGBB_DIR, fileName);
        fs.renameSync(req.file.path, finalPath);
        filePath = finalPath;
        const mediaUrl = `/uploads/imbgg/${fileName}`;
        const mediaItem = { id: uuidv4(), userId: req.user.id, username: req.user.username, originalName: req.file.originalname, fileName, url: mediaUrl, fullUrl: `${req.protocol}://${req.get('host')}${mediaUrl}`, mimeType: req.file.mimetype, size: req.file.size, isVideo, expiryMinutes: expiryTime, expiryDate: expiryDate.toISOString(), createdAt: new Date().toISOString(), expired: false };
        mediaDb.push(mediaItem);
        saveMediaDb(mediaDb);
        setTimeout(() => {
            try { const db2 = getMediaDb(); const idx = db2.findIndex(m => m.id === mediaItem.id); if (idx !== -1 && !db2[idx].expired) { const f = path.join(IMGBB_DIR, db2[idx].fileName); if (fs.existsSync(f)) fs.unlinkSync(f); db2[idx].expired = true; db2[idx].deletedAt = new Date().toISOString(); saveMediaDb(db2); } } catch(e) {}
        }, expiryTime * 60 * 1000);
        res.json({ success: true, media: { id: mediaItem.id, url: mediaUrl, fullUrl: mediaItem.fullUrl, fileName, isVideo, expiryMinutes: expiryTime, expiryDate: mediaItem.expiryDate, createdAt: mediaItem.createdAt } });
    } catch(e) {
        if (filePath && fs.existsSync(filePath)) try { fs.unlinkSync(filePath); } catch(e2) {}
        res.status(500).json({ success: false, error: e.message });
    }
});

app.get('/api/media/list', verifyMediaApiKey, (req, res) => {
    const mediaDb = getMediaDb();
    const now = new Date();
    mediaDb.forEach((m, i) => { if (!m.expired && new Date(m.expiryDate) < now) { m.expired = true; m.deletedAt = now.toISOString(); const f = path.join(IMGBB_DIR, m.fileName); if (fs.existsSync(f)) fs.unlinkSync(f); } });
    saveMediaDb(mediaDb);
    const activeMedia = mediaDb.filter(m => m.userId === req.user.id && !m.expired);
    const limit = getMediaLimitByRole(req.user);
    res.json({ success: true, media: activeMedia.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)), total: activeMedia.length, limit: { maxFiles: limit.maxFiles, remaining: limit.maxFiles - activeMedia.length } });
});

app.delete('/api/media/delete/:mediaId', verifyMediaApiKey, (req, res) => {
    const mediaDb = getMediaDb();
    const idx = mediaDb.findIndex(m => m.id === req.params.mediaId && m.userId === req.user.id);
    if (idx === -1) return res.status(404).json({ success: false, error: 'Media tidak ditemukan' });
    const f = path.join(IMGBB_DIR, mediaDb[idx].fileName);
    if (fs.existsSync(f)) fs.unlinkSync(f);
    mediaDb[idx].expired = true; mediaDb[idx].deletedAt = new Date().toISOString();
    saveMediaDb(mediaDb);
    res.json({ success: true });
});

app.get('/uploads/imbgg/:filename', (req, res) => {
    const filepath = path.join(IMGBB_DIR, req.params.filename);
    if (fs.existsSync(filepath)) {
        const mediaDb = getMediaDb();
        const media = mediaDb.find(m => m.fileName === req.params.filename);
        if (media && media.expired) return res.status(410).json({ error: 'File sudah expired' });
        res.sendFile(filepath);
    } else { res.status(404).json({ error: 'File not found' }); }
});

setInterval(() => {
    const mediaDb = getMediaDb(); const now = new Date(); let updated = false;
    mediaDb.forEach((m, i) => { if (!m.expired && new Date(m.expiryDate) < now) { const f = path.join(IMGBB_DIR, m.fileName); if (fs.existsSync(f)) { fs.unlinkSync(f); } mediaDb[i].expired = true; mediaDb[i].deletedAt = now.toISOString(); updated = true; } });
    if (updated) saveMediaDb(mediaDb);
}, 60 * 60 * 1000);

// ============================================================
// DEPLOY WEB
// ============================================================
app.post('/api/deploy', verifyToken, upload.single('file'), (req, res) => {
    if (!req.file) return res.json({ success: false, error: 'No file uploaded' });
    try {
        const targetName = Date.now() + '_' + req.file.originalname;
        const targetPath = path.join(__dirname, 'public/deployments', targetName);
        fs.renameSync(req.file.path, targetPath);
        const deployUrl = '/deployments/' + targetName;
        const expiryDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
        const deployRecord = db.createDeploy({ userId: req.user.id, username: req.user.username, deployId: uuidv4(), files: [targetName], mainFile: targetName, url: deployUrl, name: req.body.name || 'project', expiryDate });
        io.to('admin_room').emit('new_deploy', { deploy: deployRecord });
        res.json({ success: true, url: deployUrl, deployId: deployRecord.deployId, expiryDate, message: 'Deploy berhasil!' });
    } catch(e) { res.json({ success: false, error: e.message }); }
});

app.delete('/api/deploy/delete', verifyToken, (req, res) => {
    const { deployId, id } = req.body;
    const targetId = deployId || id;
    if (!targetId) return res.json({ success: false, error: 'deployId wajib' });
    try {
        const allDeploys = db.getDeploys();
        const deploy = (req.user.isAdmin || req.user.username === ADMIN_USERNAME) ? allDeploys.find(d => d.id === targetId || d.deployId === targetId) : db.getDeploys(req.user.id).find(d => d.id === targetId || d.deployId === targetId);
        if (!deploy) return res.json({ success: false, error: 'Deployment tidak ditemukan' });
        (deploy.files || [deploy.mainFile]).forEach(file => { if (file) { const p = path.join(__dirname, 'public/deployments', file); try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch(e) {} } });
        if (db.deleteDeploy(deploy.id)) { io.to('admin_room').emit('deploy_deleted', { deployId: targetId }); return res.json({ success: true }); }
        res.json({ success: false, error: 'Gagal menghapus' });
    } catch(e) { res.json({ success: false, error: e.message }); }
});

app.get('/api/deploy/my', verifyToken, (req, res) => {
    try {
        let deploys = (req.user.isAdmin || req.user.username === ADMIN_USERNAME) ? db.getDeploys() : db.getDeploys(req.user.id);
        deploys = deploys.reverse().map(d => {
            const expiryDate = d.expiryDate ? new Date(d.expiryDate) : null;
            const now = new Date();
            const isExpired = expiryDate ? expiryDate < now : false;
            const timeLeft = expiryDate ? Math.max(0, expiryDate.getTime() - now.getTime()) : null;
            let timeLeftText = 'Tidak ada masa berlaku';
            if (timeLeft && !isExpired) { const h = Math.floor(timeLeft / 3600000); const d2 = Math.floor(h / 24); timeLeftText = d2 > 0 ? `${d2} hari ${h % 24} jam lagi` : `${h} jam lagi`; }
            else if (isExpired) timeLeftText = 'Sudah kadaluarsa';
            return { ...d, fullUrl: d.url ? `${req.protocol}://${req.get('host')}${d.url}` : null, isExpired, timeLeft, timeLeftText };
        });
        res.json({ success: true, deploys, total: deploys.length });
    } catch(e) { res.json({ success: false, error: e.message }); }
});

app.get('/api/admin/deploys', verifyAdmin, (req, res) => {
    res.json({ success: true, deploys: db.getDeploys().reverse(), total: db.getDeploys().length });
});

// ============================================================
// CHAT (User-Admin)
// ============================================================
app.get('/api/chat/user', verifyToken, (req, res) => {
    const messages = db.getChats(req.user.id);
    res.json({ success: true, messages, unreadCount: messages.filter(m => m.sender === 'admin' && !m.readByUser).length });
});

app.post('/api/chat/send', verifyToken, (req, res) => {
    const { message } = req.body;
    if (!message?.trim()) return res.json({ success: false, error: 'Pesan kosong' });
    const chat = db.createChat({ userId: req.user.id, username: req.user.username, message: message.trim(), sender: 'user', readByAdmin: false, readByUser: true });
    io.to('admin_room').emit('new_user_message', { userId: req.user.id, chat });
    res.json({ success: true, chat });
});

app.post('/api/chat/mark-read', verifyToken, (req, res) => {
    db.updateChatMessages(req.user.id, { readByUser: true });
    res.json({ success: true });
});

app.delete('/api/chat/delete', verifyToken, (req, res) => {
    res.json({ success: db.deleteChatMessage(req.body.messageId) });
});

// ============================================================
// ARDUINO (stub)
// ============================================================
app.get('/api/arduino/boards', (req, res) => {
    res.json({ 'Arduino AVR': [{ name: 'Arduino Uno', fqbn: 'arduino:avr:uno' }], 'ESP8266': [{ name: 'NodeMCU', fqbn: 'esp8266:esp8266:nodemcuv2' }], 'ESP32': [{ name: 'ESP32 Dev', fqbn: 'esp32:esp32:esp32' }] });
});
app.get('/api/arduino/status', (req, res) => { res.json({ installed: false }); });
app.post('/api/arduino/compile', (req, res) => { res.json({ success: false, error: 'Arduino compiler not available' }); });
app.post('/api/arduino/install-lib', (req, res) => { res.json({ success: false }); });

// ============================================================
// PAYMENT & RESELLER
// ============================================================
app.get('/api/templates', (req, res) => { res.json({ success: true, templates: [] }); });
app.get('/api/proof/:filename', (req, res) => { res.sendFile(path.join(__dirname, 'uploads/proof', req.params.filename)); });
app.post('/api/payment/submit', verifyToken, proofUpload.single('proof'), (req, res) => {
    if (!req.file) return res.json({ success: false, error: 'Bukti wajib' });
    const payment = db.createPayment({ userId: req.user.id, username: req.user.username, planType: req.body.planType, paymentMethod: req.body.paymentMethod, proofFile: req.file.filename });
    io.to('admin_room').emit('new_payment', { payment });
    res.json({ success: true, paymentId: payment.id });
});
app.post('/api/payment/submit-reseller', verifyToken, proofUpload.single('proof'), (req, res) => {
    if (!req.file) return res.json({ success: false, error: 'Bukti wajib' });
    const payment = db.createPayment({ userId: req.user.id, username: req.user.username, planType: 'reseller', paymentMethod: req.body.paymentMethod, proofFile: req.file.filename, type: 'reseller' });
    res.json({ success: true, paymentId: payment.id });
});
app.get('/api/reseller/dashboard', verifyToken, (req, res) => {
    if (!req.user.isReseller) return res.json({ success: false, error: 'Bukan reseller' });
    res.json({ success: true, dashboard: { totalBuyers: 0, pendingCount: 0, approvedCount: 0 } });
});
app.post('/api/reseller/settings', verifyToken, (req, res) => { if (!req.user.isReseller) return res.json({ success: false, error: 'Bukan reseller' }); res.json({ success: true }); });
app.get('/api/reseller/chats', verifyToken, (req, res) => { if (!req.user.isReseller) return res.json({ success: false, error: 'Bukan reseller' }); res.json({ success: true, users: [] }); });
app.post('/api/reseller/verify-payment', verifyToken, (req, res) => { if (!req.user.isReseller) return res.json({ success: false, error: 'Bukan reseller' }); res.json({ success: true }); });
app.get('/api/reseller/info/:id', (req, res) => {
    const user = db.findUser({ id: req.params.id });
    if (!user || !user.isReseller) return res.json({ success: false, error: 'Reseller tidak ditemukan' });
    res.json({ success: true, reseller: { id: user.id, username: user.username } });
});

// ============================================================
// FALLBACK
// ============================================================
app.get('*', (req, res) => {
    const indexPath = path.join(__dirname, 'public', 'index.html');
    if (fs.existsSync(indexPath)) res.sendFile(indexPath);
    else res.status(404).send('index.html tidak ditemukan di folder public/');
});

// ============================================================
// ENSURE ADMIN
// ============================================================
async function ensureAdminExists() {
    const users = db.getAllUsers();
    const adminExists = users.find(u => u.username === ADMIN_USERNAME);
    if (!adminExists) {
        const hashed = await bcrypt.hash(ADMIN_PASSWORD, 10);
        db.createUser({ id: 'admin-zk4-001', username: ADMIN_USERNAME, email: 'admin@axkabuilder.local', password: hashed, role: 'admin', status: 'active', limit: -1, isAdmin: true, isBuilder: true, isDeveloper: true, isPromax: true, isPro: true, apiKey: 'admin_api_key' });
        console.log('✅ Akun admin dibuat!');
    } else {
        db.updateUser(adminExists.id, { isAdmin: true, isBuilder: true, isDeveloper: true, isPromax: true, isPro: true, role: 'admin', limit: -1 });
    }
}

// ============================================================
// START SERVER
// ============================================================
function scheduleDailyReset() {
    const now = new Date();
    const target = new Date();
    target.setHours(23, 0, 0, 0);
    if (now >= target) target.setDate(target.getDate() + 1);
    setTimeout(() => {
        getAdminStats().then(stats => io.to('admin_room').emit('admin_stats_update', stats));
        scheduleDailyReset();
    }, target - now);
}

server.listen(PORT, async () => {
    await ensureAdminExists();
    scheduleDailyReset();
    console.log(`\n========================================`);
    console.log(`   AXKA BUILDER BACKEND v3.0`);
    console.log(`========================================`);
    console.log(`   Port   : ${PORT}`);
    console.log(`   RT     : Socket.IO aktif`);
    console.log(`   Security: DDoS + BruteForce Protection`);
    console.log(`========================================\n`);
});
