// BandMixer Mk2 - Authentic Desktop Design Mobile Controller
(function () {
  'use strict';

  // Keep native text editing/paste, but suppress selection menus on app controls.
  function preventControlSelection(event) {
    if (!event.target.closest?.('input:not([type="range"]), textarea, [contenteditable="true"]')) {
      event.preventDefault();
    }
  }
  document.addEventListener('selectstart', preventControlSelection);
  document.addEventListener('contextmenu', preventControlSelection);

  // 1. 5 Official Band Themes (Faithful to Desktop Version)
  const THEMES = [
    {
      id: 'mygo',
      name: 'MyGO!!!!!',
      primaryColor: '#3388BB',
      speedPalette: ['#7777AA', '#77BBDD', '#77DD77', '#FFBB12', '#FF8899']
    },
    {
      id: 'ave-mujica',
      name: 'Ave Mujica',
      primaryColor: '#881144',
      speedPalette: ['#335566', '#7799CC', '#779977', '#BB9955', '#AA4477']
    },
    {
      id: 'yumemita',
      name: '夢限大みゅーたいぷ',
      primaryColor: '#FF7788',
      speedPalette: ['#4477CC', '#9977CC', '#FF7799', '#FFEE55', '#EE5577']
    },
    {
      id: 'millsage',
      name: 'millsage',
      primaryColor: '#AA22EE',
      speedPalette: ['#5555FF', '#77FFFF', '#99FF99', '#EE99EE', '#FF4444']
    },
    {
      id: 'dumb-rock',
      name: '一家Dumb Rock!',
      primaryColor: '#FFAA33',
      speedPalette: ['#448888', '#9999FF', '#22CCFF', '#FF7700', '#FF55AA']
    }
  ];

  let currentThemeIdx = 0;
  const savedThemeId = localStorage.getItem('bandmixer_theme') || 'mygo';
  const foundIdx = THEMES.findIndex(t => t.id === savedThemeId);
  if (foundIdx !== -1) currentThemeIdx = foundIdx;

  function hexToRgb(hex) {
    const clean = hex.replace('#', '');
    const num = parseInt(clean, 16);
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  }

  function getSpeedColor(speed, theme) {
    const anchors = [
      [0.5, hexToRgb(theme.speedPalette[0])],
      [0.75, hexToRgb(theme.speedPalette[1])],
      [1.0, hexToRgb(theme.speedPalette[2])],
      [1.25, hexToRgb(theme.speedPalette[3])],
      [1.5, hexToRgb(theme.speedPalette[4])]
    ];
    const clamped = Math.max(0.5, Math.min(1.5, speed));
    let lower = anchors[0];
    let upper = anchors[anchors.length - 1];
    for (let i = 0; i < anchors.length - 1; i++) {
      if (clamped >= anchors[i][0] && clamped <= anchors[i + 1][0]) {
        lower = anchors[i];
        upper = anchors[i + 1];
        break;
      }
    }
    const span = upper[0] - lower[0];
    const t = span <= 0 ? 0 : (clamped - lower[0]) / span;
    const r = Math.round(lower[1][0] + (upper[1][0] - lower[1][0]) * t);
    const g = Math.round(lower[1][1] + (upper[1][1] - lower[1][1]) * t);
    const b = Math.round(lower[1][2] + (upper[1][2] - lower[1][2]) * t);
    return `rgb(${r}, ${g}, ${b})`;
  }

  function updateThemeSpeedBlocks() {
    const theme = THEMES[currentThemeIdx];
    const blocks = document.querySelectorAll('.speed-block');
    blocks.forEach(btn => {
      const val = parseFloat(btn.dataset.val);
      btn.style.setProperty('--block-color', getSpeedColor(val, theme));
    });
    const curSpeed = currentTrack?.settings?.speed || 1.0;
    if (typeof updateSpeedUI === 'function') {
      updateSpeedUI(curSpeed);
    }
  }

  function applyTheme(idx) {
    currentThemeIdx = (idx + THEMES.length) % THEMES.length;
    const theme = THEMES[currentThemeIdx];
    document.documentElement.setAttribute('data-theme', theme.id);
    localStorage.setItem('bandmixer_theme', theme.id);
    updateThemeSpeedBlocks();
  }

  // 2. Native AndroidBridge Interface
  const Bridge = window.AndroidBridge || {
    getLibraryView: () => JSON.stringify({
      tracks: [], selectedId: null, coverPath: null, masterVolume: 1.0,
      job: { active: false, stage: '', detail: '', progress: null }, root: ''
    }),
    selectTrack: (id) => console.log('[Bridge Mock] selectTrack', id),
    convertTrackToFlac: (id) => console.log('[Bridge Mock] convertTrackToFlac', id),
    setSettings: (id, s) => console.log('[Bridge Mock] setSettings', id, s),
    previewStemGain: (id, i, gain, muted) => console.log('[Bridge Mock] previewStemGain', id, i, gain, muted),
    setMasterVolume: (v) => console.log('[Bridge Mock] setMasterVolume', v),
    play: () => console.log('[Bridge Mock] play'),
    pause: () => console.log('[Bridge Mock] pause'),
    setLoopRange: (id, a, b, active) => console.log('[Bridge Mock] setLoopRange', id, a, b, active),
    seek: (s) => console.log('[Bridge Mock] seek', s),
    pickAndSeparateAudio: () => alert('오디오 파일 선택기가 실행됩니다.'),
    startYoutubeSeparation: (url) => console.log('[Bridge Mock] startYoutubeSeparation', url),
    cancelSeparation: () => console.log('[Bridge Mock] cancelSeparation'),
    deleteTrack: (id) => confirm('곡을 삭제하시겠습니까?'),
    renameTrack: (id, t) => console.log('[Bridge Mock] renameTrack', id, t),
    updateFourthLabel: (id, l) => console.log('[Bridge Mock] updateFourthLabel', id, l)
  };

  // State
  let currentView = null;
  let currentTrack = null;
  let isPlaying = false;
  let isSeeking = false;
  let currentMasterVol = 1.0;
  let abLoop = { a: null, b: null, active: false };
  let playbackPosition = 0;
  let playbackReady = false;
  let playbackDuration = 0;

  // DOM Helpers
  function el(id) { return document.getElementById(id); }
  function text(id, val) { const e = el(id); if (e) e.textContent = val; }
  function time(sec) {
    if (isNaN(sec) || sec < 0) sec = 0;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  // Fixed SVG paths avoid Android emoji and symbol font substitutions.
  const CONTROL_ICON_PATHS = {
    "play": "<path d=\"m9 5 11 7-11 7Z\" fill=\"currentColor\" stroke=\"none\"/>",
    "pause": "<rect x=\"6\" y=\"5\" width=\"4\" height=\"14\" rx=\"1\" fill=\"currentColor\" stroke=\"none\"/><rect x=\"14\" y=\"5\" width=\"4\" height=\"14\" rx=\"1\" fill=\"currentColor\" stroke=\"none\"/>",
    "restart": "<path d=\"M5 5v14m14-14L8 12l11 7Z\"/>",
    "repeat": "<path d=\"m17 2 4 4-4 4M3 11V8a2 2 0 0 1 2-2h16M7 22l-4-4 4-4m14-1v3a2 2 0 0 1-2 2H3\"/>",
    "menu": "<path d=\"M4 6h16M4 12h16M4 18h16\"/>",
    "close": "<path d=\"m6 6 12 12M18 6 6 18\"/>",
    "edit": "<path d=\"m16 3 5 5-12 12H4v-5Zm-2 2 5 5\"/>",
    "plus": "<path d=\"M12 5v14M5 12h14\"/>",
    "music": "<path d=\"M9 18V5l12-2v13M9 9l12-2\"/><ellipse cx=\"6\" cy=\"18\" rx=\"3\" ry=\"3\"/><ellipse cx=\"18\" cy=\"16\" rx=\"3\" ry=\"3\"/>"
};
  function getControlIconSvg(name) {
    return '<svg class="control-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + CONTROL_ICON_PATHS[name] + '</svg>';
  }

  // Authentic Desktop Instrument Vector Icons
  function getStemIconSvg(id) {
    switch (id) {
      case 'vocals':
        return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/></svg>`;
      case 'drums':
        return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 2 8 8"/><path d="m22 2-8 8"/><ellipse cx="12" cy="9" rx="10" ry="5"/><path d="M7 13.4v7.9"/><path d="M12 14v8"/><path d="M17 13.4v7.9"/><path d="M2 9v8a10 5 0 0 0 20 0V9"/></svg>`;
      case 'bass':
        return `<svg viewBox="-35 220 400 400" aria-hidden="true" focusable="false" fill="currentColor" stroke="currentColor" stroke-width="8" stroke-linejoin="round"><path d="M68.635,513.758l-16.047,16.047l-7.385-7.385l16.047-16.047L68.635,513.758z M70.965,516.073l-16.047,16.048l7.385,7.385l16.047-16.047L70.965,516.073z M80.688,525.765L64.64,541.813l7.386,7.386l16.048-16.048L80.688,525.765z M74.366,551.555l7.385,7.387l16.051-16.046l-7.385-7.387L74.366,551.555z M612,28.05c-0.021,10.689-6.912,19.605-17.149,22.186l-2.91,0.734c-2.638,0.666-4.917,2.407-6.253,4.775l-34.084,60.421c-2.75,4.527-7.587,7.229-12.943,7.229c-2.336,0-4.601-0.512-6.735-1.52c-2.865-1.354-6.066-2.069-9.255-2.069c-5.784,0-11.223,2.252-15.313,6.342l-8.001,8.001L238.443,400.651c-3.314,7.421-2.811,13.382,1.526,17.718c6.215,6.217,17.009,5.694,33-1.598c0.631-0.273,1.498-0.689,2.749-1.315c5.096-2.493,10.363-2.388,14.875,0.281c5.362,3.171,8.91,9.732,9.26,17.123c0.421,8.874-2.922,16.546-10.517,24.141c-8.877,8.878-29.309,18.901-44.109,24.789c-14.553,5.796-25.327,18.304-28.818,33.457c-5.274,22.95-12.89,41.103-22.637,53.956c-3.195,5.407-7.084,10.417-11.564,14.896C167.995,598.313,149.1,606.142,129,606.144c-0.002,0-0.009,0-0.012,0C108.891,606.146,90,598.32,75.791,584.11l-53.747-53.749C7.828,516.146-0.001,497.246,0,477.144c0.002-20.1,7.83-38.997,22.044-53.209c4.16-4.161,8.776-7.803,13.783-10.88l-0.221-0.207l6.89-3.46c5.333-2.556,10.923-4.479,16.624-5.722l32.552-11.176c21.921-7.537,38.886-24.268,46.543-45.898c10.112-28.591,23.34-48.16,40.437-59.823c0.269-0.183,0.788-0.584,1.522-1.144c32.149-24.478,54.388-29.959,66.105-16.292c1.804,2.107,2.596,4.754,2.29,7.658c-1.052,9.994-16.042,22.718-32.083,34.979c-1.388,1.059-2.584,1.974-3.128,2.428c-4.006,3.345-8.238,10.7-8.579,18.291c-0.227,5.037,1.25,9.183,4.387,12.32c2.751,2.751,6.523,4.188,11.26,4.294l248.65-241.79c2.29-2.218,4.001-4.99,4.953-8.022l1.567-4.989c1.689-5.377,5.248-9.945,10.036-12.903l5.072-3.993l-4.282-5.928c-1.689-2.338-1.164-5.603,1.175-7.292c2.337-1.688,5.604-1.164,7.291,1.175l4.03,5.58l15.746-12.393l-4.291-5.938c-1.689-2.338-1.163-5.603,1.176-7.292c2.337-1.688,5.604-1.164,7.291,1.175l4.038,5.59l15.694-12.352l-4.537-6.281c-1.689-2.338-1.163-5.603,1.174-7.292c2.341-1.688,5.603-1.164,7.292,1.175l4.285,5.932l15.731-12.381l-4.617-6.392c-1.689-2.338-1.163-5.603,1.175-7.292c2.336-1.688,5.604-1.164,7.291,1.175l4.365,6.042l3.901-3.071c4.473-3.697,9.771-5.69,15.229-5.69c1.901,0,3.811,0.243,5.678,0.721C605.559,9.141,612.019,17.569,612,28.05z"/></svg>`;
      case 'guitar':
      case 'other':
      default:
        return `<svg viewBox="60 210 400 400" aria-hidden="true" focusable="false" fill="currentColor" stroke="currentColor" stroke-width="8" stroke-linejoin="round"><path d="M700.383,6.596C698.093,2.527,693.838,0,689.279,0c-2.255,0-4.517,0.637-6.536,1.843l-12.723,7.592l-1.777-4.237c-1.054-2.512-3.831-3.983-6.432-3.172c-2.981,0.931-4.449,4.189-3.271,7l2.436,5.806l-6.835,4.078l-1.776-4.236c-1.053-2.51-3.829-3.983-6.429-3.172c-2.981,0.93-4.452,4.189-3.272,7l2.437,5.807l-6.841,4.082l-1.77-4.233c-1.051-2.512-3.824-3.988-6.426-3.182c-2.983,0.926-4.457,4.184-3.282,6.997l2.432,5.815l-6.834,4.079l-1.769-4.232c-1.051-2.512-3.824-3.988-6.425-3.182c-2.983,0.925-4.457,4.183-3.281,6.995l2.431,5.814l-6.836,4.08l-1.778-4.247c-1.051-2.512-3.825-3.986-6.426-3.179c-2.983,0.927-4.456,4.186-3.279,6.998l2.438,5.824l-6.835,4.078l-1.776-4.244c-1.052-2.511-3.828-3.987-6.428-3.177c-2.982,0.928-4.454,4.186-3.277,6.998l2.438,5.822l-4.778,2.852l-4.422,14.073c-1.012,3.223-2.831,6.168-5.258,8.521L353.602,294.492c-5.65,5.473-14.542,6.445-20.859,1.758c-0.649-0.481-1.262-1.01-1.839-1.587c-9.84-9.84-5.578-18.726-5.091-19.651l0.29-0.602c0.031-0.079,3.244-7.904,10.491-17.243c6.214-8.001,6.751-18.784,1.367-27.472c-5.268-8.502-14.939-12.73-24.579-10.788c-1.157,0.219-2.246,0.543-3.25,0.969c-26.204,11.197-45.847,36.161-60.049,76.314c-8.96,25.311-28.806,44.884-54.444,53.698l-37.761,12.955c-6.505,1.417-12.876,3.606-18.945,6.509l-7.394,2.882l0.708,0.708c-6.181,3.672-11.862,8.087-16.954,13.18c-16.11,16.111-25.072,37.467-25.288,60.217c-0.226,23.603,9.586,46.199,26.277,62.891l61.274,61.273c16.834,16.834,38.946,25.251,61.059,25.251s44.225-8.417,61.059-25.251c5.144-5.145,9.615-10.91,13.29-17.141c14.006-18.441,21.924-44.003,26.104-62.228c4.101-17.826,16.776-32.542,33.903-39.362c17.075-6.796,40.627-18.346,50.808-28.526c8.635-8.635,12.432-17.322,11.951-27.337c-0.396-8.291-4.356-15.636-10.337-19.166c-4.979-2.939-10.796-3.045-16.414-0.288c-1.299,0.649-2.387,1.17-3.212,1.535c-18.891,8.606-31.708,9.153-39.183,1.678c-6.834-6.835-4.709-15.82-1.656-22.237c1.878-3.946,4.481-7.506,7.535-10.633l226.047-231.559l8.026-8.026c4.075-4.076,9.452-6.716,15.205-7.059c6.664-0.397,12.997,2.016,17.671,6.69l4.694,4.695l56.006-92.192C702.53,15.36,702.632,10.595,700.383,6.596z"/></svg>`;
    }
  }

  // 3. One-Click Sequential Theme Rotation
  const themeToggleBtn = el('theme-toggle');
  if (themeToggleBtn) {
    themeToggleBtn.addEventListener('click', () => {
      applyTheme(currentThemeIdx + 1);
    });
  }

  // 4. Sidebar Off-Canvas Drawer Control
  const layoutEl = el('layout');
  const sidebarToggleBtn = el('sidebar-toggle');
  const sidebarBackdrop = el('sidebar-backdrop');

  function openSidebar() {
    layoutEl.classList.remove('sidebar-collapsed');
    sidebarToggleBtn.setAttribute('aria-expanded', 'true');
    if (sidebarBackdrop) sidebarBackdrop.style.display = 'block';
  }
  function closeSidebar() {
    layoutEl.classList.add('sidebar-collapsed');
    sidebarToggleBtn.setAttribute('aria-expanded', 'false');
    if (sidebarBackdrop) sidebarBackdrop.style.display = 'none';
  }

  if (sidebarToggleBtn) {
    sidebarToggleBtn.addEventListener('click', () => {
      if (layoutEl.classList.contains('sidebar-collapsed')) {
        openSidebar();
      } else {
        closeSidebar();
      }
    });
  }
  if (sidebarBackdrop) {
    sidebarBackdrop.addEventListener('click', closeSidebar);
  }
  const sidebarCloseBtn = el('sidebar-close');
  if (sidebarCloseBtn) {
    sidebarCloseBtn.addEventListener('click', closeSidebar);
  }

  // 5. YouTube Modal Dialog (Strict Hidden-on-Boot Behavior)
  const youtubeDialog = el('youtube-dialog');
  const addYoutubeBtn = el('add-youtube');
  let youtubeUrlInput = el('youtube-url');
  const youtubeCloseBtn = el('youtube-close');
  const youtubeConfirmBtn = el('youtube-confirm');

  if (Bridge.supportsYoutubeQueue && youtubeUrlInput) {
    const input = document.createElement('textarea');
    input.id = 'youtube-url'; input.className = youtubeUrlInput.className;
    input.rows = 4; input.placeholder = '유튜브 링크를 한 줄에 하나씩 입력하세요.';
    input.setAttribute('aria-label', '유튜브 링크');
    youtubeUrlInput.replaceWith(input); youtubeUrlInput = input;
    if (youtubeConfirmBtn) youtubeConfirmBtn.textContent = '대기열에 추가';
    el('queue-resume')?.addEventListener('click', () => Bridge.resumeYouTubeQueue());
  }
  if (addYoutubeBtn && youtubeDialog) {
    addYoutubeBtn.addEventListener('click', () => {
      closeSidebar();
      if (youtubeUrlInput) youtubeUrlInput.value = '';
      if (typeof youtubeDialog.showModal === 'function') {
        youtubeDialog.showModal();
      } else {
        youtubeDialog.setAttribute('open', '');
      }
      if (youtubeUrlInput) youtubeUrlInput.focus();
    });
  }

  function closeYoutubeModal() {
    if (!youtubeDialog) return;
    if (typeof youtubeDialog.close === 'function') {
      youtubeDialog.close();
    } else {
      youtubeDialog.removeAttribute('open');
    }
  }

  if (youtubeCloseBtn) youtubeCloseBtn.addEventListener('click', closeYoutubeModal);
  if (youtubeDialog) {
    youtubeDialog.addEventListener('click', (e) => {
      if (e.target === youtubeDialog) closeYoutubeModal();
    });
  }

  if (youtubeConfirmBtn) {
    youtubeConfirmBtn.addEventListener('click', () => {
      const url = (youtubeUrlInput?.value || '').trim();
      if (!url) {
        alert('유튜브 링크를 입력해 주세요.');
        return;
      }
      closeYoutubeModal();
      Bridge.startYoutubeSeparation(url);
    });
  }

  // 6. Source Audio Pick & Cancel
  const addSourceBtn = el('add-source');
  if (addSourceBtn) {
    addSourceBtn.addEventListener('click', () => {
      closeSidebar();
      Bridge.pickAndSeparateAudio();
    });
  }

  const cancelJobBtn = el('cancel');
  if (cancelJobBtn) {
    cancelJobBtn.addEventListener('click', () => {
      Bridge.cancelSeparation();
    });
  }

  // 7. Transport & Playback Controls
  const playBtn = el('play');
  const restartBtn = el('restart');
  const repeatBtn = el('repeat');
  const seekSlider = el('seek');

  if (playBtn) {
    playBtn.addEventListener('click', () => {
      if (isPlaying) Bridge.pause(); else Bridge.play();
    });
  }
  if (restartBtn) {
    restartBtn.addEventListener('click', () => Bridge.seek(0));
  }
  if (repeatBtn) {
    repeatBtn.addEventListener('click', () => {
      if (!currentTrack?.settings) return;
      currentTrack.settings.looping = !currentTrack.settings.looping;
      repeatBtn.classList.toggle('active', currentTrack.settings.looping);
      repeatBtn.setAttribute('aria-pressed', String(currentTrack.settings.looping));
      saveSettingsDebounced();
    });
  }
  if (seekSlider) {
    seekSlider.addEventListener('touchstart', () => { isSeeking = true; }, { passive: true });
    seekSlider.addEventListener('mousedown', () => { isSeeking = true; });
    const releaseSeek = () => { isSeeking = false; };
    // Scrolling, interruption, or a tap without a changed value may never emit `change`.
    seekSlider.addEventListener('touchcancel', releaseSeek, { passive: true });
    window.addEventListener('pointercancel', releaseSeek);
    window.addEventListener('pointerup', releaseSeek);
    window.addEventListener('touchend', releaseSeek, { passive: true });
    window.addEventListener('mouseup', releaseSeek);
    window.addEventListener('blur', releaseSeek);
    document.addEventListener('visibilitychange', () => { if (document.hidden) releaseSeek(); });
    seekSlider.addEventListener('change', () => {
      isSeeking = false;
      Bridge.seek(parseFloat(seekSlider.value));
    });
  }

  function updateABVisuals() {
    const usable = Boolean(currentTrack && playbackReady);
    ['a', 'b'].forEach(point => {
      const value = abLoop[point];
      const button = el(`ab-set-${point}`);
      button.disabled = !usable;
      button.textContent = value === null ? `${point.toUpperCase()} 설정` : `${point.toUpperCase()}: ${time(value)}`;
      button.classList.toggle('active', value !== null);
      const marker = el(`ab-marker-${point}`);
      marker.hidden = value === null || playbackDuration <= 0;
      marker.disabled = !usable;
      marker.style.left = `${playbackDuration > 0 ? value / playbackDuration * 100 : 0}%`;
    });
    const valid = abLoop.a !== null && abLoop.b !== null && abLoop.b > abLoop.a;
    el('ab-toggle').disabled = !usable || !valid;
    el('ab-toggle').checked = abLoop.active;
    el('ab-toggle').setAttribute('aria-checked', String(abLoop.active));
    el('ab-clear').hidden = abLoop.a === null && abLoop.b === null;
    text('ab-status', valid ? `${time(abLoop.a)} ~ ${time(abLoop.b)}${abLoop.active ? ' 반복' : ' 구간 설정됨'}` : '');
    const range = el('ab-range');
    range.hidden = !valid;
    range.style.left = `${valid && playbackDuration > 0 ? abLoop.a / playbackDuration * 100 : 0}%`;
    range.style.width = `${valid && playbackDuration > 0 ? (abLoop.b - abLoop.a) / playbackDuration * 100 : 0}%`;
  }
  function applyABLoop() {
    if (currentTrack) Bridge.setLoopRange(currentTrack.id, abLoop.a ?? 0, abLoop.b ?? 0, abLoop.active);
    updateABVisuals();
  }
  ['a', 'b'].forEach(point => {
    el(`ab-set-${point}`).addEventListener('click', () => {
      if (!currentTrack || !playbackReady) return;
      abLoop[point] = Math.max(0, Math.min(playbackDuration, playbackPosition));
      if (abLoop.a !== null && abLoop.b !== null && abLoop.a >= abLoop.b) {
        abLoop[point === 'a' ? 'b' : 'a'] = null;
      }
      abLoop.active = abLoop.a !== null && abLoop.b !== null;
      applyABLoop();
    });
    const marker = el(`ab-marker-${point}`);
    let drag = null;
    marker.addEventListener('pointerdown', event => {
      if (!currentTrack || !playbackReady || (event.button !== undefined && event.button !== 0)) return;
      event.preventDefault();
      event.stopPropagation();
      drag = { id: event.pointerId, x: event.clientX, moved: false, trackId: currentTrack.id };
      marker.setPointerCapture(event.pointerId);
    });
    marker.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId || drag.trackId !== currentTrack?.id) return;
      if (Math.abs(event.clientX - drag.x) > 3) drag.moved = true;
      if (!drag.moved) return;
      const rect = el('seek-track-wrapper').getBoundingClientRect();
      if (rect.width <= 0 || playbackDuration <= 0) return;
      let seconds = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * playbackDuration;
      if (point === 'a') seconds = Math.min(seconds, abLoop.b === null ? playbackDuration : Math.max(0, abLoop.b - 0.05));
      else seconds = Math.max(seconds, abLoop.a === null ? 0 : Math.min(playbackDuration, abLoop.a + 0.05));
      abLoop[point] = seconds;
      updateABVisuals();
    });
    marker.addEventListener('pointerup', event => {
      if (!drag || drag.id !== event.pointerId) return;
      if (drag.trackId === currentTrack?.id) {
        if (drag.moved) applyABLoop();
        else if (abLoop[point] !== null) Bridge.seek(abLoop[point]);
      }
      drag = null;
    });
    const cancelDrag = () => { if (drag) { drag = null; applyABLoop(); } };
    marker.addEventListener('pointercancel', cancelDrag);
    marker.addEventListener('lostpointercapture', cancelDrag);
    marker.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (playbackReady && abLoop[point] !== null) Bridge.seek(abLoop[point]);
      }
    });
  });
  el('ab-toggle').addEventListener('change', () => {
    abLoop.active = playbackReady && abLoop.a !== null && abLoop.b !== null && abLoop.b > abLoop.a && el('ab-toggle').checked;
    applyABLoop();
  });
  el('ab-clear').addEventListener('click', () => {
    abLoop = { a: null, b: null, active: false };
    applyABLoop();
  });

  // 8. Speed Segmented Blocks (0.5x ~ 1.5x)
  function updateSpeedUI(speed) {
    speed = Math.max(0.5, Math.min(1.5, Math.round(speed * 10) / 10));
    const speedLabel = el('speed-label');
    if (speedLabel) {
      speedLabel.textContent = `${speed.toFixed(1)}×`;
      const theme = THEMES[currentThemeIdx];
      const activeColor = getSpeedColor(speed, theme);
      speedLabel.style.background = activeColor.replace('rgb', 'rgba').replace(')', ', 0.16)');
      speedLabel.style.color = activeColor;
      speedLabel.style.borderColor = activeColor;
    }

    const blocks = document.querySelectorAll('.speed-block');
    blocks.forEach(btn => {
      const val = parseFloat(btn.dataset.val);
      btn.classList.toggle('active', Math.abs(val - speed) < 0.05);
    });

    const marks = document.querySelectorAll('.speed-mark');
    marks.forEach(mark => {
      const s = parseFloat(mark.dataset.speed);
      mark.classList.toggle('active', Math.abs(s - speed) < 0.05);
    });
  }

  let currentSelectedSpeed = 1.0;

  function applySpeed(speed) {
    speed = Math.max(0.5, Math.min(1.5, Math.round(speed * 10) / 10));
    currentSelectedSpeed = speed;
    if (currentTrack?.settings) {
      currentTrack.settings.speed = speed;
      saveSettingsDebounced();
    }
    updateSpeedUI(speed);
  }

  function setSpeedFromEvent(e) {
    const container = el('speed-blocks');
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const clientX = e.clientX ?? (e.touches && e.touches[0] ? e.touches[0].clientX : undefined) ?? (e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientX : undefined);
    if (clientX === undefined) return;
    const ratio = Math.max(0, Math.min(0.9999, (clientX - rect.left) / rect.width));
    const stepIndex = Math.min(10, Math.floor(ratio * 11));
    const steppedSpeed = Math.round((0.5 + stepIndex * 0.1) * 10) / 10;
    applySpeed(steppedSpeed);
  }

  // Individual Speed Block Click Support
  document.querySelectorAll('.speed-block').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const val = parseFloat(btn.dataset.val);
      if (!isNaN(val)) applySpeed(val);
    });
  });

  let isSpeedDragging = false;
  let speedPointerStartX = 0;
  const speedBlocksContainer = el('speed-blocks');
  if (speedBlocksContainer) {
    const onSpeedMove = (e) => {
      if (isSpeedDragging) {
        if (e.cancelable) e.preventDefault();
        setSpeedFromEvent(e);
      }
    };
    const onSpeedUp = () => {
      if (isSpeedDragging) {
        isSpeedDragging = false;
        window.removeEventListener('pointermove', onSpeedMove);
        window.removeEventListener('pointerup', onSpeedUp);
        window.removeEventListener('pointercancel', onSpeedUp);
        window.removeEventListener('touchmove', onSpeedMove);
        window.removeEventListener('touchend', onSpeedUp);
        window.removeEventListener('touchcancel', onSpeedUp);
        window.removeEventListener('mousemove', onSpeedMove);
        window.removeEventListener('mouseup', onSpeedUp);
      }
    };

    speedBlocksContainer.addEventListener('pointerdown', (e) => {
      isSpeedDragging = true;
      speedPointerStartX = e.clientX;
      try { speedBlocksContainer.setPointerCapture(e.pointerId); } catch (_) {}
      setSpeedFromEvent(e);
      window.addEventListener('pointermove', onSpeedMove, { passive: false });
      window.addEventListener('pointerup', onSpeedUp);
      window.addEventListener('pointercancel', onSpeedUp);
    });

    speedBlocksContainer.addEventListener('touchstart', (e) => {
      isSpeedDragging = true;
      setSpeedFromEvent(e);
      window.addEventListener('touchmove', onSpeedMove, { passive: false });
      window.addEventListener('touchend', onSpeedUp);
      window.addEventListener('touchcancel', onSpeedUp);
    }, { passive: false });
  }

  document.querySelectorAll('.speed-mark').forEach(mark => {
    mark.addEventListener('click', () => {
      const s = parseFloat(mark.dataset.speed);
      if (!isNaN(s)) applySpeed(s);
    });
  });

  // 9. Master Volume Staircase Bar System
  function updateMasterBarsUI(volume) {
    volume = Math.max(0, Math.min(1, volume));
    currentMasterVol = volume;
    text('master-label', `${Math.round(volume * 100)}%`);
    const bars = document.querySelectorAll('.master-staircase-bars .m-bar');
    const total = bars.length;
    const activeCount = volume <= 0 ? 0 : Math.max(1, Math.round(volume * total));
    bars.forEach((bar, idx) => {
      bar.classList.toggle('active', idx < activeCount);
    });
    const masterContainer = el('master-bars');
    if (masterContainer) {
      masterContainer.setAttribute('aria-valuenow', String(Math.round(volume * 100)));
    }
  }

  function applyMasterVolume(pct) {
    pct = Math.max(0, Math.min(1, Math.round(pct * 100) / 100));
    updateMasterBarsUI(pct);
    Bridge.setMasterVolume(pct);
  }

  function setMasterFromEvent(e) {
    const container = el('master-bars');
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const clientX = e.clientX ?? (e.touches && e.touches[0] ? e.touches[0].clientX : undefined) ?? (e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientX : undefined);
    if (clientX === undefined) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const steppedVolume = Math.round(ratio * 100) / 100;
    applyMasterVolume(steppedVolume);
  }

  let isMasterDragging = false;
  const masterBarsContainer = el('master-bars');
  if (masterBarsContainer) {
    const onMasterMove = (e) => {
      if (isMasterDragging) {
        if (e.cancelable) e.preventDefault();
        setMasterFromEvent(e);
      }
    };
    const onMasterUp = () => {
      if (isMasterDragging) {
        isMasterDragging = false;
        window.removeEventListener('pointermove', onMasterMove);
        window.removeEventListener('pointerup', onMasterUp);
        window.removeEventListener('pointercancel', onMasterUp);
        window.removeEventListener('touchmove', onMasterMove);
        window.removeEventListener('touchend', onMasterUp);
        window.removeEventListener('touchcancel', onMasterUp);
        window.removeEventListener('mousemove', onMasterMove);
        window.removeEventListener('mouseup', onMasterUp);
      }
    };

    masterBarsContainer.addEventListener('pointerdown', (e) => {
      isMasterDragging = true;
      try { masterBarsContainer.setPointerCapture(e.pointerId); } catch (_) {}
      setMasterFromEvent(e);
      window.addEventListener('pointermove', onMasterMove, { passive: false });
      window.addEventListener('pointerup', onMasterUp);
      window.addEventListener('pointercancel', onMasterUp);
    });

    masterBarsContainer.addEventListener('touchstart', (e) => {
      isMasterDragging = true;
      setMasterFromEvent(e);
      window.addEventListener('touchmove', onMasterMove, { passive: false });
      window.addEventListener('touchend', onMasterUp);
      window.addEventListener('touchcancel', onMasterUp);
    }, { passive: false });
  }

  // Debounced Settings Saver
  let settingsTimer = null;
  function saveSettingsDebounced() {
    if (!currentTrack) return;
    clearTimeout(settingsTimer);
    const id = currentTrack.id;
    const settings = JSON.stringify(currentTrack.settings);
    settingsTimer = setTimeout(() => { Bridge.setSettings(id, settings); }, 50);
  }

  // 10. Authentic 2x2 Mixer Card Renderer (Faithful to Desktop Version)
  function renderMixer(track) {
    const mixerEl = el('mixer');
    if (!mixerEl) return;
    mixerEl.replaceChildren();

    const stemNames = ['VOCALS', 'DRUMS', 'BASS', (track?.fourthLabel === '기타' ? 'GUITAR' : 'OTHER')];
    const stemIds = ['vocals', 'drums', 'bass', (track?.fourthLabel === '기타' ? 'guitar' : 'other')];

    stemNames.forEach((name, i) => {
      const stemId = stemIds[i];
      const gain = track?.settings?.gains ? Math.max(0, Math.min(1, track.settings.gains[i])) : 1.0;
      const isMuted = track?.settings?.muted ? track.settings.muted[i] : false;
      const initialPct = Math.round(gain * 100);

      // Card Container with authentic theme classes
      const card = document.createElement('div');
      card.className = `stem stem-${i} ${isMuted ? 'muted' : ''}`;
      card.style.setProperty('--stem-volume', `${initialPct}%`);

      // Top Header: Left = Icon Box + English Badge, Right = Volume Percentage
      const top = document.createElement('header');
      top.className = 'stem-top';

      const headerLeft = document.createElement('div');
      headerLeft.className = 'stem-header-left';

      const iconBox = document.createElement('div');
      iconBox.className = 'stem-icon';
      iconBox.innerHTML = getStemIconSvg(stemId);

      const meta = document.createElement('div');
      meta.className = 'stem-meta';

      const badge = document.createElement('small');
      badge.className = 'stem-badge';
      badge.textContent = name;
      meta.append(badge);

      headerLeft.append(iconBox, meta);

      const volumeOut = document.createElement('output');
      volumeOut.className = 'stem-volume';
      volumeOut.textContent = `${initialPct}%`;

      top.append(headerLeft, volumeOut);

      // Middle: Horizontal Slider Rail
      const sliderGroup = document.createElement('div');
      sliderGroup.className = 'stem-slider-group';

      const sliderRail = document.createElement('div');
      sliderRail.className = 'stem-slider-rail';

      const sliderVisual = document.createElement('div');
      sliderVisual.className = 'stem-slider-visual';
      const sliderFill = document.createElement('div');
      sliderFill.className = 'stem-slider-fill';
      sliderVisual.append(sliderFill);

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.min = '0';
      slider.max = '1';
      slider.step = '0.01';
      slider.value = String(gain);
      slider.className = 'stem-slider-input';
      slider.setAttribute('aria-label', `${name} 볼륨`);

      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = 'stem-slider-handle';
      handle.tabIndex = -1;
      handle.setAttribute('aria-hidden', 'true');
      handle.disabled = !track;
      slider.disabled = !track;
      function updateHandle(value) {
        card.style.setProperty('--stem-position', `calc(${value * 100}% + ${12 - value * 24}px)`);
      }
      updateHandle(gain);
      let drag = null;
      handle.addEventListener('pointerdown', event => {
        if (!track || (event.button !== undefined && event.button !== 0)) return;
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, value: Number(slider.value), horizontal: false };
        handle.setPointerCapture(event.pointerId);
      });
      handle.addEventListener('pointermove', event => {
        if (!drag || event.pointerId !== drag.id || currentTrack?.id !== track.id) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!drag.horizontal) {
          if (Math.abs(dx) < 6 || Math.abs(dx) <= Math.abs(dy)) return;
          drag.horizontal = true;
        }
        if (event.cancelable) event.preventDefault();
        const travel = sliderRail.getBoundingClientRect().width - 24;
        if (travel <= 0) return;
        slider.value = String(Math.max(0, Math.min(1, Math.round((drag.value + dx / travel) * 100) / 100)));
        slider.dispatchEvent(new Event('input'));
      });
      const finishDrag = () => { drag = null; };
      handle.addEventListener('pointerup', finishDrag);
      handle.addEventListener('pointercancel', finishDrag);
      handle.addEventListener('lostpointercapture', finishDrag);

      // Bottom section: Mute Toggle + 0% / 50% / 100% Presets
      const bottom = document.createElement('div');
      bottom.className = 'stem-bottom';

      const muteBtn = document.createElement('button');
      muteBtn.type = 'button';
      muteBtn.className = `mute ${isMuted ? 'active' : ''}`;
      muteBtn.textContent = isMuted ? 'MUTED' : 'MUTE';
      muteBtn.setAttribute('aria-pressed', String(isMuted));

      const quickGroup = document.createElement('div');
      quickGroup.className = 'stem-quick-group';
      const presetButtons = [];

      function updatePresets(currentGain, muted) {
        presetButtons.forEach(btn => {
          const pVal = parseFloat(btn.dataset.preset);
          const isActive = !muted && Math.abs(currentGain - pVal) < 0.02;
          btn.classList.toggle('active', isActive);
          btn.setAttribute('aria-pressed', String(isActive));
        });
      }

      [0, 50, 100].forEach(p => {
        const qBtn = document.createElement('button');
        qBtn.type = 'button';
        qBtn.className = 'stem-quick-btn';
        qBtn.dataset.preset = String(p / 100);
        qBtn.textContent = `${p}%`;
        qBtn.addEventListener('click', () => {
          const val = p / 100;
          slider.value = String(val);
          updateHandle(val);
          const pct = Math.round(val * 100);
          volumeOut.textContent = `${pct}%`;
          card.style.setProperty('--stem-volume', `${pct}%`);
          if (track?.settings?.gains) {
            track.settings.gains[i] = val;
            Bridge.previewStemGain(track.id, i, val, Boolean(track.settings.muted?.[i]));
            saveSettingsDebounced();
          }
          updatePresets(val, track?.settings?.muted ? track.settings.muted[i] : false);
        });
        presetButtons.push(qBtn);
        quickGroup.append(qBtn);
      });

      updatePresets(gain, isMuted);

      slider.addEventListener('input', () => {
        const val = Math.max(0, Math.min(1, parseFloat(slider.value)));
        slider.value = String(val);
        updateHandle(val);
        const pct = Math.round(val * 100);
        volumeOut.textContent = `${pct}%`;
        card.style.setProperty('--stem-volume', `${pct}%`);
        if (track?.settings?.gains) {
          track.settings.gains[i] = val;
          Bridge.previewStemGain(track.id, i, val, Boolean(track.settings.muted?.[i]));
          saveSettingsDebounced();
        }
        updatePresets(val, track?.settings?.muted ? track.settings.muted[i] : false);
      });

      muteBtn.addEventListener('click', () => {
        if (!track?.settings?.muted) return;
        track.settings.muted[i] = !track.settings.muted[i];
        const nextMuted = track.settings.muted[i];
        muteBtn.classList.toggle('active', nextMuted);
        muteBtn.textContent = nextMuted ? 'MUTED' : 'MUTE';
        muteBtn.setAttribute('aria-pressed', String(nextMuted));
        card.classList.toggle('muted', nextMuted);
        Bridge.previewStemGain(track.id, i, track.settings.gains[i], nextMuted);
        saveSettingsDebounced();
        updatePresets(parseFloat(slider.value), nextMuted);
      });

      sliderRail.append(sliderVisual, slider, handle);
      sliderGroup.append(sliderRail);
      bottom.append(muteBtn, quickGroup);

      card.append(top, sliderGroup, bottom);
      mixerEl.append(card);
    });
  }

  // 11. Native Callbacks
  let playbackErrorKey = '';
  let playbackErrorTimer = null;
  let playbackErrorDismissed = false;
  let jobMessageKey = '';
  let jobMessageTimer = null;
  let jobMessageDismissed = false;

  window.onPlaybackStateChange = function (state) {
    if (!state) return;
    isPlaying = Boolean(state.playing);
    playbackPosition = Number(state.position) || 0;
    playbackDuration = Number(state.duration) || currentTrack?.duration || 0;
    playbackReady = Boolean(state.ready);
    if (!playbackReady) abLoop = { a: null, b: null, active: false };
    updateABVisuals();
    [playBtn, restartBtn, repeatBtn, seekSlider].forEach(button => { if (button) button.disabled = !state.ready; });
    const errorKey = state.error ? `${currentTrack?.id || ''}:${state.error}` : '';
    if (errorKey !== playbackErrorKey) {
      clearTimeout(playbackErrorTimer);
      playbackErrorKey = errorKey;
      playbackErrorDismissed = false;
      if (errorKey) playbackErrorTimer = setTimeout(() => {
        playbackErrorDismissed = true;
        text('subtitle', currentTrack ? `4파트 · ${time(playbackDuration)}` : '곡을 선택하세요.');
      }, 10000);
    }
    if (state.error && !playbackErrorDismissed) text('subtitle', state.error);
    else if (currentTrack) text('subtitle', state.error || state.ready ? `4파트 · ${time(state.duration || playbackDuration)}` : '음원을 준비하고 있습니다…');
    if (playBtn) {
      const icon = isPlaying ? 'pause' : 'play';
      if (playBtn.dataset.icon !== icon) {
        playBtn.innerHTML = getControlIconSvg(icon);
        playBtn.dataset.icon = icon;
      }
      const label = isPlaying ? '일시정지' : '재생';
      playBtn.setAttribute('aria-label', label);
      playBtn.title = label;
    }

    const dur = state.duration || currentTrack?.duration || 0;
    if (seekSlider) seekSlider.max = String(dur > 0 ? dur : 1);
    if (!isSeeking && seekSlider) {
      seekSlider.value = String(state.position || 0);
      text('elapsed', time(state.position));
    }
    text('duration', time(dur));
  };

  let youtubeQueueRenderKey = '';
  function briefJobError(detail) {
    const value = String(detail || '').split('\n')[0].split(' · ')[0].trim();
    return value.length > 80 ? '처리하지 못했습니다. 다시 시도해 주세요.' : value;
  }
  function renderYoutubeQueue(queue, active) {
    const panel = el('youtube-queue'), list = el('queue-items');
    if (!panel || !list) return;
    const visibleItems = queue?.items?.filter(item => item.state !== 'complete') || [];
    panel.hidden = !Bridge.supportsYoutubeQueue || !visibleItems.length;
    if (panel.hidden) { youtubeQueueRenderKey = ''; return; }
    const key = JSON.stringify({queue, active});
    if (key === youtubeQueueRenderKey) return;
    youtubeQueueRenderKey = key;
    const waiting = queue.items.filter(item => item.state === 'waiting').length;
    const failed = queue.items.filter(item => item.state === 'failed' || item.state === 'cancelled').length;
    text('queue-title', !active && !waiting ? '다시 시도할 곡' : '유튜브 대기열');
    text('queue-hint', !active && !waiting ? '링크를 다시 입력할 필요가 없습니다.' : '한 곡씩 다운로드 → 분리 → 저장합니다.');
    text('queue-summary', `대기 ${waiting} · 실패/중단 ${failed}`);
    const resume = el('queue-resume');
    if (resume) resume.hidden = active || !waiting || !queue.paused;
    list.replaceChildren();
    const labels = {waiting:'대기', running:'처리 중', complete:'완료', failed:'실패', cancelled:'중단'};
    visibleItems.forEach(item => {
      const row = document.createElement('li');
      const title = document.createElement('span'); title.className = 'queue-item-title';
      title.textContent = item.title || item.url; title.title = item.url;
      const state = document.createElement('span'); state.className = 'queue-item-state'; state.textContent = labels[item.state] || item.state;
      row.append(title, state);
      const retryable = item.state === 'failed' || item.state === 'cancelled';
      if (retryable && Bridge.retryQueuedYouTube) {
        const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'queue-retry';
        retry.textContent = '재시도'; retry.disabled = queue.canAdd === false;
        retry.setAttribute('aria-label', `${item.title || item.url} 다시 시도`);
        retry.addEventListener('click', () => {
          retry.disabled = true; Bridge.retryQueuedYouTube(item.id);
          setTimeout(() => { retry.disabled = queue.canAdd === false; }, 1000);
        }); row.append(retry);
      }
      if (item.state === 'waiting' || retryable) {
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'queue-remove';
        remove.textContent = retryable ? '닫기' : '제거'; remove.setAttribute('aria-label', `${item.title || item.url} 대기열에서 제거`);
        remove.addEventListener('click', () => Bridge.removeQueuedYouTube(item.id)); row.append(remove);
      }
      if (retryable && item.detail) {
        const detail = document.createElement('small'); detail.className = 'queue-item-error'; detail.textContent = briefJobError(item.detail); row.append(detail);
      }
      list.append(row);
    });
  }

  window.onJobProgress = function (job) {
    const jobPanel = el('job-panel');
    const cancelBtn = el('cancel');
    const progressEl = el('progress');
    if (!jobPanel) return;

    const active = Boolean(job?.active);
    renderYoutubeQueue(job?.queue, active);
    const transient = !active && ['error', 'failed', 'cancelled'].includes(job?.stage);
    const messageKey = transient ? `${job.stage}:${job.detail || ''}` : '';
    if (messageKey !== jobMessageKey) {
      clearTimeout(jobMessageTimer);
      jobMessageKey = messageKey;
      jobMessageDismissed = false;
      if (messageKey) jobMessageTimer = setTimeout(() => {
        jobMessageDismissed = true;
        jobPanel.hidden = true;
      }, 10000);
    }
    if (addSourceBtn) addSourceBtn.disabled = active || (Bridge.supportsYoutubeQueue && job?.queue?.items?.some(item => item.state === 'waiting'));
    if (addYoutubeBtn) addYoutubeBtn.disabled = active && (!Bridge.supportsYoutubeQueue || !job?.queue?.canAdd);
    const convertButton = el('convert-flac');
    if (convertButton) convertButton.disabled = active;
    const retryCardVisible = !active && Bridge.supportsYoutubeQueue && job?.queue?.items?.some(item => item.state === 'failed' || item.state === 'cancelled');
    if (!job || retryCardVisible || (!job.active && !['error', 'failed', 'cancelled'].includes(job.stage))) {
      jobPanel.hidden = true;
      if (cancelBtn) cancelBtn.hidden = true;
      if (progressEl) progressEl.hidden = true;
      return;
    }

    jobPanel.hidden = transient && jobMessageDismissed;
    if (cancelBtn) { cancelBtn.hidden = !active; cancelBtn.textContent = Bridge.supportsYoutubeQueue && job?.queue?.items?.some(item => item.state === 'running') ? '대기열 중단' : '취소'; }
    if (progressEl) {
      progressEl.hidden = !active;
      if (job.progress !== null && job.progress !== undefined) {
        progressEl.value = job.progress;
      } else { progressEl.removeAttribute('value'); }
    }
    const titles = {
      starting: '작업 준비 중',
      importing: '음원 준비 중',
      youtube: '유튜브 음원 확인 중',
      downloading: '유튜브 음원 다운로드 중',
      'waiting-network': '인터넷 연결 대기 중',
      decoding: '음원 처리 중',
      loading: '음원 분리 준비 중',
      separating: '음원 분리 중',
      inferencing: '음원 분리 중',
      writing: '음원 저장 중',
      converting: '음원 변환 중',
      complete: '작업 완료',
      error: '작업 실패',
      failed: '작업 실패',
      cancelled: '작업 취소'
    };
    text('job-title', titles[job.stage] || '음원 처리 중');
    const detail = active ? (job.detail?.includes('화면을 유지해 주세요') ? '화면을 유지해 주세요.' : '')
      : briefJobError(job.detail);
    text('job-detail', detail);
    const detailEl = el('job-detail');
    if (detailEl) detailEl.hidden = !detail;
  };

  function updateLibraryTitleScroll(title) {
    const content = title.children[0];
    if (!content) return;
    const distance = Math.max(0, content.getBoundingClientRect().width - title.clientWidth);
    title.classList.toggle('is-overflowing', distance > 1);
    title.style.setProperty('--title-travel', `${-distance}px`);
    title.style.setProperty('--title-duration', `${Math.max(6, distance / 28 + 3)}s`);
  }
  const libraryTitleObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
    entries.forEach(entry => updateLibraryTitleScroll(entry.target));
  });

  window.onLibraryViewUpdate = function (view) {
    if (!view) return;
    currentView = view;
    text('track-count', String(view.tracks ? view.tracks.length : 0));

    // Render Library Track List
    const trackListEl = el('tracks');
    if (trackListEl) {
      libraryTitleObserver?.disconnect();
      trackListEl.replaceChildren();
      if (!view.tracks || view.tracks.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'empty';
        empty.textContent = '아직 저장된 곡이 없습니다.\n원곡을 추가해 시작하세요.';
        trackListEl.append(empty);
      } else {
        view.tracks.forEach(t => {
          const btn = document.createElement('button');
          btn.className = `track ${t.id === view.selectedId ? 'selected' : ''}`;
          btn.addEventListener('click', () => {
            Bridge.selectTrack(t.id);
            if (Bridge.keepsLibraryOpenOnSelection !== true) closeSidebar();
          });

          const thumb = document.createElement('div');
          thumb.className = 'track-thumb';
          if (t.cover) {
            const img = document.createElement('img');
            img.src = `https://appassets.androidplatform.net/local-library/${t.cover}`;
            img.alt = '';
            thumb.append(img);
          } else {
            const span = document.createElement('span');
            span.className = 'track-thumb-placeholder';
            span.innerHTML = getControlIconSvg('music');
            thumb.append(span);
          }

          const info = document.createElement('div');
          info.className = 'track-info';
          const titleSpan = document.createElement('span');
          titleSpan.className = 'track-title';
          const titleContent = document.createElement('span');
          titleContent.className = 'track-title-content';
          titleContent.textContent = t.title;
          titleSpan.append(titleContent);
          titleSpan.title = t.title;
          const durSmall = document.createElement('small');
          durSmall.textContent = time(t.duration);
          info.append(titleSpan, durSmall);

          const delBtn = document.createElement('button');
          delBtn.className = 'track-delete-btn';
          delBtn.hidden = t.id !== view.selectedId;
          delBtn.type = 'button';
          delBtn.innerHTML = getControlIconSvg('close');
          delBtn.setAttribute('aria-label', '곡 삭제');
          delBtn.title = '곡 삭제';
          delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (confirm(`'${t.title}' 곡을 삭제하시겠습니까?`)) {
              Bridge.deleteTrack(t.id);
            }
          });

          btn.append(thumb, info, delBtn);
          trackListEl.append(btn);
          libraryTitleObserver?.observe(titleSpan);
          requestAnimationFrame(() => updateLibraryTitleScroll(titleSpan));
        });
      }
    }

    // Selected Track & Player Deck
    const track = (view.tracks || []).find(t => t.id === view.selectedId);
    if (currentTrack?.id !== track?.id) {
      abLoop = { a: null, b: null, active: false };
      playbackPosition = 0;
      playbackReady = false;
      playbackDuration = track?.duration || 0;
    }
    if (track?.settings?.gains) track.settings.gains = track.settings.gains.map(gain => Math.max(0, Math.min(1, gain)));
    currentTrack = track || null;
    updateABVisuals();
    [playBtn, restartBtn, repeatBtn, seekSlider].forEach(button => { if (button) button.disabled = true; });
    const convertButton = el('convert-flac');
    if (convertButton) {
      convertButton.hidden = !track || !(track.stems || []).some(path => path && /\.wav$/i.test(path));
      convertButton.disabled = Boolean(view.job?.active);
    }
    const editTitle = el('edit-title');
    if (editTitle) editTitle.disabled = !track;

    if (track) {
      text('title', track.title);
      text('subtitle', `4파트 · ${time(track.duration)}`);
      const speedVal = track.settings?.speed || 1.0;
      updateSpeedUI(speedVal);
      if (repeatBtn) {
        repeatBtn.classList.toggle('active', Boolean(track.settings?.looping));
        repeatBtn.setAttribute('aria-pressed', String(Boolean(track.settings?.looping)));
      }
      renderMixer(track);
    } else {
      text('title', '곡을 선택하세요');
      text('subtitle', '원곡을 분리하거나 유튜브 링크를 입력하세요.');
      updateSpeedUI(1.0);
      renderMixer(null);
    }

    // Cover art
    const coverEl = el('cover');
    if (coverEl) {
      coverEl.replaceChildren();
      if (view.coverPath) {
        const img = document.createElement('img');
        img.src = view.coverPath;
        img.alt = '커버 이미지';
        coverEl.append(img);
      } else {
        const span = document.createElement('span');
        span.innerHTML = getControlIconSvg('music');
        coverEl.append(span);
      }
    }

    // Master volume
    if (typeof view.masterVolume === 'number') {
      updateMasterBarsUI(view.masterVolume);
    }

    // Job progress
    if (view.job) {
      window.onJobProgress(view.job);
    }
  };

  const convertButton = el('convert-flac');
  if (convertButton) convertButton.addEventListener('click', () => {
    if (currentTrack && confirm('FLAC으로 변환하고 기존 WAV 파트 파일을 삭제합니다. 선택한 원곡은 유지됩니다. 계속할까요?')) Bridge.convertTrackToFlac(currentTrack.id);
  });
  const editTitle = el('edit-title');
  if (editTitle) editTitle.addEventListener('click', () => {
    if (!currentTrack) return;
    el('rename-box').hidden = false;
    el('rename-input').value = currentTrack.title;
  });
  el('rename-cancel')?.addEventListener('click', () => { el('rename-box').hidden = true; });
  el('rename-confirm')?.addEventListener('click', () => {
    const title = el('rename-input').value.trim();
    if (currentTrack && title) { Bridge.renameTrack(currentTrack.id, title); el('rename-box').hidden = true; }
  });

  // 12. Initialize
  applyTheme(currentThemeIdx);

  try {
    const raw = Bridge.getLibraryView();
    if (raw) {
      window.onLibraryViewUpdate(JSON.parse(raw));
    }
  } catch (err) {
    console.error('Failed to init library view:', err);
  }
})();
