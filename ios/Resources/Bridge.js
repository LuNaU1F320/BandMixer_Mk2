(() => {
  'use strict';
  let library = {tracks: [], selectedId: null, coverPath: null, masterVolume: 1,
    job: {active: false, stage: '', detail: '', progress: null}, root: ''};
  const send = (command, args = []) => window.webkit.messageHandlers.bandMixer.postMessage({command, args});
  const bridge = {getLibraryView: () => JSON.stringify(library)};
  for (const command of ['selectTrack', 'play', 'pause', 'seek', 'setLoopRange', 'pickAndSeparateAudio',
    'startYoutubeSeparation', 'convertTrackToFlac', 'cancelSeparation', 'previewStemGain',
    'setSettings', 'setMasterVolume', 'renameTrack', 'updateFourthLabel', 'deleteTrack', 'pickCover']) {
    bridge[command] = (...args) => send(command, args);
  }
  Object.defineProperty(window, 'AndroidBridge', {value: Object.freeze(bridge), writable: false});
  window.__bandmixerReceive = (callback, payload) => {
    if (callback === 'onLibraryViewUpdate') library = payload;
    if (['onLibraryViewUpdate', 'onPlaybackStateChange', 'onJobProgress'].includes(callback)) window[callback]?.(payload);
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
