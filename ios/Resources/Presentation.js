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
