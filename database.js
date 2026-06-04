// database.js - AXKA Builder Database Handler
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_FILES = {
    users: path.join(DATA_DIR, 'users.json'),
    payments: path.join(DATA_DIR, 'payments.json'),
    builds: path.join(DATA_DIR, 'builds.json'),
    chats: path.join(DATA_DIR, 'chats.json'),
    deploys: path.join(DATA_DIR, 'deploys.json'),
    settings: path.join(DATA_DIR, 'settings.json'),
    analysis: path.join(DATA_DIR, 'analysis.json'),
};

Object.values(DB_FILES).forEach(f => {
    if (!fs.existsSync(f)) fs.writeFileSync(f, '[]');
});

if (fs.readFileSync(DB_FILES.settings, 'utf8') === '[]') {
    fs.writeFileSync(DB_FILES.settings, JSON.stringify({
        web_apk_limit: 5,
        web_ard_limit: 5,
        web_dl_limit: 10
    }, null, 2));
}

function readDB(name) {
    try { return JSON.parse(fs.readFileSync(DB_FILES[name], 'utf8')); }
    catch(e) { return name === 'settings' ? {} : []; }
}

function writeDB(name, data) {
    fs.writeFileSync(DB_FILES[name], JSON.stringify(data, null, 2));
}

const db = {
    findUser: (query) => {
        const users = readDB('users');
        return users.find(u => {
            if (query.id && u.id === query.id) return true;
            if (query.email && u.email === query.email) return true;
            if (query.username && u.username === query.username) return true;
            if (query.apiKey && u.apiKey === query.apiKey) return true;
            return false;
        });
    },
    getAllUsers: () => readDB('users'),
    createUser: (data) => {
        const users = readDB('users');
        const newUser = {
            id: data.id || uuidv4(),
            username: data.username,
            email: data.email,
            password: data.password,
            phone: data.phone || '',
            role: data.role || 'free',
            status: data.status || 'active',
            limit: data.limit !== undefined ? data.limit : 5,
            dailyUsed: 0,
            lastUsedDate: null,
            limitResetAt: null,
            totalApk: data.totalApk || 0,
            totalArd: 0,
            isReseller: data.isReseller || false,
            isBuilder: data.isBuilder || false,
            isDeveloper: data.isDeveloper || false,
            isAdmin: data.isAdmin || false,
            isPro: data.isPro || false,
            isPromax: data.isPromax || false,
            proExpiry: data.proExpiry || null,
            proExpiryDate: data.proExpiryDate || null,
            apiKey: data.apiKey || null,
            apiUsedToday: 0,
            apiLastUsedDate: null,
            totalApiBuilds: 0,
            createdAt: data.createdAt || new Date().toISOString()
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
        const payment = { id: uuidv4(), ...data, status: 'pending', createdAt: new Date().toISOString() };
        payments.push(payment);
        writeDB('payments', payments);
        return payment;
    },
    updatePayment: (id, updates) => {
        const payments = readDB('payments');
        const idx = payments.findIndex(p => p.id === id);
        if (idx === -1) return null;
        payments[idx] = { ...payments[idx], ...updates };
        writeDB('payments', payments);
        return payments[idx];
    },

    getBuilds: (userId) => {
        const builds = readDB('builds');
        return userId ? builds.filter(b => b.userId === userId) : builds;
    },
    createBuild: (data) => {
        const builds = readDB('builds');
        const build = { id: uuidv4(), ...data, createdAt: new Date().toISOString() };
        builds.push(build);
        if (builds.length > 1000) builds.splice(0, builds.length - 1000);
        writeDB('builds', builds);
        return build;
    },
    deleteBuild: (buildId) => {
        const builds = readDB('builds');
        const idx = builds.findIndex(b => b.buildId === buildId || b.id === buildId);
        if (idx === -1) return false;
        builds.splice(idx, 1);
        writeDB('builds', builds);
        return true;
    },

    getChats: (userId) => {
        const chats = readDB('chats');
        return userId ? chats.filter(c => c.userId === userId) : chats;
    },
    getAllChats: () => readDB('chats'),
    createChat: (data) => {
        const chats = readDB('chats');
        const chat = { id: uuidv4(), ...data, createdAt: new Date().toISOString() };
        chats.push(chat);
        writeDB('chats', chats);
        return chat;
    },
    updateChatMessages: (userId, updates) => {
        const chats = readDB('chats');
        chats.forEach((c, i) => { if (c.userId === userId) chats[i] = { ...c, ...updates }; });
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

    getDeploys: (userId) => {
        const deploys = readDB('deploys');
        return userId ? deploys.filter(d => d.userId === userId) : deploys;
    },
    createDeploy: (data) => {
        const deploys = readDB('deploys');
        const deploy = { id: uuidv4(), ...data, createdAt: new Date().toISOString() };
        deploys.push(deploy);
        writeDB('deploys', deploys);
        return deploy;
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
    updateSettings: (key, value) => {
        const settings = readDB('settings');
        settings[key] = value;
        writeDB('settings', settings);
        return settings;
    },

    getAnalysis: (userId) => {
        const analysis = readDB('analysis');
        return userId ? analysis.filter(a => a.userId === userId) : analysis;
    },
    createAnalysis: (data) => {
        const analysis = readDB('analysis');
        const item = { id: uuidv4(), ...data, createdAt: new Date().toISOString() };
        analysis.push(item);
        if (analysis.length > 1000) analysis.splice(0, analysis.length - 1000);
        writeDB('analysis', analysis);
        return item;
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

module.exports = db;
