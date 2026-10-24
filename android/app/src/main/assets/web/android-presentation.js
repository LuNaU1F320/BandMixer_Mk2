// Android-only adapter. iOS defines its own bridge before this shared page loads.
(() => {
  'use strict';
  const native = window.AndroidNative;
  if (!native) return;
  const bridge = JSON.parse(native.getCapabilities());
  for (const command of ['getLibraryView', 'selectTrack', 'play', 'pause', 'seek', 'setLoopRange',
    'pickAndSeparateAudio', 'startYoutubeSeparation', 'removeQueuedYouTube', 'retryQueuedYouTube',
    'resumeYouTubeQueue', 'convertTrackToFlac', 'cancelSeparation', 'previewStemGain', 'setSettings',
    'setMasterVolume', 'renameTrack', 'updateFourthLabel', 'deleteTrack', 'pickCover']) {
    bridge[command] = (...args) => native[command](...args);
  }
  Object.defineProperty(window, 'AndroidBridge', {value: Object.freeze(bridge)});
  const style = document.createElement('link'); style.rel = 'stylesheet'; style.href = './android-layout.css';
  document.head.appendChild(style);
  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('cover')?.addEventListener('click', () => {
      const library = JSON.parse(bridge.getLibraryView());
      if (library.selectedId) bridge.pickCover(library.selectedId);
    });
  }, {once: true});
(() => {
  'use strict';
  const editable = target => Boolean(target?.closest?.('#youtube-url, #rename-input'));
  for (const event of ['contextmenu', 'selectstart', 'dragstart']) {
    document.addEventListener(event, e => { if (!editable(e.target)) e.preventDefault(); }, {capture: true});
  }
  document.addEventListener('DOMContentLoaded', () => {
    const subtitle = document.getElementById('subtitle');
    if (!subtitle) return;
    const update = () => {
      const value = subtitle.textContent.trim();
      subtitle.hidden = !value || /^4파트 · /.test(value) ||
        value === '곡을 선택하세요.' || value === '원곡을 분리하거나 유튜브 링크를 입력하세요.';
    };
    new MutationObserver(update).observe(subtitle, {childList: true, characterData: true, subtree: true});
    update();
  }, {once: true});
})();

})();
