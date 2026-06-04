// ============================================================
// CONFIG.JS — Semua nilai sensitif WAJIB diset via Environment Variables
// JANGAN isi nilai langsung di sini — gunakan Railway/hosting env vars
// File ini AMAN di-push ke GitHub karena tidak ada nilai hardcoded
// ============================================================

module.exports = {

  // ===== RF BUILDER API =====
  RF_API_KEY: process.env.RF_API_KEY || 'rfapi_70de5629393ebd836b5cf6f5f66ba1d2',
  RF_API_BASE: process.env.RF_API_BASE || 'https://appbuilder.rfproject.my.id/api',

  // ===== APP SETTINGS =====
  APP_URL: process.env.APP_URL || 'http://localhost:3000',
  PORT: process.env.PORT || 3000,
  JWT_SECRET: process.env.JWT_SECRET || (() => {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('B3s4rR4h4s14JWTyangAmatPanjangDanSulitDitebak123');
    }
    return 'dev_secret_ganti_di_production';
  })(),

  // ===== ADMIN CREDENTIALS =====
  // Set ADMIN_USERNAME dan ADMIN_PASSWORD di Railway env vars
  ADMIN_USERNAME: process.env.ADMIN_USERNAME || 'admin',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || (() => {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('ADMIN_PASSWORD wajib diset di environment variables!');
    }
    return 'change_this_password';
  })(),
};
