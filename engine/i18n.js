/* engine/i18n.js — Full EN / VI / JA Auto-Locale Engine (no 8 KB cap) */
(function initCockpitI18n() {
  'use strict';
  const DICT = Object.freeze({
    en: {
      studioTitle: 'Cockpit & Theme Studio',
      tabThemes: 'Themes & Packs',
      tabTelemetry: 'Telemetry & Swarm',
      tabVfx: 'VFX & Audio',
      tabForge: 'OKLCH Forge',
      tabDoctor: 'Doctor',
      ctxLabel: 'Context',
      cacheLabel: 'Cache',
      speedLabel: 'Speed',
      paceLabel: '7d Pace',
      compactBtn: '/compact',
      privacyOn: 'Privacy Shield ON (Alt+Shift+P)',
      privacyOff: 'Privacy Shield OFF',
      showcaseRunning: 'Showcase Director (15s)',
      focusOn: 'Deep Focus ON',
      focusOff: 'Deep Focus OFF',
      envProd: 'PRODUCTION WORKSPACE',
      envStaging: 'STAGING WORKSPACE',
      swarmIdle: 'Swarm idle',
      dropPackHint: 'Drop a .agytheme v3.0 file or image here',
      close: 'Close',
    },
    vi: {
      studioTitle: 'Buồng Lái & Xưởng Giao Diện',
      tabThemes: 'Giao diện & Gói',
      tabTelemetry: 'Chỉ số & Swarm',
      tabVfx: 'Hiệu ứng & Âm thanh',
      tabForge: 'Lò Rèn OKLCH',
      tabDoctor: 'Chẩn đoán',
      ctxLabel: 'Ngữ cảnh',
      cacheLabel: 'Cache',
      speedLabel: 'Tốc độ',
      paceLabel: 'Nhịp 7 ngày',
      compactBtn: '/compact',
      privacyOn: 'Khiên Che Mật ĐANG BẬT (Alt+Shift+P)',
      privacyOff: 'Đã tắt Khiên Che Mật',
      showcaseRunning: 'Đạo diễn Trailer (15 giây)',
      focusOn: 'Tập trung sâu ĐANG BẬT',
      focusOff: 'Đã tắt Tập trung sâu',
      envProd: 'MÔI TRƯỜNG PRODUCTION',
      envStaging: 'MÔI TRƯỜNG STAGING',
      swarmIdle: 'Swarm đang nghỉ',
      dropPackHint: 'Thả tệp gói .agytheme v3.0 hoặc ảnh nền vào đây',
      close: 'Đóng',
    },
    ja: {
      studioTitle: 'コックピット＆テーマスタジオ',
      tabThemes: 'テーマ＆パック',
      tabTelemetry: 'テレメトリ＆Swarm',
      tabVfx: 'エフェクト＆音声',
      tabForge: 'OKLCH鍛造',
      tabDoctor: '診断',
      ctxLabel: 'コンテキスト',
      cacheLabel: 'キャッシュ',
      speedLabel: '速度',
      paceLabel: '7日ペース',
      compactBtn: '/compact',
      privacyOn: 'プライバシーシールド ON (Alt+Shift+P)',
      privacyOff: 'プライバシーシールド OFF',
      showcaseRunning: 'ショーケース演出 (15秒)',
      focusOn: '集中モード ON',
      focusOff: '集中モード OFF',
      envProd: '本番環境ワークスペース',
      envStaging: 'ステージング環境',
      swarmIdle: 'Swarm 待機中',
      dropPackHint: '.agytheme v3.0 または画像をここにドロップ',
      close: '閉じる',
    },
  });

  let activeLang = 'en';

  function resolveLang(pref) {
    if (pref && pref !== 'auto' && DICT[pref]) return pref;
    const nav = (typeof navigator !== 'undefined' && navigator.language) ? navigator.language.toLowerCase() : 'en';
    if (nav.startsWith('vi')) return 'vi';
    if (nav.startsWith('ja')) return 'ja';
    return 'en';
  }

  function setLang(pref) {
    activeLang = resolveLang(pref);
    return activeLang;
  }

  function t(key) {
    const pack = DICT[activeLang] || DICT.en;
    return pack[key] || DICT.en[key] || key;
  }

  if (typeof window !== 'undefined') {
    window.__AGY_COCKPIT_I18N__ = Object.freeze({ DICT, resolveLang, setLang, getLang: () => activeLang, t });
  }
})();
