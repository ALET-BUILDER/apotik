// ============================================================
// CONFIG.JS — SEMUA DATA SENSITIF ADA DI SINI
// JANGAN UPLOAD FILE INI KE GITHUB!
// Tambahkan "config.js" ke .gitignore
// Di Railway, set sebagai environment variables untuk keamanan ekstra
// ============================================================

module.exports = {

  // ===== FIREBASE ADMIN (Server-side) =====
  // Dipakai oleh server.js untuk Firebase Admin SDK
  FIREBASE_DATABASE_URL: process.env.FIREBASE_DATABASE_URL || 'https://databasekey-89582-default-rtdb.asia-southeast1.firebasedatabase.app',

  // ===== FIREBASE CLIENT CONFIG (untuk kontrol.html) =====
  // Endpoint ini hanya bisa diakses setelah login admin
  FIREBASE_CLIENT_CONFIG: {
    apiKey: process.env.FIREBASE_API_KEY || 'AIzaSyCur6gBwdwFWyg-LgMUXY-VJBYBoN-VpYM',
    authDomain: process.env.FIREBASE_AUTH_DOMAIN || 'databasekey-89582.firebaseapp.com',
    databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://databasekey-89582-default-rtdb.asia-southeast1.firebasedatabase.app',
    projectId: process.env.FIREBASE_PROJECT_ID || 'databasekey-89582',
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || 'databasekey-89582.firebasestorage.app',
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || '792942093450',
    appId: process.env.FIREBASE_APP_ID || '1:792942093450:web:0dc27f405cf220deed3973',
    measurementId: process.env.FIREBASE_MEASUREMENT_ID || 'G-2KPYN11JZ6'
  },

  // ===== OPENROUTER AI KEYS =====
  OPENROUTER_API_KEYS: [
    process.env.OPENROUTER_KEY_1 || '',
    process.env.OPENROUTER_KEY_2 || '',
    process.env.OPENROUTER_KEY_3 || '',
    process.env.OPENROUTER_KEY_4 || '',
    process.env.OPENROUTER_KEY_5 || '',
    process.env.OPENROUTER_KEY_6 || '',
    process.env.OPENROUTER_KEY_7 || '',
  ].filter(k => k.length > 10),

  AI_MODEL: process.env.AI_MODEL || 'deepseek/deepseek-r1-distill-llama-70b:free',
  AI_TEMPERATURE: 0.7,
  AI_MAX_TOKENS: 4000,
  AI_TIMEOUT: 60000,

  // ===== RF BUILDER API =====
  RF_API_KEY: process.env.RF_API_KEY || 'rfapi_70de5629393ebd836b5cf6f5f66ba1d2',
  RF_API_BASE: process.env.RF_API_BASE || 'https://appbuilder.rfproject.my.id/api',

  // ===== APP SETTINGS =====
  APP_URL: process.env.APP_URL || 'https://webtoapk2-web2apk.up.railway.app',
  PORT: process.env.PORT || 3000,
  JWT_SECRET: process.env.JWT_SECRET || 'axkabuilder_super_secret_please_change_in_production_2025',

  // ===== ADMIN CREDENTIALS =====
  // Ubah password di sini atau set environment variable ADMIN_PASSWORD di Railway
  ADMIN_USERNAME: process.env.ADMIN_USERNAME || 'ZK4',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'Asiafone2011',
};
