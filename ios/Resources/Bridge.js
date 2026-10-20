(() => {
  'use strict';
  let library = {tracks: [], selectedId: null, coverPath: null, masterVolume: 1,
    job: {active: false, stage: '', detail: '', progress: null}, root: ''};
  const send = (command, args = []) => window.webkit.messageHandlers.bandMixer.postMessage({command, args});
  const bridge = {supportsYoutubeQueue: true, keepsLibraryOpenOnSelection: true, getLibraryView: () => JSON.stringify(library)};
  for (const command of ['selectTrack', 'play', 'pause', 'seek', 'setLoopRange', 'pickAndSeparateAudio',
    'startYoutubeSeparation', 'removeQueuedYouTube', 'retryQueuedYouTube', 'resumeYouTubeQueue', 'convertTrackToFlac', 'cancelSeparation', 'previewStemGain',
    'setSettings', 'setMasterVolume', 'renameTrack', 'updateFourthLabel', 'deleteTrack', 'pickCover']) {
    bridge[command] = (...args) => send(command, args);
  }
  Object.defineProperty(window, 'AndroidBridge', {value: Object.freeze(bridge), writable: false});
  window.__bandmixerReceive = (callback, payload) => {
    if (callback === 'onLibraryViewUpdate') library = payload;
    if (['onLibraryViewUpdate', 'onPlaybackStateChange', 'onJobProgress'].includes(callback)) window[callback]?.(payload);
  };
  // Retain device-width normally. After a resume mismatch, follow actual WKWebView
  // bounds (including split view) until this document is replaced.
  let followsNativeViewport = false;
  let viewportRepairFrame = null;
  window.__bandmixerSyncViewport = width => {
    if (!Number.isFinite(width) || width <= 0) return false;
    const viewport = document.querySelector('meta[name="viewport"]');
    if (!viewport) return false;
    width = Math.round(width);
    if (viewportRepairFrame !== null) { window.cancelAnimationFrame(viewportRepairFrame); viewportRepairFrame = null; }
    const mismatch = Math.abs(window.innerWidth - width) > 2 ||
      Math.abs(document.documentElement.clientWidth - width) > 2;
    if (!mismatch && !followsNativeViewport) return false;
    followsNativeViewport = true;
    const content = `width=${width}, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover`;
    if (viewport.getAttribute('content') === content) {
      if (!mismatch) return false;
      // The same orientation may fail again on a later resume. Force a fresh
      // viewport transition instead of assigning an unchanged attribute.
      viewport.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover');
      viewportRepairFrame = window.requestAnimationFrame(() => {
        viewportRepairFrame = null;
        viewport.setAttribute('content', content);
      });
      return true;
    }
    viewport.setAttribute('content', content);
    return true;
  };
  document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.textContent = 'html,body{overscroll-behavior:none}body{-webkit-touch-callout:none}input,textarea{-webkit-touch-callout:default}';
    document.head.appendChild(style);
    document.getElementById('cover')?.addEventListener('click', () => {
      if (library.selectedId) bridge.pickCover(library.selectedId);
    });
    send('ready');
  }, {once: true});
})();
