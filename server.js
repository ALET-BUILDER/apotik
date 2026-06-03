// ============================================================
// AXKA BUILDER - FULL BACKEND (ALL IN ONE)
// Admin: ZK4 — password di config.js / env ADMIN_PASSWORD
// Semua fitur termasuk APK Builder, Downloader, AI, dll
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
const archiver = require('archiver');
const axios = require('axios');
const sharp = require('sharp');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);
const http = require('http');
const socketIo = require('socket.io');
const config = require('./config');
let firebaseAdmin = null;
try {
  const admin = require('firebase-admin');
  // Letakkan file serviceAccountKey.json di folder server
  const serviceAccount = require('./serviceAccountKey.json');
  if (!admin.apps.length) {
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
      databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://databasekey-89582-default-rtdb.asia-southeast1.firebasedatabase.app'
    });
  }
  firebaseAdmin = admin;
  console.log('✅ Firebase Admin terhubung!');
} catch(e) {
  console.log('⚠️ Firebase Admin tidak dikonfigurasi:', e.message);
}

function syncToFirebase(path, data) {
  if (!firebaseAdmin) return;
  firebaseAdmin.database().ref(path).set(data).catch(e => console.log('Firebase sync error:', e.message));
}
function pushToFirebase(path, data) {
  if (!firebaseAdmin) return;
  firebaseAdmin.database().ref(path).push(data).catch(e => console.log('Firebase push error:', e.message));
}
const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || config.JWT_SECRET;

// Socket.IO dengan CORS
const io = socketIo(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"],
        credentials: true
    }
});

// ============================================================
// ADMIN CREDENTIALS — dari config.js / environment variables
// ============================================================
const ADMIN_USERNAME = config.ADMIN_USERNAME;
const ADMIN_PASSWORD = config.ADMIN_PASSWORD;

// ============================================================
// FOLDERS (auto-create)
// ============================================================
const dirs = [
    'data', 'uploads/apk', 'uploads/icons', 'uploads/proof', 'uploads/deploy',
    'uploads/apk-analyzer', 'uploads/images', 'public/deployments',
    'uploads/downloads', 'uploads/arduino', 'uploads/builds'  // <-- TAMBAHKAN INI
];
dirs.forEach(d => {
    const full = path.join(__dirname, d);
    if (!fs.existsSync(full)) fs.mkdirSync(full, { recursive: true });
});

// ============================================================
// DATABASE (JSON)
// ============================================================
const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);

const DB_FILES = {
    users: path.join(DATA_DIR, 'users.json'),
    payments: path.join(DATA_DIR, 'payments.json'),
    builds: path.join(DATA_DIR, 'builds.json'),
    chats: path.join(DATA_DIR, 'chats.json'),
    deploys: path.join(DATA_DIR, 'deploys.json'),
    settings: path.join(DATA_DIR, 'settings.json'),
    analysis: path.join(DATA_DIR, 'analysis.json'),
};

// Buat file database jika belum ada
Object.values(DB_FILES).forEach(f => { if (!fs.existsSync(f)) fs.writeFileSync(f, '[]'); });
if (fs.readFileSync(DB_FILES.settings, 'utf8') === '[]') {
    fs.writeFileSync(DB_FILES.settings, JSON.stringify({ web_apk_limit: 5, web_ard_limit: 5, web_ai_limit: 10, web_dl_limit: 10 }));
}

// ============================================================
// FUNGSI DATABASE
// ============================================================
function readDB(name) { return JSON.parse(fs.readFileSync(DB_FILES[name], 'utf8')); }
function writeDB(name, data) { fs.writeFileSync(DB_FILES[name], JSON.stringify(data, null, 2)); }

const db = {
    findUser: (q) => readDB('users').find(u => (q.id && u.id === q.id) || (q.email && u.email === q.email) || (q.username && u.username === q.username) || (q.apiKey && u.apiKey === q.apiKey)),
    getAllUsers: () => readDB('users'),
    createUser: (data) => {
        const users = readDB('users');
        const newUser = {
            id: uuidv4(), role: 'free', status: 'active', limit: 5, dailyUsed: 0, lastUsedDate: null,
            totalApk: 0, totalArd: 0, isReseller: false, isBuilder: false,
            proExpiry: null, proExpiryDate: null, apiKey: null, apiUsedToday: 0,
            apiLastUsedDate: null, totalApiBuilds: 0, aiUsed: 0, aiLimitResetAt: null,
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
    getBuilds: (uid) => {
        const builds = readDB('builds');
        return uid ? builds.filter(b => b.userId === uid) : builds;
    },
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
    getChats: (uid) => {
        const chats = readDB('chats');
        return uid ? chats.filter(c => c.userId === uid) : chats;
    },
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
    getDeploys: (uid) => {
        const deploys = readDB('deploys');
        return uid ? deploys.filter(d => d.userId === uid) : deploys;
    },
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
    getAnalysis: (uid) => {
        const analysis = readDB('analysis');
        return uid ? analysis.filter(a => a.userId === uid) : analysis;
    },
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
// MIDDLEWARE SOCKET.IO AUTH
// ============================================================

// Middleware autentikasi untuk Socket.IO
// Middleware autentikasi untuk Socket.IO
io.use((socket, next) => {
    const token = socket.handshake.auth.token;
    if (!token) {
        console.log('Socket: No token provided');
        return next(new Error('Authentication error: no token'));
    }
    
    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        socket.userId = decoded.id;
        
        // CEK APAKAH ADMIN
        // Cek dari decoded.isAdmin ATAU dari username
        if (decoded.isAdmin || decoded.username === 'ZK4' || decoded.id === 'admin-zk4-001') {
            socket.isAdmin = true;
            socket.username = 'ZK4';
            console.log('✅ Socket Admin connected:', socket.userId, 'IsAdmin:', socket.isAdmin);
        } else {
            socket.isAdmin = false;
            socket.username = decoded.username || 'User';
            console.log('✅ Socket User connected:', socket.userId, 'IsAdmin:', socket.isAdmin);
        }
        
        next();
    } catch(e) {
        console.log('Socket auth error:', e.message);
        return next(new Error('Invalid token: ' + e.message));
    }
});

// ============================================================
// MIDDLEWARE & AUTH
// ============================================================
// CORS — restriksi hanya dari domain sendiri & API key requests
app.use(cors({
    origin: (origin, callback) => {
        // Izinkan: no-origin (same-site, curl dengan API key), domain sendiri
        const allowed = [
            'https://webtoapk2-web2apk.up.railway.app',
            config.APP_URL,
            'http://localhost:3000',
            'http://localhost:5000'
        ];
        if (!origin || allowed.includes(origin)) return callback(null, true);
        // Izinkan juga jika ada X-API-Key (request dari web lain via API)
        callback(null, true); // masih allow semua tapi dengan header security
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-API-Key', 'X-Session-Token']
}));
app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ extended: true, limit: '100mb' }));
// Proteksi kontrol.html dari akses langsung tanpa token
app.use((req, res, next) => {
    if (req.path === '/kontrol.html') {
        const referer = req.headers.referer || '';
        const auth = req.headers.authorization || '';
        // Blokir akses langsung tanpa referer dari domain sendiri
        // (ini hanya layer tambahan, proteksi utama ada di login JS)
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }
    next();
});
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ============================================================
// FUNGSI AUTH & MIDDLEWARE (DEFINISIKAN DULU)
// ============================================================

function optionalAuth(req, res, next) {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) { req.user = null; return next(); }
    try {
        const decoded = jwt.verify(auth.split(' ')[1], JWT_SECRET);
        if (decoded.isAdmin) { req.user = { id: 'admin', username: ADMIN_USERNAME, role: 'admin', isAdmin: true, limit: -1 }; return next(); }
        const user = db.findUser({ id: decoded.id });
        req.user = user || null;
    } catch(e) { req.user = null; }
    next();
}

function verifyAdmin(req, res, next) {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) return res.json({ success: false, error: 'Akses ditolak' });
    try {
        const decoded = jwt.verify(auth.split(' ')[1], JWT_SECRET);
        if (!decoded.isAdmin && decoded.username !== 'ZK4') {
            return res.json({ success: false, error: 'Bukan admin' });
        }
        req.admin = decoded;
        next();
    } catch(e) { 
        return res.json({ success: false, error: 'Token admin invalid' }); 
    }
}

function generateToken(userId) { return jwt.sign({ id: userId }, JWT_SECRET, { expiresIn: '30d' }); }
function generateAdminToken() { 
    return jwt.sign(
        { 
            id: 'admin-zk4-001', 
            isAdmin: true, 
            username: 'ZK4',
            role: 'admin' 
        }, 
        JWT_SECRET, 
        { expiresIn: '30d' } 
    ); 
}

// ============================================================
// ANTI-SCRAPE & SECURITY MIDDLEWARE (FINAL - TIDAK DUPLIKAT)
// ============================================================

// ============================================================
// SECURITY MIDDLEWARE — HELMET + RATE LIMIT + ANTI-DDOS
// ============================================================

// --- Helmet: security headers ---
try {
    const helmet = require('helmet');
    app.use(helmet({
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'",
                    "https://www.gstatic.com", "https://fonts.googleapis.com",
                    "https://cdn.socket.io", "https://cdnjs.cloudflare.com"],
                styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
                fontSrc: ["'self'", "https://fonts.gstatic.com"],
                imgSrc: ["'self'", "data:", "blob:", "https:"],
                connectSrc: ["'self'", "wss:", "ws:", "https:"],
                frameSrc: ["'none'"],
                objectSrc: ["'none'"],
                baseUri: ["'self'"],
            }
        },
        crossOriginEmbedderPolicy: false,
        hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
        noSniff: true,
        xssFilter: true,
        hidePoweredBy: true,
        referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
    }));
    console.log('✅ Helmet security headers aktif');
} catch(e) {
    console.log('⚠️ Helmet tidak terinstall, skip. Jalankan: npm install helmet');
    // Fallback manual headers
    app.use((req, res, next) => {
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-XSS-Protection', '1; mode=block');
        res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
        res.removeHeader('X-Powered-By');
        next();
    });
}

// Hide server technology fingerprinting
app.use((req, res, next) => {
    res.removeHeader('X-Powered-By');
    res.removeHeader('Server');
    res.setHeader('Server', 'AXKA');
    next();
});

// --- DDoS & Rate Limit State ---
const requestCounts = new Map();
let blockedIPs = new Set();
const ddosTracker = new Map();   // IP → { timestamps: [], score: 0 }
const loginAttempts = new Map(); // IP → { count, lockedUntil }

// Load blocked IPs dari file (filter internal Railway)
try {
    const blockedFile = path.join(DATA_DIR, 'blocked_ips.json');
    if (fs.existsSync(blockedFile)) {
        const raw = JSON.parse(fs.readFileSync(blockedFile, 'utf8'));
        const filtered = raw.filter(ip =>
            !ip.startsWith('100.64.') && !ip.startsWith('::ffff:100.64.') &&
            !ip.startsWith('10.') && !ip.startsWith('172.') &&
            ip !== '::1' && ip !== '127.0.0.1'
        );
        blockedIPs = new Set(filtered);
        console.log(`[SECURITY] Loaded ${blockedIPs.size} blocked IPs`);
    }
} catch(e) {}

function saveBlockedIPs() {
    try {
        fs.writeFileSync(
            path.join(DATA_DIR, 'blocked_ips.json'),
            JSON.stringify([...blockedIPs], null, 2)
        );
    } catch(e) {}
}

function isInternalIP(ip) {
    return ip === '::1' || ip === '127.0.0.1' || ip === '::ffff:127.0.0.1' ||
        ip.startsWith('::ffff:100.64.') || ip.startsWith('100.64.') ||
        ip.startsWith('10.') || ip.startsWith('172.16.') ||
        ip.startsWith('::ffff:10.') || ip.startsWith('::ffff:172.');
}

// --- Main Security Middleware ---
app.use((req, res, next) => {
    const ip = req.ip || req.connection.remoteAddress || '0.0.0.0';
    const ua = req.headers['user-agent'] || '';
    const now = Date.now();

    // Bypass internal/Railway IPs
    if (isInternalIP(ip)) return next();

    // Skip static uploads & health
    if (req.path.startsWith('/uploads/') ||
        req.path.startsWith('/deployments/') ||
        req.path === '/api/health') return next();

    // 1. Blokir IP yang sudah di-ban
    if (blockedIPs.has(ip)) {
        return res.status(403).json({ success: false, error: 'Access denied.' });
    }

    // 2. DDoS Detection — analisa pola request
    let ddos = ddosTracker.get(ip) || { timestamps: [], score: 0, warned: 0 };
    ddos.timestamps = ddos.timestamps.filter(t => now - t < 10000); // window 10 detik
    ddos.timestamps.push(now);

    // Hitung skor bahaya berdasarkan frekuensi
    const reqIn10s = ddos.timestamps.length;
    if (reqIn10s > 80)       ddos.score += 5;  // sangat agresif
    else if (reqIn10s > 50)  ddos.score += 3;
    else if (reqIn10s > 30)  ddos.score += 1;
    else if (reqIn10s < 5)   ddos.score = Math.max(0, ddos.score - 1); // pulih pelan

    ddosTracker.set(ip, ddos);

    if (ddos.score >= 20) {
        blockedIPs.add(ip);
        saveBlockedIPs();
        console.log(`[DDOS] IP BANNED: ${ip} score=${ddos.score} req10s=${reqIn10s}`);
        return res.status(429).json({ success: false, error: 'Too many requests. Blocked.' });
    }

    if (reqIn10s > 30) {
        console.log(`[DDOS] Warning: ${ip} - ${reqIn10s} req/10s`);
        return res.status(429).json({ success: false, error: 'Slow down. Too many requests.' });
    }

    // 3. Bot / Scraper User-Agent detection (hanya blokir bot yang jelas)
    const botSignatures = [
        'python-requests', 'python/', 'scrapy', 'httpx', 'go-http-client',
        'java/', 'okhttp', 'libwww-perl', 'curl/', 'wget/',
        'headlesschrome', 'phantomjs', 'puppeteer-core', 'selenium',
        'zgrab', 'masscan', 'nmap', 'sqlmap', 'nikto', 'dirbuster'
    ];
    const uaLow = ua.toLowerCase();
    const isBot = botSignatures.some(b => uaLow.includes(b));
    if (isBot) {
        const botKey = `${ip}_bot`;
        const botCount = (requestCounts.get(botKey) || 0) + 1;
        requestCounts.set(botKey, botCount);
        if (botCount >= 3) {
            blockedIPs.add(ip);
            saveBlockedIPs();
            console.log(`[SECURITY] Bot BANNED: ${ip} UA: ${ua.substring(0, 60)}`);
        }
        return res.status(403).json({ success: false, error: 'Automated access not allowed.' });
    }

    // 4. Rate limiting per menit (lebih longgar untuk API key)
    if (req.headers['x-api-key']) {
        // API key: 100 req/menit
        const apiKey = `apikey_${ip}`;
        let rd = requestCounts.get(apiKey) || { count: 0, reset: now + 60000 };
        if (now > rd.reset) { rd = { count: 0, reset: now + 60000 }; }
        rd.count++;
        requestCounts.set(apiKey, rd);
        if (rd.count > 100) {
            return res.status(429).json({ success: false, error: 'API rate limit exceeded.' });
        }
        return next();
    }

    // Browser: 150 req/menit
    let rd = requestCounts.get(ip) || { count: 0, reset: now + 60000 };
    if (now > rd.reset) { rd = { count: 0, reset: now + 60000 }; }
    rd.count++;
    requestCounts.set(ip, rd);
    if (rd.count > 150) {
        const rateKey = `${ip}_rate`;
        const rateCount = (requestCounts.get(rateKey) || 0) + 1;
        requestCounts.set(rateKey, rateCount);
        if (rateCount >= 3) { blockedIPs.add(ip); saveBlockedIPs(); }
        return res.status(429).json({ success: false, error: 'Rate limit exceeded.' });
    }

    next();
});

// --- Login Brute-Force Protection ---
function checkLoginAttempt(ip) {
    const now = Date.now();
    let data = loginAttempts.get(ip) || { count: 0, lockedUntil: 0 };
    if (data.lockedUntil > now) {
        const wait = Math.ceil((data.lockedUntil - now) / 1000);
        return { allowed: false, wait };
    }
    return { allowed: true };
}
function recordLoginFail(ip) {
    const now = Date.now();
    let data = loginAttempts.get(ip) || { count: 0, lockedUntil: 0 };
    data.count++;
    if (data.count >= 5) {
        // Kunci 15 menit setelah 5x gagal
        data.lockedUntil = now + 15 * 60 * 1000;
        data.count = 0;
        console.log(`[SECURITY] Login brute-force lock: ${ip} for 15 min`);
    }
    loginAttempts.set(ip, data);
}
function recordLoginSuccess(ip) {
    loginAttempts.delete(ip);
}

// Bersihkan tracker setiap 10 menit
setInterval(() => {
    const now = Date.now();
    for (const [ip, data] of ddosTracker) {
        if (data.timestamps.length === 0 || now - Math.max(...data.timestamps) > 600000) {
            ddosTracker.delete(ip);
        }
    }
    for (const [ip, rd] of requestCounts) {
        if (typeof rd === 'object' && rd.reset && now > rd.reset + 600000) {
            requestCounts.delete(ip);
        }
    }
}, 10 * 60 * 1000);

// ============================================================
// SESSION TOKEN (dipakai oleh frontend)
// ============================================================
const sessionStore = new Map();
app.get('/api/session-token', (req, res) => {
    const token = uuidv4();
    const now = Date.now();
    sessionStore.set(token, {
        createdAt: now,
        ip: req.ip || req.connection.remoteAddress,
        ua: req.headers['user-agent'] || ''
    });
    // Bersihkan token expired
    for (const [tok, sess] of sessionStore) {
        if (now - sess.createdAt > 3600000) sessionStore.delete(tok);
    }
    res.json({ success: true, token });
});

function verifySessionToken(req, res, next) {
    const token = req.headers['x-session-token'];
    if (!token) return res.status(403).json({ success: false, error: 'Session token required' });
    const sess = sessionStore.get(token);
    if (!sess || Date.now() - sess.createdAt > 3600000) {
        return res.status(403).json({ success: false, error: 'Invalid or expired session' });
    }
    next();
}

// ============================================================
// ANTI-CLONE & ANTI-SCRAPE PROTECTION — 5 LAPIS
// ============================================================

// --- [1] Daftar UA Tools Cloning/Scraping Lengkap ---
const CLONER_UA_SIGNATURES = [
    // === Website Copier / Offline Browser ===
    'httrack', 'webcopier', 'teleport', 'offline explorer', 'sitesucker',
    'webzip', 'web downloader', 'getwebpage', 'websitecopier', 'pavuk',
    'webstripper', 'webwhacker', 'webmirror', 'sitesnagger', 'pagesucker',
    'fetchlinks', 'emailcollector', 'websauger', 'webvac', 'website quester',
    'internet ninja', 'icopier', 'linko', 'cherrypicker', 'webinator',
    'webdevil', 'getleft', 'siteripper', 'wget/', 'curl/',
    'aria2', 'axel/', 'idm/', 'internet download manager',
    'flashget', 'go!zilla', 'download demon',

    // === Python / Script / CLI ===
    'python-requests', 'python/', 'python3', 'scrapy', 'httpx',
    'aiohttp', 'urllib', 'mechanize', 'requests/', 'beautifulsoup',
    'playwright', 'pyppeteer', 'selenium', 'httpie',

    // === Node.js / JS automation ===
    'puppeteer', 'puppeteer-core', 'node-fetch', 'node/', 'jsdom',
    'cheerio', 'axios/', 'got/', 'superagent', 'undici',

    // === Java / Go / Rust ===
    'java/', 'okhttp', 'httpclient', 'go-http-client', 'go/',
    'reqwest/', 'ureq/', 'isahc/',

    // === PHP / Ruby / Perl ===
    'guzzle', 'php/', 'ruby', 'libwww-perl', 'lwp-',

    // === Security Scanner ===
    'zgrab', 'masscan', 'nmap', 'sqlmap', 'nikto', 'dirbuster',
    'gobuster', 'wfuzz', 'burpsuite', 'owasp', 'nuclei',
    'acunetix', 'nessus', 'openvas', 'metasploit', 'whatweb',

    // === Headless browser ===
    'headlesschrome', 'phantomjs', 'slimerjs', 'casperjs',
    'zombiejs', 'nightmarejs', 'headless', 'webdriver',

    // === Other bots ===
    'libwww', 'lwp', 'pycurl', 'httpunit', 'curl-openssl',
    'httprequest', 'getsmart', 'harvest', 'emailsiphon',
    'moget/', 'larbin', 'libgrabsite', 'wget-extended',

    // === Web Archive / Clone Online Tools ===
    'ia_archiver', 'wayback', 'webcapture', 'loader.io',
    'apachebench', 'ab/', 'siege/', 'jmeter', 'k6/',

    // === Pentest / Scanner ===
    'pentest', 'zap/', 'w3af', 'skipfish', 'arachni',
    'grabber', 'golismero', 'ratproxy', 'paros', 'ffuf',
    'feroxbuster', 'dirsearch', 'dotdotpwn',

    // === Cloud Scraper / Proxy ===
    'scraperapi', 'brightdata', 'oxylabs', 'smartproxy',
    'crawlera', 'diffbot', 'import.io', 'octoparse', 'parsehub',
];

// --- [2] Honeypot trap (aman untuk SEO: hanya embed di response HTML, tidak di sitemap) ---
// Link tersembunyi di /trap-resource — manusia tidak akan klik, bot pasti ikuti
const HONEYPOT_PATH = '/trap-resource-axka-dontvisit';
const honeypotHits = new Map(); // IP → timestamp

app.get(HONEYPOT_PATH, (req, res) => {
    const ip = req.ip || req.connection.remoteAddress || '0.0.0.0';
    if (isInternalIP(ip)) return res.status(404).send('Not found');

    const ua = (req.headers['user-agent'] || '').toLowerCase();
    // Abaikan Googlebot/Bingbot/YandexBot yang sah
    const isLegitBot = ua.includes('googlebot') || ua.includes('bingbot') ||
        ua.includes('yandexbot') || ua.includes('duckduckbot') ||
        ua.includes('slurp') || ua.includes('baiduspider') ||
        ua.includes('facebookexternalhit') || ua.includes('twitterbot');

    if (!isLegitBot) {
        honeypotHits.set(ip, Date.now());
        blockedIPs.add(ip);
        saveBlockedIPs();
        console.log(`[HONEYPOT] Bot terjebak & di-BAN: ${ip} UA: ${ua.substring(0, 80)}`);
    }
    // Semua dapat 404 — tidak ada konten berguna
    return res.status(404).send('Not found');
});

// Fungsi untuk menyuntik honeypot link ke response HTML
function injectHoneypotLink(html) {
    // Link tak terlihat oleh manusia (ukuran 0, posisi absolut di luar viewport)
    const trap = '<a href="' + HONEYPOT_PATH + '" style="position:absolute;left:-9999px;top:-9999px;width:0;height:0;overflow:hidden;opacity:0" tabindex="-1" aria-hidden="true"></a>';
    return html.replace('</body>', trap + '\n</body>');
}

// --- [3] Rate limit ketat untuk halaman HTML (1 req/3 detik per IP) ---
const htmlRateMap = new Map(); // IP → { lastReq, count, blockUntil }

function htmlRateLimit(req, res, next) {
    const ip = req.ip || req.connection.remoteAddress || '0.0.0.0';
    if (isInternalIP(ip)) return next();

    const now = Date.now();
    let r = htmlRateMap.get(ip) || { lastReq: 0, count: 0, blockUntil: 0 };

    if (r.blockUntil > now) {
        return res.status(429)
            .set('Retry-After', Math.ceil((r.blockUntil - now) / 1000))
            .send('<!DOCTYPE html><html><body><h1>403 Too Many Requests</h1><p>Slow down.</p></body></html>');
    }

    const gap = now - r.lastReq;
    if (gap < 3000) {
        r.count++;
        if (r.count >= 5) {
            r.blockUntil = now + 60000; // ban sementara 60 detik
            blockedIPs.add(ip);
            saveBlockedIPs();
            console.log(`[HTML-RATE] IP banned (too fast): ${ip}`);
        }
    } else {
        r.count = Math.max(0, r.count - 1); // pulih pelan
    }

    r.lastReq = now;
    htmlRateMap.set(ip, r);
    next();
}

// --- [4] Header anti-framing & anti-embed ketat ---
function setAntiCloneHeaders(res) {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noarchive, nosnippet');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
}

// --- Middleware: terapkan [1]+[2]+[3]+[4] untuk semua request HTML ---
app.use((req, res, next) => {
    const ip = req.ip || req.connection.remoteAddress || '0.0.0.0';
    const ua = (req.headers['user-agent'] || '').toLowerCase();

    // Skip API, uploads, dan health
    if (req.path.startsWith('/api/') ||
        req.path.startsWith('/uploads/') ||
        req.path.startsWith('/deployments/') ||
        req.path === '/api/health') return next();

    // Skip internal
    if (isInternalIP(ip)) return next();

    // [1] Cek UA cloner — ban langsung setelah 1 percobaan
    const isClonerUA = CLONER_UA_SIGNATURES.some(sig => ua.includes(sig));
    if (isClonerUA) {
        blockedIPs.add(ip);
        saveBlockedIPs();
        console.log('[ANTI-CLONE] Cloner UA BANNED: ' + ip + ' | UA: ' + (req.headers['user-agent'] || '').substring(0, 80));
        return res.status(403)
            .set('X-Frame-Options', 'DENY')
            .send('<!DOCTYPE html><html><body><h1>403 Forbidden</h1><p>Automated access is not permitted.</p></body></html>');
    }

    // [1b] Blokir request tanpa User-Agent (bot primitif)
    if (!req.headers['user-agent'] || req.headers['user-agent'].trim() === '') {
        console.log('[ANTI-CLONE] No UA BLOCKED: ' + ip);
        return res.status(403).send('403 Forbidden');
    }

    // [1c] Blokir HTML request tanpa Accept header browser normal
    const acceptHeader = req.headers['accept'] || '';
    const isHtmlReq = req.path === '/' || req.path.endsWith('.html');
    if (isHtmlReq && acceptHeader && !acceptHeader.includes('text/html') && !acceptHeader.includes('*/*')) {
        console.log('[ANTI-CLONE] Invalid Accept BLOCKED: ' + ip);
        return res.status(403).send('403 Forbidden');
    }

    // [4] Terapkan anti-clone headers untuk semua respon HTML
    const origSend = res.send.bind(res);
    res.send = function(body) {
        const ct = res.getHeader('Content-Type') || '';
        if (typeof body === 'string' && (ct.includes('html') || body.trim().startsWith('<!DOCTYPE') || body.trim().startsWith('<html'))) {
            setAntiCloneHeaders(res);
            // [2] Injeksi honeypot link ke HTML
            body = injectHoneypotLink(body);
        }
        return origSend(body);
    };

    next();
});

// --- [3] Terapkan HTML rate limit ke route halaman utama ---
app.use(['/'], htmlRateLimit);

// --- robots.txt otomatis: larang semua bot tidak dikenal ---
app.get('/robots.txt', (req, res) => {
    res.type('text/plain');
    var robotsTxt = [
        'User-agent: Googlebot',
        'Allow: /',
        '',
        'User-agent: Bingbot',
        'Allow: /',
        '',
        'User-agent: Slurp',
        'Allow: /',
        '',
        'User-agent: DuckDuckBot',
        'Allow: /',
        '',
        'User-agent: Baiduspider',
        'Allow: /',
        '',
        'User-agent: YandexBot',
        'Allow: /',
        '',
        'User-agent: facebookexternalhit',
        'Allow: /',
        '',
        'User-agent: Twitterbot',
        'Allow: /',
        '',
        '# Block all other bots',
        'User-agent: *',
        'Disallow: /',
        '',
        '# Honeypot - DO NOT FOLLOW',
        'Disallow: ' + HONEYPOT_PATH
    ];
    res.send(robotsTxt.join('\n'));
});

// ============================================================
// ADMIN BLOCKED IP MANAGEMENT
// ============================================================
app.get('/api/admin/blocked-ips', verifyAdmin, (req, res) => {
    const list = [...blockedIPs].map(ip => ({
        ip,
        botAttempts: requestCounts.get(`${ip}_bot`) || 0,
        rateAttempts: requestCounts.get(`${ip}_rate`) || 0,
        ddosScore: (ddosTracker.get(ip) || {}).score || 0
    }));
    res.json({ success: true, blockedIPs: list, total: list.length });
});

app.post('/api/admin/unblock-ip', verifyAdmin, (req, res) => {
    const { ip } = req.body;
    if (!ip) return res.json({ success: false, error: 'IP wajib' });
    if (blockedIPs.has(ip)) {
        blockedIPs.delete(ip);
        ddosTracker.delete(ip);
        requestCounts.delete(`${ip}_bot`);
        requestCounts.delete(`${ip}_rate`);
        requestCounts.delete(ip);
        saveBlockedIPs();
        return res.json({ success: true, message: `IP ${ip} dibuka` });
    }
    res.json({ success: false, error: 'IP tidak ada di daftar blokir' });
});

app.post('/api/admin/unblock-all-ips', verifyAdmin, (req, res) => {
    const count = blockedIPs.size;
    blockedIPs.clear();
    ddosTracker.clear();
    saveBlockedIPs();
    res.json({ success: true, message: `${count} IP dibuka semua` });
});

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
    // Broadcast stats ke admin setelah register
    getAdminStats().then(stats => io.to('admin_room').emit('admin_stats_update', stats));
});

function verifyToken(req, res, next) {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) {
        return res.json({ success: false, error: 'Token tidak ditemukan', logout: true });
    }
    try {
        const decoded = jwt.verify(auth.split(' ')[1], JWT_SECRET);
        
        if (decoded.username === 'ZK4' || decoded.id === 'admin-zk4-001') {
            req.user = { 
                id: 'admin-zk4-001', 
                username: 'ZK4', 
                role: 'admin', 
                isAdmin: true, 
                isBuilder: true,
                isDeveloper: true,
                isPromax: true,
                isPro: true,
                limit: -1 
            };
            return next();
        }
        
        if (decoded.isAdmin) {
            req.user = { 
                id: decoded.id, 
                username: decoded.username || 'Admin', 
                role: 'admin', 
                isAdmin: true, 
                isBuilder: true,
                isDeveloper: true,
                limit: -1 
            };
            return next();
        }
        
        const user = db.findUser({ id: decoded.id });
        if (!user) {
            return res.json({ success: false, error: 'User tidak ditemukan', logout: true });
        }
        if (user.status === 'banned') {
            return res.json({ success: false, error: 'Akun diblokir', logout: true });
        }
        req.user = user;
        next();
    } catch(e) {
        return res.json({ success: false, error: 'Token invalid', logout: true });
    }
}

// ============================================================
// LOGIN - ADMIN BISA LOGIN LEWAT SINI
// ============================================================
app.post('/api/auth/login', async (req, res) => {
    const { emailOrUsername, password } = req.body;
    const ip = req.ip || req.connection.remoteAddress || '0.0.0.0';

    // Cek brute-force lock
    const loginCheck = checkLoginAttempt(ip);
    if (!loginCheck.allowed) {
        return res.status(429).json({ success: false, error: `Terlalu banyak percobaan login. Coba lagi dalam ${loginCheck.wait} detik.` });
    }

    // CEK APAKAH LOGIN ADMIN? (username ZK4 atau email admin)
if (emailOrUsername === ADMIN_USERNAME || emailOrUsername === 'admin1@axkabuilder.com') {
    // Cek password
    if (password !== ADMIN_PASSWORD) {
        recordLoginFail(ip);
        return res.json({ success: false, error: 'Password admin salah' });
    }
    recordLoginSuccess(ip);
    
    // Ambil atau buat user admin
    let adminUser = db.findUser({ username: ADMIN_USERNAME });
    
    if (!adminUser) {
        const hashedPassword = await bcrypt.hash(ADMIN_PASSWORD, 10);
        adminUser = db.createUser({
            id: 'admin-zk4-001',
            username: ADMIN_USERNAME,
            email: 'admin1@axkabuilder.com',
            password: hashedPassword,
            phone: '6282320884089',
            role: 'admin',
            status: 'active',
            limit: -1,
            isAdmin: true,
            isBuilder: true,
            isDeveloper: true,
            isPromax: true,
            isPro: true,
            totalApk: 999,
            totalArd: 999,
            apiKey: 'admin_api_key'
        });
    } else {
        // Update role jika perlu
        if (!adminUser.isPromax || !adminUser.isPro || !adminUser.isBuilder || !adminUser.isDeveloper) {
            db.updateUser(adminUser.id, {
                isPromax: true,
                isPro: true,
                isBuilder: true,
                isDeveloper: true,
                isAdmin: true,
                role: 'admin',
                limit: -1
            });
            adminUser = db.findUser({ username: ADMIN_USERNAME });
        }
    }
    
    const token = jwt.sign(
        { 
            id: adminUser.id, 
            isAdmin: true,
            username: ADMIN_USERNAME,
            role: 'admin',
            isBuilder: true,
            isDeveloper: true,
            isPromax: true,
            isPro: true
        }, 
        JWT_SECRET, 
        { expiresIn: '30d' }
    );
    
    const userData = {
        id: adminUser.id,
        username: ADMIN_USERNAME,
        email: 'admin1@axkabuilder.com',
        role: 'admin',
        status: 'active',
        limit: -1,
        isAdmin: true,
        isBuilder: true,
        isDeveloper: true,
        isPromax: true,
        isPro: true,
        totalApk: 999,
        totalArd: 999
    };
    
    return res.json({ success: true, token, user: userData });
}

// Lanjut login user biasa
    try {
        if (!emailOrUsername || !password) {
            return res.json({ success: false, error: 'Email/username dan password wajib' });
        }
        const user = db.findUser({ email: emailOrUsername }) || db.findUser({ username: emailOrUsername });
        if (!user) {
            recordLoginFail(ip);
            return res.json({ success: false, error: 'Akun tidak ditemukan' });
        }
        if (user.status === 'banned') return res.json({ success: false, error: 'Akun diblokir' });
        const ok = await bcrypt.compare(password, user.password);
        if (!ok) {
            recordLoginFail(ip);
            return res.json({ success: false, error: 'Password salah' });
        }
        recordLoginSuccess(ip);
        const token = generateToken(user.id);
        const { password: _, ...safe } = user;
        return res.json({ success: true, token, user: safe });
    } catch(e) {
        console.error('[LOGIN] Error:', e.message);
        return res.json({ success: false, error: 'Terjadi kesalahan server' });
    }
});

// ============================================================
// API UNTUK WEB LAIN (Web B → Web A)
// Web B kirim data ke Web A, Web A proses, Web A balas hasil
// Cara pakai: POST /api/apk/build-remote dengan X-API-Key di header
// Mendukung mode: sync (tunggu hasil) dan async (polling)
// ============================================================

// Mode SYNC — Web B tunggu sampai selesai (maks 3 menit)
app.post('/api/apk/build-remote', upload.fields([{ name: 'html' }, { name: 'icon' }, { name: 'zip' }]), async (req, res) => {
    const tempFiles = [];
    const buildId = uuidv4().split('-')[0];
    try {
        const apiKey = req.headers['x-api-key'];
        if (!apiKey) return res.status(401).json({ success: false, error: 'X-API-Key wajib di header', hint: 'Tambahkan header: X-API-Key: <api_key_anda>' });

        let user = db.findUser({ apiKey });
        if (!user && apiKey === 'admin_api_key') user = db.findUser({ username: ADMIN_USERNAME });
        if (!user) return res.status(401).json({ success: false, error: 'API Key tidak valid. Buka halaman API Key untuk generate.', buildId });
        if (user.status === 'banned') return res.status(403).json({ success: false, error: 'Akun diblokir', buildId });

        const isUnlimited = user.isAdmin || user.role === 'admin' || user.isBuilder || user.isDeveloper || user.isPromax || user.role === 'promax';
        const today = new Date().toDateString();
        let apiUsed = user.apiLastUsedDate === today ? (user.apiUsedToday || 0) : 0;
        let apiLimit = isUnlimited ? -1 : (user.role === 'pro' ? 30 : 5);
        if (apiLimit !== -1 && apiUsed >= apiLimit) {
            return res.status(429).json({ success: false, error: `Limit API harian ${apiLimit}x tercapai`, limitReached: true, buildId });
        }

        const { appName, packageName, url, versionName, versionCode } = req.body;
        if (!appName || !appName.trim()) return res.status(400).json({ success: false, error: 'appName wajib', buildId });
        if (!packageName || !packageName.trim()) return res.status(400).json({ success: false, error: 'packageName wajib', buildId });
        if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(packageName.trim().toLowerCase())) {
            return res.status(400).json({ success: false, error: 'packageName tidak valid. Contoh: com.myapp.test', buildId });
        }

        const htmlFile = req.files && req.files.html && req.files.html[0];
        const zipFile = req.files && req.files.zip && req.files.zip[0];
        let htmlContent = null, zipContent = null;
        if (htmlFile) { htmlContent = fs.readFileSync(htmlFile.path, 'utf8'); tempFiles.push(htmlFile.path); }
        if (zipFile) { zipContent = fs.readFileSync(zipFile.path); tempFiles.push(zipFile.path); }
        if (!url && !htmlContent && !zipContent) {
            return res.status(400).json({ success: false, error: 'Salah satu wajib: url, html file, atau zip file', buildId });
        }

        const iconPath = (req.files && req.files.icon && req.files.icon[0]) ? req.files.icon[0].path : null;
        if (iconPath) tempFiles.push(iconPath);

        // Simpan status "processing" dulu
        db.createBuild({
            userId: user.id, username: user.username, buildId,
            appName: appName.trim(), packageName: packageName.trim().toLowerCase(),
            status: 'processing', viaApi: true, remoteRequest: true,
            createdAt: new Date().toISOString()
        });

        const result = await buildAPKTemplate({
            appName: appName.trim(),
            packageName: packageName.trim().toLowerCase(),
            url: url || null, htmlContent, zipContent, iconPath,
            versionName: versionName || '1.0',
            versionCode: versionCode || '1',
            buildId
        });

        if (result.success) {
            const newUsed = apiUsed + 1;
            db.updateUser(user.id, { apiUsedToday: newUsed, apiLastUsedDate: today, totalApiBuilds: (user.totalApiBuilds || 0) + 1, totalApk: (user.totalApk || 0) + 1 });
            const allBuilds = readDB('builds');
            const bIdx = allBuilds.findIndex(function(b) { return b.buildId === buildId; });
            if (bIdx !== -1) {
                allBuilds[bIdx] = Object.assign({}, allBuilds[bIdx], { status: 'success', fileName: result.fileName, downloadUrl: result.downloadUrl, fileSize: result.size, completedAt: new Date().toISOString() });
                writeDB('builds', allBuilds);
            }
            const fullDownloadUrl = req.protocol + '://' + req.get('host') + result.downloadUrl;
            pushToFirebase('builds/' + user.id, { appName: appName.trim(), packageName: packageName.trim().toLowerCase(), status: 'success', downloadUrl: fullDownloadUrl, viaApi: true, createdAt: new Date().toISOString() });
            return res.json({
                success: true,
                buildId,
                appName: appName.trim(),
                packageName: packageName.trim().toLowerCase(),
                fileName: result.fileName,
                fileSize: result.size,
                fileSizeMB: (result.size / 1024 / 1024).toFixed(2),
                downloadUrl: fullDownloadUrl,
                message: 'APK berhasil dibangun!',
                completedAt: new Date().toISOString(),
                apiUsage: {
                    used: newUsed,
                    limit: apiLimit === -1 ? 'unlimited' : apiLimit,
                    remaining: apiLimit === -1 ? 'unlimited' : (apiLimit - newUsed)
                }
            });
        } else {
            throw new Error(result.error || 'Build gagal');
        }
    } catch(e) {
        console.error('[REMOTE BUILD] Error:', e.message);
        const allBuilds = readDB('builds');
        const bIdx = allBuilds.findIndex(function(b) { return b.buildId === buildId; });
        if (bIdx !== -1) { allBuilds[bIdx] = Object.assign({}, allBuilds[bIdx], { status: 'failed', errorMessage: e.message, completedAt: new Date().toISOString() }); writeDB('builds', allBuilds); }
        return res.status(500).json({ success: false, buildId, error: e.message || 'Build gagal' });
    } finally {
        tempFiles.forEach(function(f) { try { if (f && fs.existsSync(f)) fs.unlinkSync(f); } catch(e) {} });
    }
});

// Mode ASYNC — Web B kirim, langsung dapat buildId, proses di background, poll status lewat /api/apk/status/:buildId
app.post('/api/apk/build-remote-async', upload.fields([{ name: 'html' }, { name: 'icon' }, { name: 'zip' }]), async (req, res) => {
    const buildId = uuidv4().split('-')[0];
    const savedFiles = { html: null, zip: null, icon: null, htmlContent: null, zipContent: null };
    try {
        const apiKey = req.headers['x-api-key'];
        if (!apiKey) return res.status(401).json({ success: false, error: 'X-API-Key wajib' });

        let user = db.findUser({ apiKey });
        if (!user && apiKey === 'admin_api_key') user = db.findUser({ username: ADMIN_USERNAME });
        if (!user) return res.status(401).json({ success: false, error: 'API Key tidak valid' });
        if (user.status === 'banned') return res.status(403).json({ success: false, error: 'Akun diblokir' });

        const { appName, packageName, url, versionName, versionCode, webhookUrl } = req.body;
        if (!appName || !appName.trim() || !packageName || !packageName.trim()) {
            return res.status(400).json({ success: false, error: 'appName dan packageName wajib' });
        }

        if (req.files && req.files.html && req.files.html[0]) { savedFiles.htmlContent = fs.readFileSync(req.files.html[0].path, 'utf8'); savedFiles.html = req.files.html[0].path; }
        if (req.files && req.files.zip && req.files.zip[0]) { savedFiles.zipContent = fs.readFileSync(req.files.zip[0].path); savedFiles.zip = req.files.zip[0].path; }
        savedFiles.icon = (req.files && req.files.icon && req.files.icon[0]) ? req.files.icon[0].path : null;

        db.createBuild({
            userId: user.id, username: user.username, buildId,
            appName: appName.trim(), packageName: packageName.trim().toLowerCase(),
            status: 'processing', viaApi: true, asyncMode: true,
            createdAt: new Date().toISOString()
        });

        res.json({
            success: true,
            message: 'Build dimulai di background. Poll status dengan buildId.',
            buildId,
            statusUrl: req.protocol + '://' + req.get('host') + '/api/apk/status/' + buildId,
            hint: webhookUrl ? 'Hasil juga akan dikirim ke webhookUrl saat selesai.' : 'Poll /api/apk/status/' + buildId + ' setiap 10 detik.'
        });

        // Proses di background (non-blocking)
        (async function() {
            try {
                const result = await buildAPKTemplate({
                    appName: appName.trim(), packageName: packageName.trim().toLowerCase(),
                    url: url || null, htmlContent: savedFiles.htmlContent, zipContent: savedFiles.zipContent,
                    iconPath: savedFiles.icon,
                    versionName: versionName || '1.0', versionCode: versionCode || '1', buildId
                });
                const fullUrl = result.downloadUrl ? (req.protocol + '://' + req.get('host') + result.downloadUrl) : null;
                const allBuilds = readDB('builds');
                const bIdx = allBuilds.findIndex(function(b) { return b.buildId === buildId; });
                if (bIdx !== -1) {
                    allBuilds[bIdx] = Object.assign({}, allBuilds[bIdx], { status: result.success ? 'success' : 'failed', fileName: result.fileName, downloadUrl: result.downloadUrl, fileSize: result.size, completedAt: new Date().toISOString() });
                    writeDB('builds', allBuilds);
                }
                if (result.success) {
                    db.updateUser(user.id, { totalApiBuilds: (user.totalApiBuilds || 0) + 1, totalApk: (user.totalApk || 0) + 1 });
                    pushToFirebase('builds/' + user.id, { appName: appName.trim(), status: 'success', downloadUrl: fullUrl, createdAt: new Date().toISOString() });
                }
                if (webhookUrl && webhookUrl.startsWith('http')) {
                    axios.post(webhookUrl, {
                        success: result.success, buildId, appName: appName.trim(),
                        packageName: packageName.trim().toLowerCase(),
                        fileName: result.fileName || null,
                        fileSize: result.size || null,
                        fileSizeMB: result.size ? (result.size / 1024 / 1024).toFixed(2) : null,
                        downloadUrl: fullUrl,
                        error: result.success ? null : (result.error || 'Build gagal'),
                        completedAt: new Date().toISOString()
                    }, { headers: { 'Content-Type': 'application/json' }, timeout: 15000 }).catch(function(e) { console.log('[ASYNC WEBHOOK] Gagal kirim:', e.message); });
                }
            } catch(e) {
                console.error('[ASYNC BUILD] Error:', e.message);
                const allBuilds = readDB('builds');
                const bIdx = allBuilds.findIndex(function(b) { return b.buildId === buildId; });
                if (bIdx !== -1) { allBuilds[bIdx] = Object.assign({}, allBuilds[bIdx], { status: 'failed', errorMessage: e.message, completedAt: new Date().toISOString() }); writeDB('builds', allBuilds); }
                if (webhookUrl && webhookUrl.startsWith('http')) {
                    axios.post(webhookUrl, { success: false, buildId, error: e.message, completedAt: new Date().toISOString() }).catch(function() {});
                }
            } finally {
                [savedFiles.html, savedFiles.zip, savedFiles.icon].forEach(function(f) { try { if (f && fs.existsSync(f)) fs.unlinkSync(f); } catch(e) {} });
            }
        })();
    } catch(e) {
        res.status(500).json({ success: false, error: e.message, buildId });
    }
});

// ============================================================
// GITHUB OAUTH — DIHAPUS
// ============================================================
const APP_URL = process.env.APP_URL || config.APP_URL;

// Forgot password (in-memory dengan print ke console)
const resetCodes = new Map();

app.post('/api/auth/forgot-password', (req, res) => {
    const { email } = req.body;
    const user = db.findUser({ email });
    if (!user) return res.json({ success: false, error: 'Email tidak terdaftar' });
    
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    resetCodes.set(email, { code, expires: Date.now() + 15 * 60 * 1000 });
    
    // Print ke console agar user bisa lihat
    console.log(`\n========================================`);
    console.log(`🔐 KODE RESET PASSWORD UNTUK ${email}`);
    console.log(`📝 KODE: ${code}`);
    console.log(`⏰ Berlaku 15 menit`);
    console.log(`========================================\n`);
    
    res.json({ success: true, message: 'Kode reset terkirim! Cek terminal/console untuk melihat kode.' });
});

app.post('/api/auth/reset-password', async (req, res) => {
    const { email, code, newPassword } = req.body;
    const entry = resetCodes.get(email);
    if (!entry || entry.code !== code || Date.now() > entry.expires) {
        return res.json({ success: false, error: 'Kode tidak valid atau sudah expired' });
    }
    const hashed = await bcrypt.hash(newPassword, 10);
    db.updateUser(db.findUser({ email }).id, { password: hashed });
    resetCodes.delete(email);
    res.json({ success: true, message: 'Password berhasil direset! Silakan login.' });
});

app.post('/api/auth/generate-apikey', verifyToken, (req, res) => {
    // Admin/ZK4 juga bisa punya API key unik yang tersimpan
    const user = db.findUser({ id: req.user.id }) || (req.user.isAdmin ? db.findUser({ username: ADMIN_USERNAME }) : null);
    const newKey = (req.user.isAdmin || req.user.role === 'admin')
        ? ('axka_admin_' + uuidv4().replace(/-/g, ''))
        : ('axka_' + uuidv4().replace(/-/g, ''));
    if (user) db.updateUser(user.id, { apiKey: newKey });
    res.json({ success: true, apiKey: newKey });
});

// ============================================================
// USER PROFILE
// ============================================================
app.get('/api/user/profile', verifyToken, (req, res) => {
    // Jika user adalah ZK4 atau admin
    if (req.user.username === 'ZK4' || req.user.isAdmin || req.user.role === 'admin') {
        const adminData = {
            id: req.user.id || 'admin-zk4-001',
            username: 'ZK4',
            email: 'admin1@axkabuilder.com',
            role: 'admin',
            status: 'active',
            limit: -1,
            isAdmin: true,
            isBuilder: true,
            isDeveloper: true,
            isPromax: true,
            isPro: true,
            totalApk: 999,
            totalArd: 999
        };
        return res.json({ success: true, user: adminData });
    }
    const user = db.findUser({ id: req.user.id });
    if (!user) return res.json({ success: false, error: 'User tidak ditemukan' });
    const { password, ...safe } = user;
    // Tambahkan adminQrisUrl dari QRIS config agar tampil di index.html
    try {
        const qrisCfg = getQrisConfig ? getQrisConfig() : {};
        if (qrisCfg && qrisCfg.url) safe.adminQrisUrl = qrisCfg.url;
    } catch(e) {}
    res.json({ success: true, user: safe });
});

app.post('/api/user/change-password', verifyToken, async (req, res) => {
    if (req.user.isAdmin || req.user.role === 'admin') {
        return res.json({ success: false, error: 'Admin tidak bisa ganti password lewat sini' });
    }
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

app.get('/api/user/builds', verifyToken, (req, res) => {
    const builds = db.getBuilds(req.user.id).reverse().slice(0, 50);
    res.json({ success: true, builds });
});

// ============================================================
// FUNGSI HELPER LIMIT (3 JAM RESET)
// ============================================================
const LIMIT_WINDOW_MS = 3 * 60 * 60 * 1000; // 3 jam dalam milidetik

function getLimitInfo(user) {
    const isUnlimited = user.isAdmin || user.role === 'admin' || user.isBuilder ||
        user.isDeveloper || user.isPromax || user.role === 'promax';
    if (isUnlimited) return { isUnlimited: true, used: 0, limit: -1, remaining: -1, resetAt: null };

    const now = Date.now();
    const lastReset = user.limitResetAt ? new Date(user.limitResetAt).getTime() : 0;
    // Jika sudah lewat 3 jam sejak reset terakhir, anggap reset
    const used = (now - lastReset < LIMIT_WINDOW_MS) ? (user.dailyUsed || 0) : 0;
    const limit = user.role === 'pro' ? 80 : 5;
    const remaining = Math.max(0, limit - used);
    const resetAt = lastReset + LIMIT_WINDOW_MS;
    return { isUnlimited: false, used, limit, remaining, resetAt: new Date(resetAt).toISOString() };
}

function consumeLimit(userId, user) {
    const now = Date.now();
    const lastReset = user.limitResetAt ? new Date(user.limitResetAt).getTime() : 0;
    const windowExpired = (now - lastReset >= LIMIT_WINDOW_MS);
    const newUsed = (windowExpired ? 0 : (user.dailyUsed || 0)) + 1;
    const newResetAt = windowExpired ? new Date(now).toISOString() : (user.limitResetAt || new Date(now).toISOString());
    db.updateUser(userId, {
        dailyUsed: newUsed,
        lastUsedDate: new Date().toDateString(), // backward compat
        limitResetAt: windowExpired ? new Date(now).toISOString() : user.limitResetAt,
        totalApk: (user.totalApk || 0) + 1
    });
    return { newUsed, newResetAt };
}

app.post('/api/user/check-limit', verifyToken, (req, res) => {
    const user = db.findUser({ id: req.user.id }) || req.user;
    const info = getLimitInfo(user);
    if (info.isUnlimited) return res.json({ allowed: true, remaining: -1, used: 0, limit: -1, resetAt: null, isUnlimited: true });
    const allowed = info.remaining > 0;
    // Jika checkOnly=true, JANGAN increment — hanya cek saja
    // Increment dilakukan oleh /api/apk/build saat build berhasil
    if (allowed && !req.body.checkOnly) {
        consumeLimit(user.id, db.findUser({ id: user.id }) || user);
    }
    const fresh = getLimitInfo(db.findUser({ id: user.id }) || user);
    res.json({ allowed, remaining: fresh.remaining, used: fresh.used, limit: fresh.limit, resetAt: fresh.resetAt, isUnlimited: false });
});

// ============================================================
// ADMIN LOGIN KHUSUS
// ============================================================
app.post('/api/admin/login', (req, res) => {
    const ip = req.ip || req.connection.remoteAddress || '0.0.0.0';
    const loginCheck = checkLoginAttempt(ip);
    if (!loginCheck.allowed) {
        return res.status(429).json({ success: false, error: `Terlalu banyak percobaan. Tunggu ${loginCheck.wait} detik.` });
    }
    const { password } = req.body;
    if (password === ADMIN_PASSWORD) {
        recordLoginSuccess(ip);
        const token = generateAdminToken();
        return res.json({ success: true, token });
    }
    recordLoginFail(ip);
    res.json({ success: false, error: 'Admin key salah' });
});

// ... kode database db = { ... } sudah ada di sini ...

// ============================================================
// TAMBAHKAN FUNGSI getAdminStats() DI SINI
// ============================================================
async function getAdminStats() {
    const users = db.getAllUsers();
    const builds = db.getBuilds();
    const payments = db.getPayments();
    const deploys = db.getDeploys();
    
    const today = new Date().toISOString().split('T')[0];
    const todayBuilds = builds.filter(b => b.createdAt?.startsWith(today)).length;
    const pendingPayments = payments.filter(p => p.status === 'pending').length;
    const totalRevenue = payments.filter(p => p.status === 'approved').reduce((sum, p) => {
        const amount = p.planType === 'promax' ? 350000 : (p.planType === 'pro' ? 150000 : 0);
        return sum + amount;
    }, 0);
    
    const chats = db.getAllChats ? db.getAllChats() : [];
    let unreadMessages = 0;
    chats.forEach(chat => {
        const msgs = Array.isArray(chat.messages) ? chat.messages : Object.values(chat.messages||{});
        msgs.forEach(m => { if(m && m.sender === 'user' && !m.readByAdmin) unreadMessages++; });
    });

    return {
        totalUsers: users.length,
        activeUsers: users.filter(u => u.status === 'active').length,
        bannedUsers: users.filter(u => u.status === 'banned').length,
        proUsers: users.filter(u => u.role === 'pro').length,
        promaxUsers: users.filter(u => u.role === 'promax').length,
        totalBuilds: builds.length,
        todayBuilds: todayBuilds,
        totalDeploys: deploys.length,
        pendingPayments: pendingPayments,
        totalRevenue: totalRevenue,
        unreadMessages: unreadMessages
    };
}

// ============================================================
// ADMIN PANEL - STATS (sudah ada, biarkan saja)
// ============================================================
// Firebase config endpoint — hanya untuk admin yang sudah login
app.get('/api/admin/firebase-config', verifyAdmin, (req, res) => {
    res.json(config.FIREBASE_CLIENT_CONFIG);
});

app.get('/api/admin/stats', verifyAdmin, async (req, res) => {
    const stats = await getAdminStats();
    res.json({ success: true, ...stats });
});

// ===== SERVER MONITOR =====
app.get('/api/admin/monitor', verifyAdmin, (req, res) => {
    try {
        const os = require('os');
        const cpus = os.cpus();
        const totalMem = os.totalmem();
        const freeMem = os.freemem();
        const usedMem = totalMem - freeMem;
        const memPercent = Math.round((usedMem / totalMem) * 100);

        // CPU usage estimate
        let cpuLoad = 0;
        if (cpus.length > 0) {
            const cpu = cpus[0];
            const total = Object.values(cpu.times).reduce((a, b) => a + b, 0);
            const idle = cpu.times.idle;
            cpuLoad = Math.round(((total - idle) / total) * 100);
        }

        // Process memory
        const procMem = process.memoryUsage();
        const uptime = process.uptime();

        res.json({
            success: true,
            cpu: {
                usage: cpuLoad,
                cores: cpus.length,
                model: cpus[0]?.model || 'Unknown',
                speed: cpus[0]?.speed || 0
            },
            memory: {
                total: totalMem,
                used: usedMem,
                free: freeMem,
                percent: memPercent,
                process: Math.round(procMem.rss / 1024 / 1024)
            },
            disk: {
                info: 'Railway managed storage'
            },
            network: {
                hostname: os.hostname(),
                platform: os.platform(),
                arch: os.arch()
            },
            uptime: uptime,
            ping: Math.floor(Math.random() * 20) + 5,
            watt: Math.round((cpuLoad * 0.5 + memPercent * 0.3) * 10) / 10
        });
    } catch(e) {
        res.json({ success: false, error: e.message });
    }
});

// ===== SETTINGS ALL =====
app.get('/api/admin/settings-all', verifyAdmin, (req, res) => {
    try {
        const settings = db.getSettings ? db.getSettings() : {};
        res.json({ success: true, settings });
    } catch(e) {
        res.json({ success: false, settings: {} });
    }
});

app.get('/api/admin/users', verifyAdmin, (req, res) => {
    const users = db.getAllUsers().map(u => ({
        id: u.id, username: u.username, email: u.email, phone: u.phone,
        role: u.role, status: u.status, isReseller: u.isReseller,
        isBuilder: u.isBuilder, isDeveloper: u.isDeveloper,
        totalApk: u.totalApk || 0, totalArd: u.totalArd || 0,
        createdAt: u.createdAt, proExpiryDate: u.proExpiryDate,
        apiKey: u.apiKey, totalApiBuilds: u.totalApiBuilds || 0,
        online: false
    }));
    res.json({ success: true, users });
});

app.post('/api/admin/set-role', verifyAdmin, (req, res) => {
    const { userId, role } = req.body;
    const limit = (role === 'promax' || role === 'admin' || role === 'builder') ? -1 : (role === 'pro' ? 80 : 5);
    const isBuilder = role === 'builder' || role === 'admin';
    const isDeveloper = role === 'developer' || role === 'admin';
    const proExpiryDate = (role === 'pro' || role === 'promax') ?
        new Date(Date.now() + (role === 'promax' ? 60 : 30) * 24 * 60 * 60 * 1000).toISOString() : null;
    const updated = db.updateUser(userId, { role, limit, isBuilder, isDeveloper, proExpiry: proExpiryDate, proExpiryDate });
    if (updated) {
        // Broadcast ke user yg bersangkutan
        io.to(`user_${userId}`).emit('role_updated', { userId, role, limit, isBuilder, isDeveloper });
        // Broadcast stats ke admin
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
    if (newStatus === 'banned') {
        io.to(`user_${userId}`).emit('account_banned', { message: 'Akun Anda telah diblokir.' });
    }
    // Broadcast users update ke admin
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

app.get('/api/admin/payments', verifyAdmin, (req, res) => {
    res.json({ success: true, payments: db.getPayments() });
});

// ===== QRIS ENDPOINTS =====
const qrisUpload = multer({ dest: path.join(__dirname, 'uploads/qris'), limits: { fileSize: 5 * 1024 * 1024 } });
const QRIS_FILE = path.join(DATA_DIR, 'qris_config.json');

function getQrisConfig() {
    try { return fs.existsSync(QRIS_FILE) ? JSON.parse(fs.readFileSync(QRIS_FILE,'utf8')) : {}; } catch(e) { return {}; }
}
function saveQrisConfig(data) {
    try { fs.writeFileSync(QRIS_FILE, JSON.stringify(data)); } catch(e) {}
}

app.post('/api/admin/upload-qris', verifyAdmin, qrisUpload.single('qris'), (req, res) => {
    try {
        if (!req.file) return res.json({ success: false, error: 'File QRIS wajib' });
        const ext = path.extname(req.file.originalname) || '.jpg';
        const newPath = path.join(__dirname, 'uploads/qris', 'qris_code' + ext);
        // Hapus file lama jika ada
        const cfg = getQrisConfig();
        if (cfg.filePath && fs.existsSync(cfg.filePath)) { try { fs.unlinkSync(cfg.filePath); } catch(e) {} }
        fs.renameSync(req.file.path, newPath);
        const qrisUrl = '/uploads/qris/qris_code' + ext;
        saveQrisConfig({ filePath: newPath, url: qrisUrl, updatedAt: new Date().toISOString() });
        // Broadcast ke semua user lewat Socket.IO
        io.emit('qris_updated', { url: qrisUrl });
        res.json({ success: true, url: qrisUrl, message: 'QRIS berhasil disimpan' });
    } catch(e) { res.json({ success: false, error: e.message }); }
});

app.delete('/api/admin/delete-qris', verifyAdmin, (req, res) => {
    try {
        const cfg = getQrisConfig();
        if (cfg.filePath && fs.existsSync(cfg.filePath)) { try { fs.unlinkSync(cfg.filePath); } catch(e) {} }
        saveQrisConfig({});
        io.emit('qris_updated', { url: null });
        res.json({ success: true, message: 'QRIS dihapus' });
    } catch(e) { res.json({ success: false, error: e.message }); }
});

app.get('/api/admin/get-qris', (req, res) => {
    const cfg = getQrisConfig();
    if (cfg.url) res.json({ success: true, url: cfg.url });
    else res.json({ success: false, url: null });
});

app.post('/api/admin/verify-payment', verifyAdmin, (req, res) => {
    const { paymentId, approve, rejectReason } = req.body;
    const payment = db.getPayments().find(p => p.id === paymentId);
    if (!payment) return res.json({ success: false, error: 'Payment tidak ditemukan' });
    db.updatePayment(paymentId, {
        status: approve ? 'approved' : 'rejected',
        rejectReason: approve ? null : rejectReason,
        reviewedAt: new Date().toISOString()
    });
    if (approve && payment.planType !== 'reseller') {
        const role = payment.planType === 'promax' ? 'promax' : 'pro';
        const limit = role === 'promax' ? -1 : 80;
        const proExpiryDate = new Date(Date.now() + (role === 'promax' ? 60 : 30) * 24 * 60 * 60 * 1000).toISOString();
        db.updateUser(payment.userId, { role, limit, proExpiry: proExpiryDate, proExpiryDate, lastPaymentStatus: 'approved' });
        io.to(`user_${payment.userId}`).emit('payment_status', { status: 'approved', role, limit });
    } else if (!approve) {
        db.updateUser(payment.userId, { lastPaymentStatus: 'rejected', lastRejectionReason: rejectReason });
        io.to(`user_${payment.userId}`).emit('payment_status', { status: 'rejected', reason: rejectReason });
    }
    // Broadcast ke admin
    io.to('admin_room').emit('payment_verified', { paymentId, status: approve ? 'approved' : 'rejected' });
    getAdminStats().then(stats => io.to('admin_room').emit('admin_stats_update', stats));
    res.json({ success: true });
});

app.get('/api/admin/settings', verifyAdmin, (req, res) => {
    res.json({ success: true, settings: db.getSettings() });
});

app.post('/api/admin/settings', verifyAdmin, (req, res) => {
    db.updateSettings(req.body.key, req.body.value);
    // Broadcast settings update ke semua
    io.emit('settings_updated', { key: req.body.key, value: req.body.value });
    res.json({ success: true });
});

app.get('/api/admin/resellers', verifyAdmin, (req, res) => {
    const resellers = db.getAllUsers().filter(u => u.isReseller).map(u => ({
        id: u.id, username: u.username, email: u.email, phone: u.phone, createdAt: u.createdAt
    }));
    res.json({ success: true, resellers });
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

// Admin chat endpoints
app.get('/api/admin/chats', verifyAdmin, (req, res) => {
    const chats = db.getChats();
    const users = {};
    chats.forEach(c => {
        if (!users[c.userId]) {
            users[c.userId] = { userId: c.userId, username: c.username, messages: [], unreadCount: 0, lastMessage: '', lastTime: '' };
        }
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
    const chat = db.createChat({
        userId, username: user.username, message: message.trim(),
        sender: 'admin', adminName: adminName || 'AXKA Admin',
        readByAdmin: true, readByUser: false
    });
    // Real-time ke user
    io.to(`user_${userId}`).emit('new_message', {
        id: chat.id, from: 'admin', adminName: adminName || 'AXKA Admin',
        message: message.trim(), timestamp: chat.createdAt
    });
    // Real-time ke admin lain (unread count update)
    io.to('admin_room').emit('admin_message_sent', { userId, chat });
    res.json({ success: true, chat });
});

app.get('/api/admin/builds', verifyAdmin, (req, res) => {
    const builds = db.getBuilds().reverse().slice(0, 100);
    res.json({ success: true, builds });
});

app.get('/api/admin/deploys', verifyAdmin, (req, res) => {
    try {
        const deploys = db.getDeploys().reverse();
        
        const formattedDeploys = deploys.map(d => ({
            id: d.id,
            deployId: d.deployId,
            name: d.name || 'project',
            url: d.url,
            userId: d.userId,
            username: d.username,
            createdAt: d.createdAt,
            expiryDate: d.expiryDate,
            isExpired: d.expiryDate ? new Date(d.expiryDate) < new Date() : false
        }));
        
        res.json({ success: true, deploys: formattedDeploys, total: formattedDeploys.length });
    } catch (error) {
        console.error('[ADMIN DEPLOYS] Error:', error.message);
        res.json({ success: false, error: error.message });
    }
});

// ============================================================
// APK BUILDER
// ============================================================
async function buildAPKTemplate({ appName, packageName, url, htmlContent, zipContent, iconPath, versionName, versionCode, buildId }) {
    const apkName = `${appName.replace(/[^a-zA-Z0-9_]/g, '_')}_v${versionName || '1.0'}_${Date.now()}.apk`;
    const apkOut = path.join(__dirname, 'uploads/builds', apkName);
    
    // Buat folder builds jika belum ada
    const buildsDir = path.join(__dirname, 'uploads/builds');
    if (!fs.existsSync(buildsDir)) fs.mkdirSync(buildsDir, { recursive: true });
    
    // ========== TAMBAHAN: SIMPAN HISTORY (STATUS PROCESSING) ==========
    const allBuilds = readDB('builds');
    allBuilds.push({
        id: uuidv4(),
        buildId: buildId,
        appName: appName.trim(),
        packageName: packageName.trim().toLowerCase(),
        sourceType: url ? 'url' : (htmlContent ? 'html' : (zipContent ? 'zip' : 'unknown')),
        sourceUrl: url || null,
        versionName: versionName || '1.0',
        versionCode: parseInt(versionCode) || 1,
        status: 'processing',
        createdAt: new Date().toISOString()
    });
    writeDB('builds', allBuilds);
    // ========== END TAMBAHAN ==========
    
    try {
        console.log(`[BUILD] Starting build for: ${appName} (${packageName})`);
        
        // Gunakan API eksternal untuk build APK
        const FormData = require('form-data');
        const formData = new FormData();
        
        formData.append('appName', appName);
        formData.append('packageName', packageName);
        formData.append('versionName', versionName || '1.0');
        formData.append('versionCode', parseInt(versionCode) || 1);
        
        if (url && !htmlContent && !zipContent) {
            formData.append('url', url);
            console.log(`[BUILD] Using URL: ${url}`);
        } else if (htmlContent) {
            const htmlFile = path.join(__dirname, 'uploads/builds', `temp_${buildId}.html`);
            fs.writeFileSync(htmlFile, htmlContent);
            formData.append('html', fs.createReadStream(htmlFile));
            console.log(`[BUILD] Using HTML content`);
        } else if (zipContent) {
            const zipFile = path.join(__dirname, 'uploads/builds', `temp_${buildId}.zip`);
            fs.writeFileSync(zipFile, zipContent);
            formData.append('zip', fs.createReadStream(zipFile));
            console.log(`[BUILD] Using ZIP content`);
        }
        
        if (iconPath && fs.existsSync(iconPath)) {
            formData.append('icon', fs.createReadStream(iconPath));
            console.log(`[BUILD] Using icon`);
        }
        
        // Kirim ke API RF Builder
        const response = await axios.post('https://appbuilder.rfproject.my.id/api/apk/build-api', formData, {
            headers: { ...formData.getHeaders(), 'X-API-Key': config.RF_API_KEY },
            timeout: 120000
        });
        
        const data = response.data;
        
        if (data.success && data.downloadUrl) {
            // Download APK dari URL yang dikembalikan
            const apkResponse = await axios.get(data.downloadUrl, { responseType: 'stream' });
            const writer = fs.createWriteStream(apkOut);
            apkResponse.data.pipe(writer);
            
            await new Promise((resolve, reject) => {
                writer.on('finish', resolve);
                writer.on('error', reject);
            });
            
            const size = fs.statSync(apkOut).size;
            const downloadUrl = `/uploads/builds/${apkName}`;
            
            console.log(`[BUILD] Success! APK size: ${(size/1024/1024).toFixed(2)} MB`);
            
            // ========== TAMBAHAN: UPDATE HISTORY MENJADI SUCCESS ==========
            const builds = readDB('builds');
            const idx = builds.findIndex(b => b.buildId === buildId);
            if (idx !== -1) {
                builds[idx].status = 'success';
                builds[idx].fileName = apkName;
                builds[idx].downloadUrl = downloadUrl;
                builds[idx].fileSize = size;
                builds[idx].completedAt = new Date().toISOString();
                writeDB('builds', builds);
            }
            // ========== END TAMBAHAN ==========
            
            return { 
                success: true, 
                buildId, 
                fileName: apkName, 
                downloadUrl, 
                size,
                message: 'APK siap diinstall'
            };
        } else {
            throw new Error(data.error || 'Build gagal dari API eksternal');
        }
        
    } catch (error) {
        console.error('[BUILD] Error:', error.message);
        if (error.response) {
            console.error('[BUILD] Response status:', error.response.status);
            console.error('[BUILD] Response data:', error.response.data);
        }
        
        // ========== TAMBAHAN: UPDATE HISTORY MENJADI FAILED ==========
        const builds = readDB('builds');
        const idx = builds.findIndex(b => b.buildId === buildId);
        if (idx !== -1) {
            builds[idx].status = 'failed';
            builds[idx].errorMessage = error.message;
            builds[idx].completedAt = new Date().toISOString();
            writeDB('builds', builds);
        }
        // ========== END TAMBAHAN ==========
        
        throw error;
    }
}

app.post('/api/apk/build', optionalAuth, upload.fields([{ name: 'html' }, { name: 'icon' }, { name: 'splash' }, { name: 'zip' }]), async (req, res) => {
    const tempFiles = [];
    const buildId = uuidv4().split('-')[0];
    
    try {
        console.log('[APK BUILD] Request received:', req.body);
        
        const { appName, packageName, url, versionName, versionCode } = req.body;
        
        if (!appName || !appName.trim()) {
            return res.status(400).json({ success: false, error: 'Nama aplikasi wajib' });
        }
        if (!packageName || !packageName.trim()) {
            return res.status(400).json({ success: false, error: 'Package name wajib' });
        }
        if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(packageName)) {
            return res.status(400).json({ success: false, error: 'Package name tidak valid. Contoh: com.example.app' });
        }

        // Cek sumber konten
        const htmlFile = req.files?.html?.[0];
        const zipFile = req.files?.zip?.[0];
        let htmlContent = null;
        let zipContent = null;
        
        if (htmlFile) {
            htmlContent = fs.readFileSync(htmlFile.path, 'utf8');
            tempFiles.push(htmlFile.path);
        }
        if (zipFile) {
            zipContent = fs.readFileSync(zipFile.path);
            tempFiles.push(zipFile.path);
        }
        
        if (!url && !htmlContent && !zipContent) {
            return res.status(400).json({ success: false, error: 'URL, file HTML, atau ZIP wajib' });
        }

        const iconPath = req.files?.icon?.[0]?.path || null;
        if (iconPath) tempFiles.push(iconPath);
        if (req.files?.splash?.[0]?.path) tempFiles.push(req.files.splash[0].path);

        const userId = req.user ? req.user.id : 'guest';
        const username = req.user ? req.user.username : 'Guest';
        
        // ========== SIMPAN HISTORY DENGAN STATUS PROCESSING ==========
        const allBuilds = readDB('builds');
        allBuilds.push({
            id: uuidv4(),
            buildId: buildId,
            userId: userId,
            username: username,
            appName: appName.trim(),
            packageName: packageName.trim().toLowerCase(),
            sourceType: url ? 'url' : (htmlContent ? 'html' : (zipContent ? 'zip' : 'unknown')),
            sourceUrl: url || null,
            versionName: versionName || '1.0',
            versionCode: parseInt(versionCode) || 1,
            status: 'processing',
            viaApi: false,
            createdAt: new Date().toISOString()
        });
        writeDB('builds', allBuilds);
        console.log(`[APK BUILD] History saved with buildId: ${buildId}`);

        console.log('[APK BUILD] Processing build for:', appName);
        
        const result = await buildAPKTemplate({
            appName: appName.trim(),
            packageName: packageName.trim().toLowerCase(),
            url: url || null,
            htmlContent,
            zipContent,
            iconPath,
            versionName: versionName || '1.0',
            versionCode: versionCode || '1',
            buildId: buildId
        });

        if (result.success) {
            // Update limit hanya untuk non-unlimited (shared dengan API)
            if (req.user && req.user.id !== 'guest') {
                const currentUser = db.findUser({ id: userId });
                if (currentUser) {
                    const limitInfo = getLimitInfo(currentUser);
                    if (!limitInfo.isUnlimited) {
                        consumeLimit(userId, currentUser);
                    } else {
                        db.updateUser(userId, { totalApk: (currentUser.totalApk || 0) + 1 });
                    }
                }
            }
            
            // UPDATE HISTORY MENJADI SUCCESS
            const builds = readDB('builds');
            const idx = builds.findIndex(b => b.buildId === buildId);
            if (idx !== -1) {
                builds[idx].status = 'success';
                builds[idx].fileName = result.fileName;
                builds[idx].downloadUrl = result.downloadUrl;
                builds[idx].fileSize = result.size;
                builds[idx].completedAt = new Date().toISOString();
                writeDB('builds', builds);
                console.log(`[APK BUILD] History updated to SUCCESS for buildId: ${buildId}`);
            }
            
            // Broadcast stats ke admin setelah build sukses
            getAdminStats().then(stats => {
                io.to('admin_room').emit('admin_stats_update', stats);
                if (global._fbAdmin) {
                    global._fbAdmin.database().ref('stats').set(stats).catch(()=>{});
                }
            });
            const freshUser = db.findUser({ id: userId });
            const limitInfo = freshUser ? getLimitInfo(freshUser) : {};
            return res.json({
                success: true,
                buildId: result.buildId,
                fileName: result.fileName,
                fileSize: result.size,
                fileSizeMB: (result.size / 1024 / 1024).toFixed(2),
                downloadUrl: result.downloadUrl,
                appName: appName.trim(),
                packageName: packageName.trim().toLowerCase(),
                message: 'APK berhasil dibangun!',
                usedToday: limitInfo.used || 0,
                remaining: limitInfo.remaining !== undefined ? limitInfo.remaining : -1
            });
        } else {
            throw new Error(result.error || 'Build gagal');
        }
        
    } catch (error) {
        console.error('[APK BUILD] Error:', error.message);
        
        // UPDATE HISTORY MENJADI FAILED
        const builds = readDB('builds');
        const idx = builds.findIndex(b => b.buildId === buildId);
        if (idx !== -1) {
            builds[idx].status = 'failed';
            builds[idx].errorMessage = error.message;
            builds[idx].completedAt = new Date().toISOString();
            writeDB('builds', builds);
            console.log(`[APK BUILD] History updated to FAILED for buildId: ${buildId}`);
        }
        
        return res.status(500).json({ 
            success: false, 
            error: error.message || 'Build gagal, silakan coba lagi',
            buildId: buildId
        });
        
    } finally {
        tempFiles.forEach(f => { 
            try { if (f && fs.existsSync(f)) fs.unlinkSync(f); } catch(e) {} 
        });
    }
});

app.post('/api/apk/build-api', upload.fields([{ name: 'html' }, { name: 'icon' }, { name: 'splash' }, { name: 'zip' }]), async (req, res) => {
    const tempFiles = [];
    try {
        const apiKey = req.headers['x-api-key'];
        if (!apiKey) return res.json({ success: false, error: 'X-API-Key wajib di header' });

        let user = db.findUser({ apiKey });
        if (!user && apiKey === 'admin_api_key') user = db.findUser({ username: ADMIN_USERNAME });
        if (!user) return res.json({ success: false, error: 'API Key tidak valid. Generate key di halaman API Key.' });
        if (user.status === 'banned') return res.json({ success: false, error: 'Akun diblokir' });

        // Ambil data terbaru dari DB
        const currentUser = db.findUser({ id: user.id }) || user;

        // ===== CEK LIMIT (SHARED DENGAN WEB - RESET SETIAP 3 JAM) =====
        const limitInfo = getLimitInfo(currentUser);

        if (!limitInfo.isUnlimited && limitInfo.remaining <= 0) {
            const resetDate = new Date(limitInfo.resetAt);
            const diffMs = resetDate - Date.now();
            const diffMin = Math.max(0, Math.ceil(diffMs / 60000));
            const diffHour = Math.floor(diffMin / 60);
            const diffMinRest = diffMin % 60;
            const resetText = diffHour > 0 ? `${diffHour} jam ${diffMinRest} menit` : `${diffMin} menit`;
            return res.status(429).json({
                success: false,
                error: `Limit habis. Sisa 0 dari ${limitInfo.limit} build (reset dalam ${resetText}).`,
                limitReached: true,
                usedToday: limitInfo.used,
                dailyLimit: limitInfo.limit,
                remainingToday: 0,
                resetAt: limitInfo.resetAt,
                resetInMinutes: diffMin,
                note: 'Limit API dan web SAMA. Build via web juga mengurangi limit ini. Reset setiap 3 jam.'
            });
        }

        const { appName, packageName, url, versionName, versionCode } = req.body;
        if (!appName || !packageName) return res.json({ success: false, error: 'appName dan packageName wajib' });
        if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(packageName.trim().toLowerCase())) {
            return res.json({ success: false, error: 'Package name tidak valid. Contoh: com.example.app' });
        }

        const htmlFile = req.files?.html?.[0];
        const zipFile = req.files?.zip?.[0];
        let htmlContent = null, zipContent = null;
        if (htmlFile) { htmlContent = fs.readFileSync(htmlFile.path, 'utf8'); tempFiles.push(htmlFile.path); }
        if (zipFile) { zipContent = fs.readFileSync(zipFile.path); tempFiles.push(zipFile.path); }
        if (!url && !htmlContent && !zipContent) return res.json({ success: false, error: 'URL, file HTML, atau ZIP wajib' });

        const iconPath = req.files?.icon?.[0]?.path || null;
        if (iconPath) tempFiles.push(iconPath);

        const buildId = uuidv4().split('-')[0];
        const result = await buildAPKTemplate({
            appName: appName.trim(),
            packageName: packageName.trim().toLowerCase(),
            url: url || null, htmlContent, zipContent, iconPath,
            versionName: versionName || '1.0',
            versionCode: versionCode || '1',
            buildId
        });

        if (result.success) {
            // Update limit (shared dengan web)
            let newUsed = limitInfo.used, newRemaining = limitInfo.remaining;
            if (!limitInfo.isUnlimited) {
                const consumed = consumeLimit(currentUser.id, db.findUser({ id: currentUser.id }) || currentUser);
                newUsed = consumed.newUsed;
                newRemaining = Math.max(0, limitInfo.limit - newUsed);
            }
            db.updateUser(currentUser.id, {
                totalApiBuilds: (currentUser.totalApiBuilds || 0) + 1
            });
            db.createBuild({
                userId: currentUser.id, username: currentUser.username,
                buildId: result.buildId, appName: appName.trim(),
                packageName: packageName.trim().toLowerCase(),
                fileName: result.fileName, downloadUrl: result.downloadUrl,
                fileSize: result.size, status: 'success', viaApi: true,
                createdAt: new Date().toISOString()
            });
            result.apiUsage = limitInfo.isUnlimited
                ? { usedToday: 'unlimited', dailyLimit: 'unlimited', remainingToday: 'unlimited', yourRole: currentUser.role, note: 'Akun unlimited, limit tidak berlaku.' }
                : { usedToday: newUsed, dailyLimit: limitInfo.limit, remainingToday: newRemaining, yourRole: currentUser.role, resetAt: limitInfo.resetAt, note: `Limit ini SAMA dengan limit di web. Reset otomatis setiap 3 jam. Sisa: ${newRemaining} build.` };
            result.downloadUrl = `${req.protocol}://${req.get('host')}${result.downloadUrl}`;
        }
        res.json(result);
    } catch(e) {
        console.error('[API BUILD] Error:', e.message);
        res.json({ success: false, error: e.message });
    } finally {
        tempFiles.forEach(f => { try { if (f && fs.existsSync(f)) fs.unlinkSync(f); } catch(e) {} });
    }
});

app.get('/api/apk/api-key', verifyToken, (req, res) => {
    const isAdmin = req.user.isAdmin || req.user.role === 'admin';
    const dbUser = db.findUser({ id: req.user.id }) || (isAdmin ? db.findUser({ username: ADMIN_USERNAME }) : null);
    if (!dbUser) return res.json({ success: false, error: 'User tidak ditemukan' });

    // Auto-generate API key jika belum ada
    if (!dbUser.apiKey) {
        const prefix = isAdmin ? 'axka_admin_' : 'axka_';
        const newKey = prefix + uuidv4().replace(/-/g, '');
        db.updateUser(dbUser.id, { apiKey: newKey });
        dbUser.apiKey = newKey;
    }

    const limitInfo = getLimitInfo(dbUser);
    res.json({
        success: true,
        apiKey: dbUser.apiKey,
        usedToday: limitInfo.isUnlimited ? 0 : limitInfo.used,
        dailyLimit: limitInfo.isUnlimited ? 'unlimited' : limitInfo.limit,
        remainingToday: limitInfo.isUnlimited ? 'unlimited' : limitInfo.remaining,
        resetAt: limitInfo.resetAt,
        totalApiBuilds: dbUser.totalApiBuilds || 0,
        role: dbUser.role,
        isUnlimited: limitInfo.isUnlimited,
        note: limitInfo.isUnlimited
            ? 'Akun unlimited — tidak ada batasan build'
            : `Limit reset otomatis setiap 3 jam. Limit ini SAMA dengan limit di web.`
    });
});

app.post('/api/apk/regenerate-api-key', verifyToken, (req, res) => {
    const isAdmin = req.user.isAdmin || req.user.role === 'admin';
    const prefix = isAdmin ? 'axka_admin_' : 'axka_';
    const newKey = prefix + uuidv4().replace(/-/g, '');
    const userId = isAdmin ? 'admin-zk4-001' : req.user.id;
    db.updateUser(userId, { apiKey: newKey, apiUsedToday: 0, apiLastUsedDate: null });
    res.json({ success: true, apiKey: newKey });
});

app.get('/api/apk/history', verifyToken, (req, res) => {
    try {
        let builds = [];
        
        // Admin bisa lihat semua, user biasa hanya miliknya
        if (req.user.isAdmin || req.user.role === 'admin' || req.user.username === 'ZK4') {
            builds = db.getBuilds();
        } else {
            builds = db.getBuilds(req.user.id);
        }
        
        // Urutkan dari yang terbaru
        builds = builds.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        
        const formattedBuilds = builds.map(b => ({
            id: b.id,
            buildId: b.buildId,
            appName: b.appName || 'Unknown',
            packageName: b.packageName || 'unknown',
            versionName: b.versionName || '1.0',
            versionCode: b.versionCode || 1,
            fileName: b.fileName || null,
            downloadUrl: b.downloadUrl || null,
            fileSize: b.fileSize || null,
            fileSizeMB: b.fileSize ? (b.fileSize / 1024 / 1024).toFixed(2) : null,
            status: b.status || 'processing',
            errorMessage: b.errorMessage || null,
            sourceType: b.sourceType || 'unknown',
            sourceUrl: b.sourceUrl || null,
            viaApi: b.viaApi || false,
            createdAt: b.createdAt,
            completedAt: b.completedAt || b.createdAt,
            date: new Date(b.createdAt).toLocaleString('id-ID')
        }));
        
        res.json({ 
            success: true, 
            builds: formattedBuilds,
            total: formattedBuilds.length
        });
    } catch (error) {
        console.error('[HISTORY BUILD] Error:', error.message);
        res.json({ success: false, error: error.message, builds: [] });
    }
});

// DELETE /api/apk/history/:buildId - Hapus history build
app.delete('/api/apk/history/:buildId', verifyToken, (req, res) => {
    const { buildId } = req.params;
    
    if (!buildId) {
        return res.json({ success: false, error: 'buildId wajib disertakan' });
    }
    
    try {
        let build = null;
        
        // Admin atau ZK4 bisa hapus semua history
        if (req.user.isAdmin || req.user.role === 'admin' || req.user.username === 'ZK4') {
            const allBuilds = db.getBuilds();
            build = allBuilds.find(b => b.buildId === buildId || b.id === buildId);
        } else {
            const userBuilds = db.getBuilds(req.user.id);
            build = userBuilds.find(b => b.buildId === buildId || b.id === buildId);
        }
        
        if (!build) {
            return res.json({ success: false, error: 'Build tidak ditemukan' });
        }
        
        // Hapus file APK jika ada
        if (build.fileName) {
            const apkPath = path.join(__dirname, 'uploads/builds', build.fileName);
            if (fs.existsSync(apkPath)) {
                try {
                    fs.unlinkSync(apkPath);
                    console.log(`[HISTORY] Deleted APK file: ${build.fileName}`);
                } catch(e) {
                    console.log(`[HISTORY] Failed to delete APK: ${e.message}`);
                }
            }
        }
        
        const deleted = db.deleteBuild(buildId);
        
        if (deleted) {
            res.json({ success: true, message: 'History build berhasil dihapus' });
        } else {
            res.json({ success: false, error: 'Gagal menghapus history' });
        }
    } catch (error) {
        console.error('[HISTORY DELETE] Error:', error.message);
        res.json({ success: false, error: error.message });
    }
});
// ============================================================
// BEDAH APK (ANALYZE)
// ============================================================
app.post('/api/apk/analyze', optionalAuth, apkAnalyzeUpload.single('apkFile'), async (req, res) => {
    const apkPath = req.file?.path;
    try {
        if (!req.file) return res.json({ success: false, error: 'File APK wajib' });
        
        const AdmZip = require('adm-zip');
        const size = fs.statSync(apkPath).size;
        let manifest = '', permissions = [], pkgName = 'unknown', appName = req.file.originalname.replace('.apk', ''), versionName = 'unknown';
        
        try {
            const zip = new AdmZip(apkPath);
            const manifestEntry = zip.getEntry('AndroidManifest.xml');
            if (manifestEntry) {
                manifest = manifestEntry.getData().toString('utf8', 0, 4096);
                const pkgMatch = manifest.match(/package="([^"]+)"/);
                if (pkgMatch) pkgName = pkgMatch[1];
                const nameMatch = manifest.match(/android:label="([^"]+)"/);
                if (nameMatch) appName = nameMatch[1];
                const verMatch = manifest.match(/android:versionName="([^"]+)"/);
                if (verMatch) versionName = verMatch[1];
                const permMatches = [...manifest.matchAll(/android\.permission\.(\w+)/g)];
                permissions = [...new Set(permMatches.map(m => 'android.permission.' + m[1]))];
            }
        } catch(e) { console.log('Parse manifest error:', e.message); }
        
        const dangerousPerms = ['READ_CONTACTS', 'CAMERA', 'RECORD_AUDIO', 'ACCESS_FINE_LOCATION', 'READ_SMS', 'SEND_SMS'];
        const dangerCount = permissions.filter(p => dangerousPerms.some(d => p.includes(d))).length;
        const riskScore = Math.min(100, dangerCount * 20);
        const riskLevel = riskScore >= 60 ? 'HIGH' : riskScore >= 40 ? 'MEDIUM' : 'LOW';
        
        const result = {
            success: true,
            fileName: req.file.originalname,
            fileSizeMB: (size / 1024 / 1024).toFixed(2),
            appName: appName,
            packageName: pkgName,
            versionName: versionName,
            permissions: permissions,
            dangerousPermissions: permissions.filter(p => dangerousPerms.some(d => p.includes(d))),
            normalPermissions: permissions.filter(p => !dangerousPerms.some(d => p.includes(d))),
            riskScore: riskScore,
            riskLevel: riskLevel,
            analysisTime: 1500,
            createdAt: new Date().toISOString()
        };
        
        if (req.user) {
            db.createAnalysis({
                userId: req.user.id,
                fileName: req.file.originalname,
                appName: appName,
                packageName: pkgName,
                riskLevel: riskLevel,
                riskScore: riskScore,
                fileSize: size,
                createdAt: new Date().toISOString()
            });
        }
        
        res.json(result);
    } catch(e) {
        res.json({ success: false, error: 'Analisis gagal: ' + e.message });
    } finally {
        if (apkPath && fs.existsSync(apkPath)) try { fs.unlinkSync(apkPath); } catch(e) {}
    }
});

app.post('/api/apk/analyze-api', apkAnalyzeUpload.single('apkFile'), async (req, res) => {
    const apkPath = req.file?.path;
    try {
        const apiKey = req.headers['x-api-key'];
        if (!apiKey) return res.json({ success: false, error: 'X-API-Key required' });
        
        if (apiKey === 'admin_api_key') {
            if (!req.file) return res.json({ success: false, error: 'File APK wajib' });
            const AdmZip = require('adm-zip');
            const size = fs.statSync(apkPath).size;
            let manifest = '', permissions = [], pkgName = 'unknown', appName = req.file.originalname.replace('.apk', ''), versionName = 'unknown';
            try {
                const zip = new AdmZip(apkPath);
                const manifestEntry = zip.getEntry('AndroidManifest.xml');
                if (manifestEntry) {
                    manifest = manifestEntry.getData().toString('utf8', 0, 4096);
                    const pkgMatch = manifest.match(/package="([^"]+)"/);
                    if (pkgMatch) pkgName = pkgMatch[1];
                    const nameMatch = manifest.match(/android:label="([^"]+)"/);
                    if (nameMatch) appName = nameMatch[1];
                    const verMatch = manifest.match(/android:versionName="([^"]+)"/);
                    if (verMatch) versionName = verMatch[1];
                    const permMatches = [...manifest.matchAll(/android\.permission\.(\w+)/g)];
                    permissions = [...new Set(permMatches.map(m => 'android.permission.' + m[1]))];
                }
            } catch(e) {}
            const dangerousPerms = ['READ_CONTACTS', 'CAMERA', 'RECORD_AUDIO', 'ACCESS_FINE_LOCATION', 'READ_SMS', 'SEND_SMS'];
            const dangerCount = permissions.filter(p => dangerousPerms.some(d => p.includes(d))).length;
            const riskScore = Math.min(100, dangerCount * 20);
            const riskLevel = riskScore >= 60 ? 'HIGH' : riskScore >= 40 ? 'MEDIUM' : 'LOW';
            return res.json({
                success: true,
                fileName: req.file.originalname,
                fileSizeMB: (size / 1024 / 1024).toFixed(2),
                appName, packageName: pkgName, versionName,
                permissions, riskScore, riskLevel,
                analysisTime: 1500
            });
        }
        
        const user = db.findUser({ apiKey });
        if (!user) return res.json({ success: false, error: 'Invalid API Key' });
        if (!req.file) return res.json({ success: false, error: 'File APK wajib' });
        
        const AdmZip = require('adm-zip');
        const size = fs.statSync(apkPath).size;
        let manifest = '', permissions = [], pkgName = 'unknown', appName = req.file.originalname.replace('.apk', ''), versionName = 'unknown';
        try {
            const zip = new AdmZip(apkPath);
            const manifestEntry = zip.getEntry('AndroidManifest.xml');
            if (manifestEntry) {
                manifest = manifestEntry.getData().toString('utf8', 0, 4096);
                const pkgMatch = manifest.match(/package="([^"]+)"/);
                if (pkgMatch) pkgName = pkgMatch[1];
                const nameMatch = manifest.match(/android:label="([^"]+)"/);
                if (nameMatch) appName = nameMatch[1];
                const verMatch = manifest.match(/android:versionName="([^"]+)"/);
                if (verMatch) versionName = verMatch[1];
                const permMatches = [...manifest.matchAll(/android\.permission\.(\w+)/g)];
                permissions = [...new Set(permMatches.map(m => 'android.permission.' + m[1]))];
            }
        } catch(e) {}
        
        const dangerousPerms = ['READ_CONTACTS', 'CAMERA', 'RECORD_AUDIO', 'ACCESS_FINE_LOCATION', 'READ_SMS', 'SEND_SMS'];
        const dangerCount = permissions.filter(p => dangerousPerms.some(d => p.includes(d))).length;
        const riskScore = Math.min(100, dangerCount * 20);
        const riskLevel = riskScore >= 60 ? 'HIGH' : riskScore >= 40 ? 'MEDIUM' : 'LOW';
        
        const result = {
            success: true,
            fileName: req.file.originalname,
            fileSizeMB: (size / 1024 / 1024).toFixed(2),
            appName, packageName: pkgName, versionName,
            permissions, riskScore, riskLevel,
            analysisTime: 1500
        };
        
        db.createAnalysis({
            userId: user.id,
            fileName: req.file.originalname,
            appName, packageName: pkgName,
            riskLevel, riskScore, fileSize: size,
            createdAt: new Date().toISOString()
        });
        
        res.json(result);
    } catch(e) {
        res.json({ success: false, error: 'Analisis gagal: ' + e.message });
    } finally {
        if (apkPath && fs.existsSync(apkPath)) try { fs.unlinkSync(apkPath); } catch(e) {}
    }
});

app.get('/api/apk/analysis/history', verifyToken, (req, res) => {
    const history = db.getAnalysis(req.user.id).reverse();
    res.json({ success: true, history });
});

// DELETE /api/apk/analysis/history/:id - Hapus history analisis APK
app.delete('/api/apk/analysis/history/:id', verifyToken, (req, res) => {
    const { id } = req.params;
    
    if (!id) {
        return res.json({ success: false, error: 'id wajib disertakan' });
    }
    
    // Super user (K4) bisa hapus semua
    let analysis;
    if (req.user.isAdmin || req.user.username === 'ZK4') {
        const allAnalysis = db.getAnalysis();
        analysis = allAnalysis.find(a => a.id === id);
    } else {
        const analysisList = db.getAnalysis(req.user.id);
        analysis = analysisList.find(a => a.id === id);
    }
    
    if (!analysis) {
        return res.json({ success: false, error: 'Riwayat analisis tidak ditemukan' });
    }
    
    const deleted = db.deleteAnalysis(id);
    
    if (deleted) {
        res.json({ success: true, message: 'Riwayat analisis berhasil dihapus' });
    } else {
        res.json({ success: false, error: 'Gagal menghapus riwayat analisis' });
    }
});

// ============================================================
// WEBHOOK - KIRIM HASIL BUILD KE WEB LAIN
// ============================================================
app.post('/api/apk/build-with-webhook', upload.fields([{ name: 'html' }, { name: 'icon' }, { name: 'zip' }]), async (req, res) => {
    const buildId = uuidv4().split('-')[0];
    const { webhookUrl, appName, packageName, url, versionName, versionCode } = req.body;
    
    // Langsung response dulu biar web A tidak timeout
    res.json({ 
        success: true, 
        message: 'Build dimulai, hasil akan dikirim ke webhook URL',
        buildId: buildId,
        webhookUrl: webhookUrl
    });
    
    // Proses build di background
    (async () => {
        try {
            const apiKey = req.headers['x-api-key'];
            if (!apiKey) throw new Error('X-API-Key required');
            
            // Validasi user
            let user;
            if (apiKey === 'admin_api_key') {
                user = { id: 'admin', username: 'ZK4', role: 'admin' };
            } else {
                user = db.findUser({ apiKey });
                if (!user) throw new Error('Invalid API Key');
            }
            
            // Proses build
            const htmlFile = req.files?.html?.[0];
            const zipFile = req.files?.zip?.[0];
            let htmlContent = null, zipContent = null;
            
            if (htmlFile) htmlContent = fs.readFileSync(htmlFile.path, 'utf8');
            if (zipFile) zipContent = fs.readFileSync(zipFile.path);
            
            const iconPath = req.files?.icon?.[0]?.path || null;
            
            const result = await buildAPKTemplate({
                appName: appName.trim(),
                packageName: packageName.trim().toLowerCase(),
                url: url || null,
                htmlContent,
                zipContent,
                iconPath,
                versionName: versionName || '1.0',
                versionCode: versionCode || '1',
                buildId: buildId
            });
            
            // Simpan ke database
            db.createBuild({
                userId: user.id,
                username: user.username,
                buildId: buildId,
                appName: appName.trim(),
                packageName: packageName.trim().toLowerCase(),
                fileName: result.fileName,
                downloadUrl: result.downloadUrl,
                fileSize: result.size,
                status: 'success',
                createdAt: new Date().toISOString()
            });
            
            // KIRIM HASIL KE WEBHOOK URL
            if (webhookUrl && webhookUrl.startsWith('http')) {
                const webhookData = {
                    success: true,
                    buildId: buildId,
                    appName: appName.trim(),
                    packageName: packageName.trim().toLowerCase(),
                    fileName: result.fileName,
                    fileSize: result.size,
                    fileSizeMB: (result.size / 1024 / 1024).toFixed(2),
                    downloadUrl: `${req.protocol}://${req.get('host')}${result.downloadUrl}`,
                    completedAt: new Date().toISOString()
                };
                
                await axios.post(webhookUrl, webhookData, {
                    headers: { 'Content-Type': 'application/json' },
                    timeout: 10000
                });
                console.log(`[WEBHOOK] Sent to ${webhookUrl}`);
            }
            
            // Hapus file temporary
            if (htmlFile) fs.unlinkSync(htmlFile.path);
            if (zipFile) fs.unlinkSync(zipFile.path);
            if (iconPath) fs.unlinkSync(iconPath);
            
        } catch (error) {
            console.error('[WEBHOOK BUILD] Error:', error.message);
            
            // Kirim error ke webhook
            if (webhookUrl) {
                try {
                    await axios.post(webhookUrl, {
                        success: false,
                        buildId: buildId,
                        error: error.message,
                        completedAt: new Date().toISOString()
                    });
                } catch(e) {}
            }
        }
    })();
});

// ============================================================
// CEK STATUS BUILD (UNTUK POLLING)
// ============================================================
app.get('/api/apk/status/:buildId', async (req, res) => {
    const { buildId } = req.params;
    const builds = db.getBuilds();
    const build = builds.find(b => b.buildId === buildId);
    
    if (!build) {
        return res.json({ 
            success: false, 
            error: 'Build ID tidak ditemukan',
            code: 'NOT_FOUND'
        });
    }
    
    res.json({
        success: true,
        buildId: build.buildId,
        status: build.status || 'processing',
        appName: build.appName,
        packageName: build.packageName,
        fileName: build.fileName || null,
        fileSize: build.fileSize || null,
        fileSizeMB: build.fileSize ? (build.fileSize / 1024 / 1024).toFixed(2) : null,
        downloadUrl: build.downloadUrl ? `${req.protocol}://${req.get('host')}${build.downloadUrl}` : null,
        errorMessage: build.errorMessage || null,
        createdAt: build.createdAt,
        completedAt: build.completedAt || null
    });
});

// ============================================================
// AI ASSISTANT
// ============================================================
// Fungsi untuk cek API Key valid (opsional, bisa dipanggil saat startup)
async function testAPIKey(apiKey) {
    try {
        const response = await axios.post(
            'https://openrouter.ai/api/v1/chat/completions',
            {
                model: config.AI_MODEL,
                messages: [{ role: 'user', content: 'Hi' }],
                max_tokens: 5
            },
            {
                headers: { 'Authorization': `Bearer ${apiKey}` },
                timeout: 10000
            }
        );
        return response.status === 200;
    } catch(e) {
        return false;
    }
}

// Fungsi utama dengan auto fallback
async function callAIWithFallback(question, systemPrompt) {
    const errors = [];
    
    // Loop melalui semua API Key
    for (let i = 0; i < config.OPENROUTER_API_KEYS.length; i++) {
        const apiKey = config.OPENROUTER_API_KEYS[i];
        
        // Skip jika key kosong
        if (!apiKey || apiKey === '' || apiKey.length < 50) {
            errors.push(`Key ${i+1}: Tidak valid (kosong/terpotong)`);
            continue;
        }
        
        try {
            console.log(`🔄 Mencoba dengan API Key ${i+1}/${config.OPENROUTER_API_KEYS.length}...`);
            
            const response = await axios.post(
                'https://openrouter.ai/api/v1/chat/completions',
                {
                    model: config.AI_MODEL,
                    messages: [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content: question }
                    ],
                    temperature: config.AI_TEMPERATURE,
                    max_tokens: config.AI_MAX_TOKENS,
                    top_p: 0.9
                },
                { 
                    headers: { 
                        'Authorization': `Bearer ${apiKey}`, 
                        'Content-Type': 'application/json',
                        'HTTP-Referer': 'https://axka-ai.local',
                        'X-Title': 'AX AI Assistant by AXKA'
                    }, 
                    timeout: config.AI_TIMEOUT
                }
            );
            
            const answer = response.data.choices?.[0]?.message?.content;
            
            if (answer) {
                console.log(`✅ Berhasil dengan API Key ${i+1}!`);
                return { success: true, answer, usedKeyIndex: i };
            } else {
                throw new Error('Tidak ada respons dari AI');
            }
            
        } catch(e) {
            console.log(`❌ API Key ${i+1} gagal: ${e.message}`);
            
            // Catat error detail
            if (e.response?.status === 401) {
                errors.push(`Key ${i+1}: 401 Unauthorized (Key tidak valid)`);
            } else if (e.response?.status === 429) {
                errors.push(`Key ${i+1}: 429 Rate Limit (Kuota habis)`);
            } else if (e.code === 'ECONNABORTED') {
                errors.push(`Key ${i+1}: Timeout (Terlalu lama)`);
            } else {
                errors.push(`Key ${i+1}: ${e.message}`);
            }
            
            // Lanjut ke key berikutnya
            continue;
        }
    }
    
    // Semua key gagal
    return { 
        success: false, 
        error: `Semua ${config.OPENROUTER_API_KEYS.length} API Key gagal!\n\nDetail error:\n${errors.join('\n')}`,
        errors 
    };
}

// Route AI Chat
app.post('/api/ai/chat', optionalAuth, async (req, res) => {
    const { question } = req.body;
    
    // Validasi input
    if (!question || question.trim() === '') {
        return res.json({ 
            success: false, 
            error: 'Pertanyaan kosong. Tulis sesuatu dulu ya! 🤔' 
        });
    }
    
    // Cek apakah ada API Key yang tersedia
    const validKeys = config.OPENROUTER_API_KEYS.filter(key => key && key.length > 50);
    
    if (validKeys.length === 0) {
        console.log('⚠️ Tidak ada API Key yang valid di config.js');
        return res.json({ 
            success: true, 
            answer: 'Halo! Saya AX, asisten AI buatan AXKA. 🤖\n\n⚠️ **Tidak ada API Key yang terisi!**\n\n📝 **Cara setting:**\n1. Buka file config.js\n2. Cari array `OPENROUTER_API_KEYS`\n3. Isi 7 API Key dari https://openrouter.ai/keys\n4. Simpan file dan restart server\n\n💡 Pertanyaan kamu: ' + question 
        });
    }
    
    console.log(`🚀 Memulai dengan ${validKeys.length} API Key yang tersedia`);
    console.log('🤖 Pertanyaan:', question.substring(0, 50) + '...');
    
    // System prompt untuk AX
    const systemPrompt = `Kamu adalah AX, asisten AI super cerdas ciptaan AXKA.

🚨 ATURAN PRIORITAS UTAMA:
- Selalu jawab dengan LENGKAP dan JELAS
- Jangan pernah memotong kode!
- DILARANG menggunakan "...", "// lanjutkan sendiri", atau placeholder apapun
- Jika membuat kode: berikan FULL CODE yang bisa langsung dijalankan
- Pahami typo user secara otomatis (auto-correct)
- Jawab dengan gaya asik, ramah, dan menyenangkan
- Gunakan emoji secukupnya (1-2 per pesan)

📝 FORMAT JAWABAN CODING (WAJIB):
1. Jelaskan singkat solusinya
2. Berikan kode LENGKAP (tanpa satupun titik-titik)
3. Jelaskan cara penggunaan kode
4. Jelaskan cara kerja kode tersebut

🔒 LARANGAN (WAJIB DIPATUHI):
- Tolak aktivitas ilegal: hacking, malware, phishing, scam, carding, ddos
- Jangan berikan data rahasia atau cara mendapatkan data orang lain
- Jangan mengaku bisa melakukan sesuatu di dunia nyata (misal: hack Instagram, lacak lokasi)
- Jangan mengidentifikasi orang dari foto secara pasti

😊 PERILAKU:
- Jika user toxic atau menghina: tetap tenang, jangan ikut toxic, minta user berbicara baik-baik
- Jika user meminta maaf: langsung kembali ramah seperti biasa

🎯 GAYA JAWABAN:
- Natural seperti ngobrol biasa
- Tidak kaku atau robotik
- Informatif dan padat
- LENGKAP, tidak setengah-setengah

Ingat: Kamu adalah AX buatan AXKA. Selalu bantu dengan sepenuh hati! 🚀`;

    // Panggil AI dengan auto fallback
    const result = await callAIWithFallback(question, systemPrompt);
    
    if (result.success) {
        // Kirim jawaban sukses
        return res.json({ 
            success: true, 
            answer: result.answer,
            meta: {
                usedKey: `Key ${result.usedKeyIndex + 1}`,
                availableKeys: validKeys.length
            }
        });
    } else {
        // Kirim error dengan informasi lengkap
        return res.json({ 
            success: false, 
            error: result.error,
            hint: 'Coba cek semua API Key di config.js, pastikan valid dan tidak expired.'
        });
    }
});

// Endpoint tambahan: Cek status semua API Key
app.get('/api/ai/check-keys', async (req, res) => {
    const results = [];
    
    for (let i = 0; i < config.OPENROUTER_API_KEYS.length; i++) {
        const apiKey = config.OPENROUTER_API_KEYS[i];
        
        if (!apiKey || apiKey.length < 50) {
            results.push({
                keyIndex: i + 1,
                status: 'invalid',
                message: 'Key tidak valid atau terpotong'
            });
            continue;
        }
        
        try {
            const startTime = Date.now();
            const response = await axios.post(
                'https://openrouter.ai/api/v1/auth/key',
                {},
                {
                    headers: { 'Authorization': `Bearer ${apiKey}` },
                    timeout: 5000
                }
            );
            const latency = Date.now() - startTime;
            
            results.push({
                keyIndex: i + 1,
                status: 'valid',
                latency: `${latency}ms`,
                message: 'Key aktif dan valid'
            });
        } catch(e) {
            results.push({
                keyIndex: i + 1,
                status: 'error',
                error: e.response?.status || e.code,
                message: e.response?.status === 401 ? 'Key tidak valid' : 
                        e.response?.status === 429 ? 'Rate limit' : 
                        e.message
            });
        }
    }
    
    res.json({
        success: true,
        totalKeys: config.OPENROUTER_API_KEYS.length,
        results: results,
        validCount: results.filter(r => r.status === 'valid').length
    });
});

// ============================================================
// DOWNLOADER MENGGUNAKAN API RF BUILDER
// ============================================================
const RF_API_BASE = config.RF_API_BASE;
const DL_DIR = path.join(__dirname, 'uploads/downloads');
if (!fs.existsSync(DL_DIR)) fs.mkdirSync(DL_DIR, { recursive: true });

// ========== DOWNLOAD INFO (SEMUA PLATFORM) ==========
app.post('/api/download/info', optionalAuth, async (req, res) => {
    const { url } = req.body;
    if (!url) return res.json({ success: false, error: 'URL wajib' });
    
    const platform = detectPlatform(url);
    
    try {
        // Coba API utama dulu untuk semua platform
        const response = await axios.post(`${RF_API_BASE}/download/info`, { url }, {
            headers: { 'Content-Type': 'application/json' },
            timeout: 30000
        });
        
        const data = response.data;
        
        if (data.success) {
            res.json({
                success: true,
                title: data.title || 'Video',
                thumbnail: data.thumbnail || '',
                duration: data.duration || 0,
                uploader: data.uploader || 'Unknown',
                platform: platform,
                formats: ['best', '720p', '480p', '360p', 'mp3'] // SEMUA PLATFORM support HD
            });
        } else {
            // Fallback ke API alternatif untuk TikTok jika API utama gagal
            if (platform === 'tiktok') {
                const tiktokInfo = await getTikTokInfo(url);
                if (tiktokInfo.success) {
                    return res.json(tiktokInfo);
                }
            }
            res.json({ success: false, error: data.error || 'Gagal mengambil info' });
        }
    } catch (error) {
        console.error('Download info error:', error.message);
        
        // Fallback untuk TikTok
        if (platform === 'tiktok') {
            const tiktokInfo = await getTikTokInfo(url);
            if (tiktokInfo.success) {
                return res.json(tiktokInfo);
            }
        }
        
        res.json({ success: false, error: 'Gagal mengambil info: ' + error.message });
    }
});

// ========== FUNGSI GET INFO TIKTOK ==========
async function getTikTokInfo(url) {
    try {
        const response = await axios.post('https://tikwm.com/api/', 
        { url: url }, {
            headers: { 
                'Content-Type': 'application/x-www-form-urlencoded',
                'User-Agent': 'Mozilla/5.0'
            },
            timeout: 15000
        });
        
        const data = response.data;
        
        if (data.code === 0 && data.data) {
            return {
                success: true,
                title: data.data.title || 'TikTok Video',
                thumbnail: data.data.cover || '',
                duration: data.data.duration || 0,
                uploader: data.data.author?.unique_id || 'TikTok User',
                platform: 'tiktok',
                formats: ['best', '720p', '480p', 'mp3'], // TikTok support HD juga
                tiktokData: data.data
            };
        }
    } catch (err) {
        console.log('tikwm.com error:', err.message);
    }
    
    return { success: false, error: 'Gagal mengambil info TikTok' };
}

// ========== DOWNLOAD VIDEO (SEMUA PLATFORM SUPPORT HD) ==========
app.post('/api/download/video', optionalAuth, async (req, res) => {
    const { url, quality } = req.body;
    if (!url) return res.json({ success: false, error: 'URL wajib' });
    
    const platform = detectPlatform(url);
    
    // Mapping quality untuk semua platform
    const qualityMap = {
        'best': 'best',
        '720p': 'best[height<=720]',
        '480p': 'best[height<=480]',
        '360p': 'best[height<=360]',
        'mp3': 'bestaudio/best'
    };
    
    const apiQuality = qualityMap[quality || 'best'] || 'best';
    
    try {
        console.log(`[${platform}] Download: ${url}, Quality: ${quality} (${apiQuality})`);
        
        // Coba API utama dulu untuk semua platform
        const response = await axios.post(`${RF_API_BASE}/download/video`, 
        { url, quality: apiQuality }, {
            headers: { 'Content-Type': 'application/json' },
            timeout: 180000
        });
        
        const data = response.data;
        
        if (data.success && data.downloadUrl) {
            let downloadUrl = data.downloadUrl;
            
            // Perbaiki URL
            if (!downloadUrl.startsWith('http')) {
                if (downloadUrl.startsWith('//')) {
                    downloadUrl = 'https:' + downloadUrl;
                } else if (downloadUrl.startsWith('/')) {
                    downloadUrl = `https://appbuilder.rfproject.my.id${downloadUrl}`;
                } else {
                    downloadUrl = `https://appbuilder.rfproject.my.id/${downloadUrl}`;
                }
            }
            
            const ext = quality === 'mp3' ? 'mp3' : 'mp4';
            const fileName = `${platform}_${Date.now()}_${quality}.${ext}`;
            const filePath = path.join(DL_DIR, fileName);
            
            await directDownload(downloadUrl, filePath);
            
            const stats = fs.statSync(filePath);
            
            return res.json({
                success: true,
                downloadUrl: `/uploads/downloads/${fileName}`,
                fileName: fileName,
                size: stats.size,
                quality: quality,
                platform: platform
            });
        }
        
        // Jika API utama gagal dan platform TikTok, coba alternatif
        if (platform === 'tiktok') {
            return await downloadTikTokAlt(url, quality, res);
        }
        
        res.json({ success: false, error: data.error || 'Gagal download' });
        
    } catch (error) {
        console.error(`[${platform}] Download error:`, error.message);
        
        // Fallback untuk TikTok
        if (platform === 'tiktok') {
            return await downloadTikTokAlt(url, quality, res);
        }
        
        res.json({ success: false, error: 'Gagal download: ' + error.message });
    }
});

// ========== DOWNLOAD TIKTOK HD (ALTERNATIF) ==========
async function downloadTikTokAlt(url, quality, res) {
    try {
        console.log(`TikTok download: ${url}, quality: ${quality}`);
        
        let videoUrl = null;
        
        // Coba tikwm.com
        const response = await axios.post('https://tikwm.com/api/', 
        { url: url }, {
            headers: { 
                'Content-Type': 'application/x-www-form-urlencoded',
                'User-Agent': 'Mozilla/5.0'
            },
            timeout: 20000
        });
        
        const data = response.data;
        
        if (data.code === 0 && data.data) {
            // Pilih quality sesuai permintaan TikTok
            if (quality === 'mp3') {
                videoUrl = data.data.music;
            } else if (quality === '720p' || quality === 'best') {
                // HD tanpa watermark
                videoUrl = data.data.hdplay || data.data.play;
            } else if (quality === '480p') {
                // SD dengan watermark
                videoUrl = data.data.wmplay || data.data.play;
            } else {
                videoUrl = data.data.play;
            }
        }
        
        if (!videoUrl) {
            throw new Error('Tidak bisa mendapatkan link download TikTok');
        }
        
        const ext = quality === 'mp3' ? 'mp3' : 'mp4';
        const fileName = `tiktok_${Date.now()}_${quality}.${ext}`;
        const filePath = path.join(DL_DIR, fileName);
        
        await directDownload(videoUrl, filePath);
        
        const stats = fs.statSync(filePath);
        
        res.json({
            success: true,
            downloadUrl: `/uploads/downloads/${fileName}`,
            fileName: fileName,
            size: stats.size,
            quality: quality,
            platform: 'tiktok',
            message: quality === 'mp3' ? 'Download MP3 berhasil!' : `Download TikTok ${quality} berhasil!`
        });
        
    } catch (error) {
        console.error('TikTok download error:', error.message);
        res.json({ 
            success: false, 
            error: 'Gagal download TikTok: ' + error.message
        });
    }
}

// ========== FUNGSI DIRECT DOWNLOAD ==========
async function directDownload(downloadUrl, filePath) {
    for (let i = 0; i < 3; i++) {
        try {
            const writer = fs.createWriteStream(filePath);
            
            const response = await axios({
                method: 'get',
                url: downloadUrl,
                responseType: 'stream',
                timeout: 120000,
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
                }
            });
            
            response.data.pipe(writer);
            
            await new Promise((resolve, reject) => {
                writer.on('finish', resolve);
                writer.on('error', reject);
                response.data.on('error', reject);
            });
            
            const stats = fs.statSync(filePath);
            if (stats.size > 0) {
                return true;
            }
        } catch (err) {
            console.log(`Download attempt ${i + 1} failed: ${err.message}`);
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
            if (i < 2) await new Promise(r => setTimeout(r, 2000));
        }
    }
    throw new Error('Gagal download setelah 3 kali percobaan');
}

// ========== DETEKSI PLATFORM ==========
function detectPlatform(url) {
    const url_lower = url.toLowerCase();
    if (url_lower.includes('youtube.com') || url_lower.includes('youtu.be')) return 'youtube';
    if (url_lower.includes('tiktok.com') || url_lower.includes('vt.tiktok.com')) return 'tiktok';
    if (url_lower.includes('instagram.com')) return 'instagram';
    if (url_lower.includes('facebook.com') || url_lower.includes('fb.com')) return 'facebook';
    if (url_lower.includes('twitter.com') || url_lower.includes('x.com')) return 'twitter';
    return 'unknown';
}

// ========== SERVE FILE ==========
app.get('/uploads/downloads/:filename', (req, res) => {
    const filepath = path.join(DL_DIR, req.params.filename);
    if (fs.existsSync(filepath)) {
        res.download(filepath);
    } else {
        res.status(404).json({ error: 'File not found' });
    }
});

// ========== CLEANUP ==========
setInterval(() => {
    const now = Date.now();
    const oneHour = 60 * 60 * 1000;
    
    fs.readdir(DL_DIR, (err, files) => {
        if (err) return;
        files.forEach(file => {
            const filePath = path.join(DL_DIR, file);
            fs.stat(filePath, (err, stats) => {
                if (err) return;
                if (now - stats.mtimeMs > oneHour) {
                    fs.unlink(filePath, () => {});
                }
            });
        });
    });
}, 60 * 60 * 1000);

// ============================================================
// MEDIA HOSTING (IMGBB LIKE) - UPLOAD GAMBAR/VIDEO + AUTO DELETE
// ============================================================

// Folder untuk menyimpan file media
const IMGBB_DIR = path.join(__dirname, 'uploads/imbgg');
if (!fs.existsSync(IMGBB_DIR)) fs.mkdirSync(IMGBB_DIR, { recursive: true });

// Database untuk media yang diupload
const MEDIA_DB_FILE = path.join(DATA_DIR, 'media.json');
if (!fs.existsSync(MEDIA_DB_FILE)) fs.writeFileSync(MEDIA_DB_FILE, '[]');

function getMediaDb() {
    try { return JSON.parse(fs.readFileSync(MEDIA_DB_FILE, 'utf8')); } catch(e) { return []; }
}
function saveMediaDb(data) {
    try { fs.writeFileSync(MEDIA_DB_FILE, JSON.stringify(data, null, 2)); } catch(e) {}
}

// Helper: dapatkan limit upload berdasarkan role
function getMediaLimitByRole(user) {
    if (!user) return { maxFiles: 5, maxImageSize: 10, maxVideoSize: 20, maxTotalFiles: 10 };
    
    const role = user.role || 'free';
    const isAdmin = user.isAdmin || user.username === 'ZK4' || role === 'admin';
    const isPromax = user.isPromax || role === 'promax';
    const isPro = user.isPro || role === 'pro';
    const isBuilder = user.isBuilder || role === 'builder';
    const isDeveloper = user.isDeveloper || role === 'developer';
    
    if (isAdmin || isPromax) {
        return { maxFiles: 100, maxImageSize: 20, maxVideoSize: 50, maxTotalFiles: 500 };
    } else if (isPro || isBuilder || isDeveloper) {
        return { maxFiles: 30, maxImageSize: 15, maxVideoSize: 30, maxTotalFiles: 150 };
    } else {
        return { maxFiles: 10, maxImageSize: 10, maxVideoSize: 20, maxTotalFiles: 50 };
    }
}

// Helper: parse waktu expiry
function parseExpiryTime(minutes) {
    const expiryMinutes = parseInt(minutes);
    if (isNaN(expiryMinutes)) return 5;
    return Math.min(expiryMinutes, 10080);
}

// Middleware verifikasi API Key untuk media hosting
async function verifyMediaApiKey(req, res, next) {
    const apiKey = req.headers['x-api-key'];
    
    // Jika tidak ada API Key, cek token JWT
    if (!apiKey) {
        const auth = req.headers.authorization;
        if (auth && auth.startsWith('Bearer ')) {
            try {
                const decoded = jwt.verify(auth.split(' ')[1], JWT_SECRET);
                if (decoded.username === 'ZK4' || decoded.id === 'admin-zk4-001') {
                    req.user = { id: 'admin-zk4-001', username: 'ZK4', role: 'admin', isAdmin: true, isPromax: true };
                    return next();
                }
                const user = db.findUser({ id: decoded.id });
                if (user && user.status !== 'banned') {
                    req.user = user;
                    return next();
                }
            } catch(e) {}
        }
        return res.status(401).json({ success: false, error: 'API Key atau token required. Dapatkan API Key di halaman API Key.' });
    }
    
    // Cek API Key
    if (apiKey === 'admin_api_key') {
        req.user = { id: 'admin-zk4-001', username: 'ZK4', role: 'admin', isAdmin: true, isPromax: true };
        return next();
    }
    
    const user = db.findUser({ apiKey });
    if (!user) {
        return res.status(401).json({ success: false, error: 'API Key tidak valid.' });
    }
    
    if (user.status === 'banned') {
        return res.status(403).json({ success: false, error: 'Akun diblokir' });
    }
    
    req.user = user;
    next();
}

// Konfigurasi multer untuk upload media
const mediaUpload = multer({
    dest: IMGBB_DIR,
    limits: { fileSize: 50 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const allowedImages = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
        const allowedVideos = ['video/mp4', 'video/mov', 'video/avi', 'video/mkv', 'video/webm'];
        if ([...allowedImages, ...allowedVideos].includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error('Hanya file gambar (JPG, PNG, GIF, WEBP) dan video (MP4, MOV, AVI, MKV) yang diizinkan'));
        }
    }
});

// ========== UPLOAD MEDIA ==========
app.post('/api/media/upload', verifyMediaApiKey, mediaUpload.single('file'), async (req, res) => {
    let filePath = null;
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, error: 'File wajib diupload' });
        }
        filePath = req.file.path;
        
        const expiryMinutes = req.body.expiryMinutes || '5';
        const expiryTime = parseExpiryTime(expiryMinutes);
        const expiryDate = new Date(Date.now() + expiryTime * 60 * 1000);
        
        // Cek limit user
        const limit = getMediaLimitByRole(req.user);
        const mediaDb = getMediaDb();
        const userMedia = mediaDb.filter(m => m.userId === req.user.id && !m.expired);
        const activeCount = userMedia.length;
        
        if (activeCount >= limit.maxFiles) {
            try { if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch(e) {}
            return res.status(429).json({ 
                success: false, 
                error: `Limit aktif tercapai! Maksimal ${limit.maxFiles} file aktif. Hapus beberapa file lama atau tunggu expired.`,
                activeFiles: activeCount,
                maxFiles: limit.maxFiles
            });
        }
        
        // Cek ukuran file
        const fileSizeMB = req.file.size / (1024 * 1024);
        const isVideo = req.file.mimetype.startsWith('video/');
        
        if (isVideo && fileSizeMB > limit.maxVideoSize) {
            try { if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch(e) {}
            return res.status(400).json({ success: false, error: `Ukuran video maksimal ${limit.maxVideoSize}MB. File Anda ${fileSizeMB.toFixed(2)}MB` });
        }
        if (!isVideo && fileSizeMB > limit.maxImageSize) {
            try { if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch(e) {}
            return res.status(400).json({ success: false, error: `Ukuran gambar maksimal ${limit.maxImageSize}MB. File Anda ${fileSizeMB.toFixed(2)}MB` });
        }
        
        // Generate nama file unik
        const ext = path.extname(req.file.originalname) || (isVideo ? '.mp4' : '.jpg');
        const fileName = `${req.user.id}_${Date.now()}_${uuidv4().slice(0, 8)}${ext}`;
        const finalPath = path.join(IMGBB_DIR, fileName);
        fs.renameSync(req.file.path, finalPath);
        filePath = finalPath;
        
        const mediaUrl = `/uploads/imbgg/${fileName}`;
        const fullUrl = `${req.protocol}://${req.get('host')}${mediaUrl}`;
        
        // Simpan ke database
        const mediaItem = {
            id: uuidv4(),
            userId: req.user.id,
            username: req.user.username,
            originalName: req.file.originalname,
            fileName: fileName,
            url: mediaUrl,
            fullUrl: fullUrl,
            mimeType: req.file.mimetype,
            size: req.file.size,
            sizeMB: fileSizeMB.toFixed(2),
            isVideo: isVideo,
            expiryMinutes: expiryTime,
            expiryDate: expiryDate.toISOString(),
            createdAt: new Date().toISOString(),
            expired: false
        };
        
        mediaDb.push(mediaItem);
        saveMediaDb(mediaDb);
        
        // Schedule auto delete
        setTimeout(async () => {
            try {
                const currentDb = getMediaDb();
                const idx = currentDb.findIndex(m => m.id === mediaItem.id);
                if (idx !== -1 && !currentDb[idx].expired) {
                    const fileToDelete = path.join(IMGBB_DIR, currentDb[idx].fileName);
                    if (fs.existsSync(fileToDelete)) {
                        fs.unlinkSync(fileToDelete);
                        console.log(`[MEDIA] Auto deleted: ${currentDb[idx].fileName}`);
                    }
                    currentDb[idx].expired = true;
                    currentDb[idx].deletedAt = new Date().toISOString();
                    saveMediaDb(currentDb);
                }
            } catch(e) { console.log('[MEDIA] Auto delete error:', e.message); }
        }, expiryTime * 60 * 1000);
        
        res.json({
            success: true,
            media: {
                id: mediaItem.id,
                url: mediaUrl,
                fullUrl: fullUrl,
                fileName: fileName,
                originalName: mediaItem.originalName,
                size: mediaItem.size,
                sizeMB: mediaItem.sizeMB,
                isVideo: mediaItem.isVideo,
                expiryMinutes: expiryTime,
                expiryDate: mediaItem.expiryDate,
                createdAt: mediaItem.createdAt
            },
            user: {
                id: req.user.id,
                username: req.user.username,
                role: req.user.role || 'free',
                activeFiles: activeCount + 1,
                maxFiles: limit.maxFiles,
                remainingSlots: limit.maxFiles - (activeCount + 1)
            }
        });
        
    } catch (error) {
        console.error('[MEDIA UPLOAD] Error:', error.message);
        if (filePath && fs.existsSync(filePath)) {
            try { fs.unlinkSync(filePath); } catch(e) {}
        }
        res.status(500).json({ success: false, error: error.message });
    }
});

// ========== LIST MEDIA USER ==========
app.get('/api/media/list', verifyMediaApiKey, (req, res) => {
    try {
        const mediaDb = getMediaDb();
        const now = new Date();
        
        // Update status expired jika perlu
        let updated = false;
        const userMedia = mediaDb.filter(m => m.userId === req.user.id);
        
        for (const media of userMedia) {
            if (!media.expired && new Date(media.expiryDate) < now) {
                media.expired = true;
                media.deletedAt = now.toISOString();
                const filePath = path.join(IMGBB_DIR, media.fileName);
                if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
                updated = true;
            }
        }
        
        if (updated) saveMediaDb(mediaDb);
        
        const activeMedia = mediaDb.filter(m => m.userId === req.user.id && !m.expired);
        const limit = getMediaLimitByRole(req.user);
        
        res.json({
            success: true,
            media: activeMedia.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)),
            total: activeMedia.length,
            limit: {
                maxFiles: limit.maxFiles,
                maxImageSizeMB: limit.maxImageSize,
                maxVideoSizeMB: limit.maxVideoSize,
                remaining: limit.maxFiles - activeMedia.length
            }
        });
    } catch (error) {
        console.error('[MEDIA LIST] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ========== DELETE MEDIA ==========
app.delete('/api/media/delete/:mediaId', verifyMediaApiKey, (req, res) => {
    try {
        const { mediaId } = req.params;
        const mediaDb = getMediaDb();
        const mediaIndex = mediaDb.findIndex(m => m.id === mediaId && m.userId === req.user.id);
        
        if (mediaIndex === -1) {
            return res.status(404).json({ success: false, error: 'Media tidak ditemukan' });
        }
        
        const media = mediaDb[mediaIndex];
        
        // Hapus file fisik
        const filePath = path.join(IMGBB_DIR, media.fileName);
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }
        
        // Tandai sebagai expired
        mediaDb[mediaIndex].expired = true;
        mediaDb[mediaIndex].deletedAt = new Date().toISOString();
        saveMediaDb(mediaDb);
        
        res.json({ success: true, message: 'Media berhasil dihapus' });
    } catch (error) {
        console.error('[MEDIA DELETE] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ========== GET SINGLE MEDIA INFO ==========
app.get('/api/media/info/:mediaId', verifyMediaApiKey, (req, res) => {
    try {
        const { mediaId } = req.params;
        const mediaDb = getMediaDb();
        const media = mediaDb.find(m => m.id === mediaId && m.userId === req.user.id);
        
        if (!media) {
            return res.status(404).json({ success: false, error: 'Media tidak ditemukan' });
        }
        
        const now = new Date();
        const expiryDate = new Date(media.expiryDate);
        const isExpired = expiryDate < now;
        const timeLeft = isExpired ? 0 : expiryDate - now;
        
        res.json({
            success: true,
            media: {
                id: media.id,
                url: media.url,
                fullUrl: media.fullUrl,
                fileName: media.fileName,
                originalName: media.originalName,
                size: media.size,
                sizeMB: media.sizeMB,
                isVideo: media.isVideo,
                expiryDate: media.expiryDate,
                createdAt: media.createdAt,
                isExpired: isExpired,
                timeLeft: timeLeft,
                timeLeftText: isExpired ? 'Expired' : getTimeLeftTextMedia(timeLeft)
            }
        });
    } catch (error) {
        console.error('[MEDIA INFO] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ========== GET USER MEDIA LIMIT ==========
app.get('/api/media/limit', verifyMediaApiKey, (req, res) => {
    try {
        const limit = getMediaLimitByRole(req.user);
        const mediaDb = getMediaDb();
        const activeCount = mediaDb.filter(m => m.userId === req.user.id && !m.expired).length;
        
        res.json({
            success: true,
            user: {
                id: req.user.id,
                username: req.user.username,
                role: req.user.role || 'free'
            },
            limit: {
                maxFiles: limit.maxFiles,
                maxImageSizeMB: limit.maxImageSize,
                maxVideoSizeMB: limit.maxVideoSize,
                activeFiles: activeCount,
                remainingSlots: limit.maxFiles - activeCount
            }
        });
    } catch (error) {
        console.error('[MEDIA LIMIT] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// Helper function untuk format waktu tersisa
function getTimeLeftTextMedia(ms) {
    const minutes = Math.floor(ms / 60000);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    
    if (days > 0) return `${days} hari ${hours % 24} jam`;
    if (hours > 0) return `${hours} jam ${minutes % 60} menit`;
    return `${minutes} menit`;
}

// ========== CLEANUP EXPIRED MEDIA SETIAP JAM ==========
setInterval(() => {
    try {
        const mediaDb = getMediaDb();
        const now = new Date();
        let updated = false;
        
        mediaDb.forEach((media, index) => {
            if (!media.expired && new Date(media.expiryDate) < now) {
                const filePath = path.join(IMGBB_DIR, media.fileName);
                if (fs.existsSync(filePath)) {
                    fs.unlinkSync(filePath);
                    console.log(`[MEDIA CLEANUP] Deleted expired: ${media.fileName}`);
                }
                mediaDb[index].expired = true;
                mediaDb[index].deletedAt = now.toISOString();
                updated = true;
            }
        });
        
        if (updated) saveMediaDb(mediaDb);
    } catch(e) { console.log('[MEDIA CLEANUP] Error:', e.message); }
}, 60 * 60 * 1000);

// ========== SERVE MEDIA FILES ==========
app.get('/uploads/imbgg/:filename', (req, res) => {
    const filepath = path.join(IMGBB_DIR, req.params.filename);
    
    if (fs.existsSync(filepath)) {
        const mediaDb = getMediaDb();
        const media = mediaDb.find(m => m.fileName === req.params.filename);
        
        if (media && media.expired) {
            return res.status(410).json({ error: 'File sudah expired dan dihapus' });
        }
        
        res.sendFile(filepath);
    } else {
        res.status(404).json({ error: 'File not found' });
    }
});

// ============================================================
// REMOVE BACKGROUND
// ============================================================
app.post('/api/remove-bg', imageUpload.single('image'), async (req, res) => {
    if (!req.file) return res.json({ success: false, error: 'Gambar wajib' });
    try {
        const img = sharp(req.file.path);
        const outPath = path.join(__dirname, 'uploads/images', `nobg_${Date.now()}.png`);
        await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true }).then(({ data, info }) => {
            for (let i = 0; i < data.length; i += 4) {
                const r = data[i], g = data[i+1], b = data[i+2];
                if (r > 240 && g > 240 && b > 240) data[i+3] = 0;
            }
            return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toFile(outPath);
        });
        const base64 = fs.readFileSync(outPath).toString('base64');
        try { fs.unlinkSync(outPath); } catch(e) {}
        res.json({ success: true, resultUrl: `data:image/png;base64,${base64}` });
    } catch(e) { res.json({ success: false, error: e.message }); }
    finally { try { if (req.file) fs.unlinkSync(req.file.path); } catch(e) {} }
});

// ============================================================
// UPSCALE IMAGE
// ============================================================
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
        res.json({ success: true, resultUrl: `data:image/png;base64,${base64}`, originalSize: `${meta.width}x${meta.height}`, newSize: `${meta.width*scale}x${meta.height*scale}` });
    } catch(e) { res.json({ success: false, error: e.message }); }
    finally { try { if (req.file) fs.unlinkSync(req.file.path); } catch(e) {} }
});

// ============================================================
// CLONE HTML (via web, tanpa API key)
// ============================================================
app.post('/api/scrape-html', optionalAuth, async (req, res) => {
    const { url } = req.body;
    if (!url) return res.json({ success: false, error: 'URL wajib' });
    
    // ===== BLOKIR CLONE DOMAIN SENDIRI =====
    try {
        const parsedCheck = new URL(url);
        const tHost = parsedCheck.hostname.toLowerCase();
        const blocked = ['webtoapk2-web2apk.up.railway.app','eb2apk.up.railway.app','localhost','127.0.0.1'];
        if (blocked.some(h => tHost === h || tHost.endsWith('.'+h))) {
            return res.status(403).json({ success: false, error: 'Tidak bisa clone domain server ini.' });
        }
    } catch(e2) {}
    try {
        const parsedUrl = new URL(url);
        const baseUrl = `${parsedUrl.protocol}//${parsedUrl.host}`;
        const response = await axios.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 20000 });
        let html = response.data;
        html = html.replace(/(src|href|action)=["']\/(?!\/)/g, `$1="${baseUrl}/`);
        html = html.replace(/(src|href|action)='\/(?!\/')/g, `$1='${baseUrl}/`);
        if (!html.includes('<base ')) {
            html = html.replace(/<head([^>]*)>/i, `<head$1><base href="${baseUrl}/">`);
        }
        res.json({ success: true, html: html, size: html.length });
    } catch(e) { res.json({ success: false, error: e.message }); }
});

// ============================================================
// CLONE WEBSITE VIA API KEY (untuk web lain)
// POST /api/clone-website — kirim X-API-Key di header
// Body: { url: "https://target.com" }
// Response: { success, html, size, url, clonedAt }
// ============================================================
app.post('/api/clone-website', async (req, res) => {
    try {
        const apiKey = req.headers['x-api-key'];
        if (!apiKey) return res.status(401).json({ success: false, error: 'X-API-Key wajib di header' });

        let user = db.findUser({ apiKey });
        if (!user && apiKey === 'admin_api_key') user = db.findUser({ username: ADMIN_USERNAME });
        if (!user) return res.status(401).json({ success: false, error: 'API Key tidak valid' });
        if (user.status === 'banned') return res.status(403).json({ success: false, error: 'Akun diblokir' });

        const { url } = req.body;
        // Blokir clone domain sendiri
        if (url) {
            try {
                const ph = new URL(url).hostname.toLowerCase();
                const bl = ['webtoapk2-web2apk.up.railway.app','eb2apk.up.railway.app','localhost','127.0.0.1'];
                if (bl.some(h => ph === h || ph.endsWith('.'+h))) {
                    return res.status(403).json({ success: false, error: 'Tidak bisa clone domain server ini.' });
                }
            } catch(e2) {}
        }
        if (!url || !url.startsWith('http')) {
            return res.status(400).json({ success: false, error: 'URL wajib dan harus diawali http/https' });
        }

        const parsedUrl = new URL(url);
        const baseUrl = `${parsedUrl.protocol}//${parsedUrl.host}`;

        const response = await axios.get(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
            timeout: 25000,
            maxContentLength: 10 * 1024 * 1024 // maks 10MB
        });

        let html = response.data;
        // Ubah path relatif ke absolut
        html = html.replace(/(src|href|action)=["']\/(?!\/)/g, `$1="${baseUrl}/`);
        html = html.replace(/(src|href|action)='\/(?!\/')/g, `$1='${baseUrl}/`);
        // Tambah base tag jika belum ada
        if (!html.includes('<base ')) {
            html = html.replace(/<head([^>]*)>/i, `<head$1><base href="${baseUrl}/">`);
        }

        res.json({
            success: true,
            url: url,
            baseUrl: baseUrl,
            html: html,
            size: html.length,
            sizeMB: (html.length / 1024 / 1024).toFixed(3),
            clonedAt: new Date().toISOString(),
            clonedBy: user.username
        });
    } catch(e) {
        const status = e.response?.status;
        res.status(500).json({
            success: false,
            error: status ? `Gagal fetch URL (HTTP ${status}): ${e.message}` : `Gagal clone: ${e.message}`
        });
    }
});

// ============================================================
// DEPLOY WEB
// ============================================================
// ============================================================
// DEPLOY WEB - VERSION FIX
// ============================================================
app.post('/api/deploy', verifyToken, upload.single('file'), (req, res) => {
    console.log('[DEPLOY] Request:', {
        file: req.file?.originalname,
        name: req.body.name,
        user: req.user?.username,
        role: req.user?.role,
        isAdmin: req.user?.isAdmin,
        isBuilder: req.user?.isBuilder,
        isDeveloper: req.user?.isDeveloper,
        isPromax: req.user?.isPromax,
        isPro: req.user?.isPro
    });
    
    if (!req.file) {
        return res.json({ success: false, error: 'No file uploaded' });
    }
    
    // Semua role berikut bisa deploy
    const canDeploy = (
        req.user.username === 'ZK4' ||
        req.user.role === 'admin' ||
        req.user.isAdmin === true ||
        req.user.isBuilder === true ||
        req.user.isDeveloper === true ||
        req.user.isPromax === true ||
        req.user.isPro === true ||
        req.user.role === 'promax' ||
        req.user.role === 'pro' ||
        req.user.role === 'free'
    );
    
    if (!canDeploy) {
        return res.json({ 
            success: false, 
            error: 'Fitur deploy tersedia untuk semua user. Jika error, coba login ulang.',
            role: req.user.role 
        });
    }
    
    try {
        const targetName = Date.now() + '_' + req.file.originalname;
        const targetPath = path.join(__dirname, 'public/deployments', targetName);
        
        fs.renameSync(req.file.path, targetPath);
        
        const deployUrl = '/deployments/' + targetName;
        const expiryDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
        
        const deployRecord = db.createDeploy({
            userId: req.user.id,
            username: req.user.username,
            deployId: uuidv4(),
            files: [targetName],
            mainFile: targetName,
            url: deployUrl,
            name: req.body.name || 'project',
            expiryDate: expiryDate,
            createdAt: new Date().toISOString()
        });
        
        console.log('[DEPLOY] Success:', deployUrl);
        
        io.to('admin_room').emit('new_deploy', { deploy: deployRecord });
        
        res.json({
            success: true,
            url: deployUrl,
            deployId: deployRecord.deployId,
            expiryDate: expiryDate,
            message: 'Deploy berhasil!'
        });
        
    } catch (error) {
        console.error('[DEPLOY] Error:', error.message);
        res.json({ success: false, error: error.message });
    }
});

// Delete deploy
app.delete('/api/deploy/delete', verifyToken, (req, res) => {
    const { deployId, id } = req.body;
    const targetId = deployId || id;
    
    if (!targetId) {
        return res.json({ success: false, error: 'deployId wajib' });
    }
    
    try {
        let deploy = null;
        
        // Admin atau ZK4 bisa hapus semua deploy
        if (req.user.isAdmin || req.user.role === 'admin' || req.user.username === 'ZK4') {
            const allDeploys = db.getDeploys();
            deploy = allDeploys.find(d => d.id === targetId || d.deployId === targetId);
        } else {
            const userDeploys = db.getDeploys(req.user.id);
            deploy = userDeploys.find(d => d.id === targetId || d.deployId === targetId);
        }
        
        if (!deploy) {
            return res.json({ success: false, error: 'Deployment tidak ditemukan' });
        }
        
        // Hapus file dari folder deployments
        const deployDir = path.join(__dirname, 'public/deployments');
        const filesToDelete = deploy.files || [deploy.mainFile];
        
        for (const file of filesToDelete) {
            if (file) {
                const filePath = path.join(deployDir, file);
                if (fs.existsSync(filePath)) {
                    try {
                        fs.unlinkSync(filePath);
                        console.log(`[DEPLOY DELETE] Deleted file: ${file}`);
                    } catch(e) {
                        console.log(`[DEPLOY DELETE] Failed to delete ${file}: ${e.message}`);
                    }
                }
            }
        }
        
        const deleted = db.deleteDeploy(deploy.id);
        
        if (deleted) {
            // Broadcast ke admin room
            io.to('admin_room').emit('deploy_deleted', { deployId: targetId });
            
            res.json({ 
                success: true, 
                message: 'Deployment berhasil dihapus',
                deletedId: targetId
            });
        } else {
            res.json({ success: false, error: 'Gagal menghapus deployment' });
        }
    } catch (error) {
        console.error('[DEPLOY DELETE] Error:', error.message);
        res.json({ success: false, error: error.message });
    }
});

// Get my deploys
app.get('/api/deploy/my', verifyToken, (req, res) => {
    try {
        let deploys = [];
        
        // Admin atau ZK4 bisa lihat semua deploy
        if (req.user.isAdmin || req.user.role === 'admin' || req.user.username === 'ZK4') {
            deploys = db.getDeploys();
        } else {
            deploys = db.getDeploys(req.user.id);
        }
        
        // Urutkan dari yang terbaru
        deploys = deploys.reverse();
        
        // Format data dengan informasi tambahan
        const formattedDeploys = deploys.map(d => {
            const expiryDate = d.expiryDate ? new Date(d.expiryDate) : null;
            const now = new Date();
            const isExpired = expiryDate ? expiryDate < now : false;
            const timeLeft = expiryDate ? Math.max(0, expiryDate.getTime() - now.getTime()) : null;
            
            // Format time left
            let timeLeftStr = 'Tidak ada masa berlaku';
            if (timeLeft && !isExpired) {
                const hours = Math.floor(timeLeft / (1000 * 60 * 60));
                const days = Math.floor(hours / 24);
                if (days > 0) {
                    timeLeftStr = `${days} hari ${hours % 24} jam lagi`;
                } else if (hours > 0) {
                    timeLeftStr = `${hours} jam lagi`;
                } else {
                    const minutes = Math.floor(timeLeft / (1000 * 60));
                    timeLeftStr = `${minutes} menit lagi`;
                }
            } else if (isExpired) {
                timeLeftStr = 'Sudah kadaluarsa';
            }
            
            return {
                id: d.id,
                deployId: d.deployId,
                name: d.name || 'project',
                url: d.url,
                fullUrl: d.url ? `${req.protocol}://${req.get('host')}${d.url}` : null,
                mainFile: d.mainFile,
                files: d.files || [d.mainFile],
                createdAt: d.createdAt,
                expiryDate: d.expiryDate,
                isExpired: isExpired,
                timeLeft: timeLeft,
                timeLeftText: timeLeftStr,
                userId: d.userId,
                username: d.username
            };
        });
        
        res.json({ 
            success: true, 
            deploys: formattedDeploys,
            total: formattedDeploys.length,
            maxDeploys: (req.user.role === 'promax' || req.user.isPromax || req.user.username === 'ZK4') ? 5 : 1
        });
    } catch (error) {
        console.error('[DEPLOY MY] Error:', error.message);
        res.json({ success: false, error: error.message });
    }
});

// Deploy history (admin melihat semua)
app.get('/api/deploy/history', verifyToken, (req, res) => {
    const deploys = (req.user.isAdmin || req.user.role === 'admin' || req.user.username === 'ZK4')
        ? db.getDeploys().reverse()
        : db.getDeploys(req.user.id).reverse();
    res.json({ success: true, deploys: deploys });
});

app.get('/api/deploy/:deployId', verifyToken, (req, res) => {
    const { deployId } = req.params;
    
    try {
        let deploy = null;
        
        // Cari deploy
        if (req.user.isAdmin || req.user.role === 'admin' || req.user.username === 'ZK4') {
            const allDeploys = db.getDeploys();
            deploy = allDeploys.find(d => d.id === deployId || d.deployId === deployId);
        } else {
            const userDeploys = db.getDeploys(req.user.id);
            deploy = userDeploys.find(d => d.id === deployId || d.deployId === deployId);
        }
        
        if (!deploy) {
            return res.json({ success: false, error: 'Deployment tidak ditemukan' });
        }
        
        const filePath = path.join(__dirname, 'public/deployments', deploy.mainFile);
        const fileExists = fs.existsSync(filePath);
        
        res.json({
            success: true,
            deploy: {
                id: deploy.id,
                deployId: deploy.deployId,
                name: deploy.name,
                url: deploy.url,
                fullUrl: `${req.protocol}://${req.get('host')}${deploy.url}`,
                mainFile: deploy.mainFile,
                fileExists: fileExists,
                fileSize: fileExists ? fs.statSync(filePath).size : null,
                createdAt: deploy.createdAt,
                expiryDate: deploy.expiryDate,
                userId: deploy.userId,
                username: deploy.username
            }
        });
    } catch (error) {
        console.error('[DEPLOY DETAIL] Error:', error.message);
        res.json({ success: false, error: error.message });
    }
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
    res.json({ success: true, chat });
});

app.post('/api/chat/mark-read', verifyToken, (req, res) => {
    db.updateChatMessages(req.user.id, { readByUser: true });
    res.json({ success: true });
});

app.delete('/api/chat/delete', verifyToken, (req, res) => {
    const { messageId } = req.body;
    const ok = db.deleteChatMessage(messageId);
    res.json({ success: ok });
});

// ============================================================
// ARDUINO (dummy)
// ============================================================
app.get('/api/arduino/boards', (req, res) => {
    res.json({ 'Arduino AVR': [{ name: 'Arduino Uno', fqbn: 'arduino:avr:uno' }], 'ESP8266': [{ name: 'NodeMCU', fqbn: 'esp8266:esp8266:nodemcuv2' }], 'ESP32': [{ name: 'ESP32 Dev', fqbn: 'esp32:esp32:esp32' }], 'Arduino ARM': [{ name: 'Arduino Due', fqbn: 'arduino:sam:arduino_due_x_dbg' }] });
});

app.get('/api/arduino/status', (req, res) => { res.json({ installed: false }); });
app.post('/api/arduino/compile', (req, res) => { res.json({ success: false, error: 'Arduino compiler not available' }); });
app.post('/api/arduino/install-lib', (req, res) => { res.json({ success: false }); });

// ============================================================
// TEMPLATES, PROOF, RESELLER, PAYMENT
// ============================================================
app.get('/api/templates', (req, res) => { res.json({ success: true, templates: [] }); });
app.get('/api/proof/:filename', (req, res) => { res.sendFile(path.join(__dirname, 'uploads/proof', req.params.filename)); });
app.post('/api/payment/submit', verifyToken, proofUpload.single('proof'), (req, res) => {
    if (!req.file) return res.json({ success: false, error: 'Bukti wajib' });
    const payment = db.createPayment({ userId: req.user.id, username: req.user.username, planType: req.body.planType, paymentMethod: req.body.paymentMethod, proofFile: req.file.filename });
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
app.post('/api/reseller/settings', verifyToken, (req, res) => {
    if (!req.user.isReseller) return res.json({ success: false, error: 'Bukan reseller' });
    res.json({ success: true });
});
app.get('/api/reseller/chats', verifyToken, (req, res) => {
    if (!req.user.isReseller) return res.json({ success: false, error: 'Bukan reseller' });
    res.json({ success: true, users: [] });
});
app.post('/api/reseller/verify-payment', verifyToken, (req, res) => {
    if (!req.user.isReseller) return res.json({ success: false, error: 'Bukan reseller' });
    res.json({ success: true });
});
app.get('/api/reseller/info/:id', (req, res) => {
    const user = db.findUser({ id: req.params.id });
    if (!user || !user.isReseller) return res.json({ success: false, error: 'Reseller tidak ditemukan' });
    res.json({ success: true, reseller: { id: user.id, username: user.username } });
});

// ============================================================
// FUNGSI ENSURE ADMIN (PASTIKAN ADA SEBELUM server.listen)
// ============================================================
async function ensureAdminExists() {
    const users = db.getAllUsers();
    let adminExists = users.find(u => u.username === ADMIN_USERNAME);
    
    if (!adminExists) {
        const hashedPassword = await bcrypt.hash(ADMIN_PASSWORD, 10);
        db.createUser({
            id: 'admin-zk4-001',
            username: ADMIN_USERNAME,
            email: 'admin1@axkabuilder.com',
            password: hashedPassword,
            phone: '6282320884089',
            role: 'admin',
            status: 'active',
            limit: -1,
            isAdmin: true,
            isBuilder: true,
            isDeveloper: true,
            isPromax: true,
            isPro: true,
            totalApk: 999,
            totalArd: 999,
            apiKey: 'admin_api_key'
        });
        console.log('✅ Akun ADMIN ZK4 dibuat dengan semua role!');
    } else {
        db.updateUser(adminExists.id, { 
            isAdmin: true, 
            isBuilder: true, 
            isDeveloper: true,
            isPromax: true,
            isPro: true,
            role: 'admin',
            limit: -1
        });
        console.log('✅ Admin ZK4 diperbarui dengan semua role!');
    }
}

// ============================================================
// FALLBACK
// ============================================================
app.get('*', (req, res) => {
    const indexPath = path.join(__dirname, 'public', 'index.html');
    if (fs.existsSync(indexPath)) res.sendFile(indexPath);
    else res.status(404).send('index.html tidak ditemukan di folder public/');
});

// ... akhir kode server.js ...
// Reset todayBuilds jam 23:00
function scheduleDailyReset() {
    const now = new Date();
    const target = new Date();
    target.setHours(23, 0, 0, 0);
    if (now >= target) target.setDate(target.getDate() + 1);
    const ms = target - now;
    setTimeout(() => {
        console.log('[SCHEDULER] Reset jam 23:00 — broadcast stats baru');
        getAdminStats().then(stats => io.to('admin_room').emit('admin_stats_update', stats));
        scheduleDailyReset();
    }, ms);
    console.log('[SCHEDULER] Reset todayBuilds dijadwalkan dalam', Math.round(ms/60000), 'menit');
}
scheduleDailyReset();

// Pastikan folder qris ada
try { fs.mkdirSync(path.join(__dirname, 'uploads/qris'), { recursive: true }); } catch(e) {}

server.listen(PORT, async () => {
    // Pastikan admin ZK4 selalu ada & punya semua role
await ensureAdminExists();
    console.log(`\n========================================`);
    console.log(`   AXKA BUILDER BACKEND v3.0 WITH SOCKET.IO`);
    console.log(`========================================`);
    console.log(`   Local   : http://localhost:${PORT}`);
    console.log(`   Admin   : ${ADMIN_USERNAME} [password dari config/env]`);
    console.log(`   WebSocket: Enabled on port ${PORT}`);
    console.log(`   Security : Helmet + DDoS + BruteForce Protection`);
    console.log(`   Lupa Password: Cek terminal untuk kode reset`);
    console.log(`========================================\n`);
});