import { mountThemes, PARTS, DISPLAY_PARTS } from './themes';
import './style.css';
import { briefError, jobPresentation, TimedNotice } from './job-presentation';
import { invoke, convertFileSrc, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';

interface Settings { gains: number[]; muted: boolean[]; speed: number; looping: boolean; bpm: number | null }
interface Track { id: string; title: string; stems: (string | null)[]; stemCount: 4 | 6; fourthLabel: string; cover: string | null; duration: number; settings: Settings }
interface Job { active: boolean; stage: string; detail: string; progress: number | null }
interface QueueItem { stemCount: 4 | 6; id: string; url: string; title: string; state: 'waiting' | 'running' | 'complete' | 'failed' | 'cancelled'; detail: string }
interface YouTubeQueue { items: QueueItem[]; paused: boolean; canAdd: boolean; error: string | null }
interface View { tracks: Track[]; selectedId: string | null; coverPath: string | null; masterVolume: number; job: Job; root: string; queue: YouTubeQueue }
interface Playback { position: number; duration: number; speed: number; playing: boolean; looping: boolean; counting: boolean; error: string | null }

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <main id="layout">
    <button id="sidebar-toggle" class="sidebar-toggle-btn" aria-label="라이브러리 접기" title="라이브러리 접기" aria-controls="library" aria-expanded="true">☰</button>
    <button id="theme-toggle" class="theme-toggle-btn" aria-label="테마 변경" title="테마 변경">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/>
        <circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/>
        <circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/>
        <circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/>
        <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.563-2.512 5.563-5.563C22 6.5 17.5 2 12 2z"/>
      </svg>
    </button>
    <aside id="library" class="library">
      <div class="sidebar-header">
        <div class="section-heading"><h2>내 라이브러리</h2><span id="track-count">0</span></div>
      </div>
      <div class="sidebar-actions">
        <span class="model-label">분리 모델</span>
        <div id="stem-choice" class="stem-choice" role="group" aria-label="분리 모델">
          <button type="button" data-stems="4">4 STEM</button><button type="button" data-stems="6">6 STEM</button>
        </div>
        <span id="stem-choice-label" class="model-label"></span>
        <button id="add-source" class="button primary">＋ 원곡 분리하기</button>
        <button id="add-youtube" class="button secondary">유튜브 링크로 분리하기</button>
      </div>
      <section id="job-panel" class="job-panel" aria-live="polite" hidden>
        <div class="job-info">
          <span class="eyebrow">음원 분리</span>
          <h3 id="job-title">분리 대기</h3>
          <p id="job-detail">보컬 · 드럼 · 베이스 · 나머지 악기</p>
        </div>
        <button id="cancel" class="button secondary small" hidden>취소</button>
        <progress id="progress" max="1" value="0" hidden></progress>
      </section>
      <section id="youtube-queue" class="youtube-queue" aria-label="유튜브 대기열" hidden>
        <div class="queue-heading"><h3 id="queue-title">유튜브 대기열</h3><button id="queue-resume" class="button secondary small">재개</button></div>
        <p id="queue-error" class="error" hidden></p>
        <ol id="queue-items"></ol>
      </section>
      <div id="tracks" class="track-list"></div>
    </aside>
    <section class="workspace">
      <div id="drop-zone" class="drop-zone"><span>↧</span><div>원곡 파일을 놓으면 선택한 모델로 분리합니다<small>WAV · MP3 · FLAC · OGG</small></div></div>
      <section class="player">
        <div class="now-playing">
          <button id="cover" title="커버 이미지 선택" aria-label="커버 이미지 선택"><span>♫</span></button>
          <div class="now-playing-info">
            <div class="title-row">
              <h1 id="title">곡을 선택하세요</h1>
              <button id="edit-title" class="icon-button small title-edit-btn" title="곡명 수정" aria-label="곡명 수정" disabled>✎</button>
            </div>
            <div id="rename-box" class="rename-box" hidden>
              <input id="rename-input" type="text" maxlength="120" placeholder="곡명 입력" aria-label="곡명 입력">
              <button id="rename-confirm" class="button primary small">저장</button>
              <button id="rename-cancel" class="button secondary small">취소</button>
            </div>
            <p id="subtitle">원곡을 분리하거나 유튜브 링크를 입력하세요.</p>
          </div>
          <button id="open-folder" class="button secondary" disabled>저장 폴더 열기</button>
        </div>
        <div id="mixer" class="mixer"></div>
        <div class="player-deck">
          <div class="timeline-section">
            <div class="timeline-header">
              <div class="ab-control-group">
                <span class="ab-label">구간 반복</span>
                <button id="ab-set-a" class="ab-btn" type="button" title="현재 재생 위치를 시작점(A)으로 설정" disabled>A 설정</button>
                <button id="ab-set-b" class="ab-btn" type="button" title="현재 재생 위치를 끝점(B)으로 설정" disabled>B 설정</button>
                <button id="ab-clear" class="ab-btn ab-clear" type="button" title="구간 반복 초기화" hidden>✕</button>
                <span id="ab-status" class="ab-status-text"></span>
              </div>
              <label class="ab-switch-wrapper" title="구간 반복 루프 켜기/끄기">
                <span class="ab-switch-label">반복 재생</span>
                <input id="ab-toggle" type="checkbox" class="ab-switch-input" disabled>
                <span class="ab-switch-slider"></span>
              </label>
            </div>
            <div class="timeline-row">
              <span id="elapsed" class="time-label">0:00</span>
              <div id="seek-track-wrapper" class="seek-track-wrapper">
                <div id="ab-range" class="ab-range-visual" style="display: none;"></div>
                <button id="ab-marker-a" type="button" class="ab-marker marker-a" style="display: none;" title="A 시작점 (클릭: 이동 / 드래그: 구간 조절)">A</button>
                <button id="ab-marker-b" type="button" class="ab-marker marker-b" style="display: none;" title="B 끝점 (클릭: 이동 / 드래그: 구간 조절)">B</button>
                <input id="seek" class="seek-slider" aria-label="재생 위치" type="range" min="0" max="1" step="0.001" value="0" disabled>
              </div>
              <span id="duration" class="time-label">0:00</span>
            </div>
          </div>
          <div class="transport-dock">
            <div class="speed-control-group">
              <div class="speed-header">
                <span class="dock-label">속도</span>
                <strong id="speed-label" class="speed-badge">1.00×</strong>
              </div>
              <div class="speed-segmented-blocks" id="speed-blocks" title="클릭하거나 드래그하여 속도 조절 (0.5x ~ 1.5x)">
                <button type="button" class="speed-block" data-val="0.5" title="0.5배속"></button>
                <button type="button" class="speed-block" data-val="0.6" title="0.6배속"></button>
                <button type="button" class="speed-block" data-val="0.7" title="0.7배속"></button>
                <button type="button" class="speed-block" data-val="0.8" title="0.8배속"></button>
                <button type="button" class="speed-block" data-val="0.9" title="0.9배속"></button>
                <button type="button" class="speed-block active" data-val="1.0" title="1.0배속"></button>
                <button type="button" class="speed-block" data-val="1.1" title="1.1배속"></button>
                <button type="button" class="speed-block" data-val="1.2" title="1.2배속"></button>
                <button type="button" class="speed-block" data-val="1.3" title="1.3배속"></button>
                <button type="button" class="speed-block" data-val="1.4" title="1.4배속"></button>
                <button type="button" class="speed-block" data-val="1.5" title="1.5배속"></button>
              </div>
              <div class="speed-footer">
                <span class="speed-mark mark-05" data-speed="0.5">0.5×</span>
                <span class="speed-mark mark-10" data-speed="1.0">1.0×</span>
                <span class="speed-mark mark-15" data-speed="1.5">1.5×</span>
              </div>
              <input id="speed" type="hidden" value="1">
            </div>
            <div class="transport-center-group">
              <button id="restart" class="circle-btn" aria-label="처음으로" title="처음으로" disabled>⏮</button>
              <button id="play" class="play-btn" aria-label="재생" title="재생" disabled>▶</button>
              <button id="repeat" class="circle-btn" aria-label="전체 반복" title="전체 반복" aria-pressed="false" disabled>↻</button>
            </div>
            <div class="master-volume-group">
              <div class="master-header">
                <span class="dock-label">마스터</span>
                <output id="master-label" class="master-badge" for="master-volume">100%</output>
              </div>
              <div id="master-bars" class="master-staircase-bars" role="slider" aria-label="마스터 볼륨" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100" tabindex="0" title="클릭하거나 드래그하여 마스터 볼륨 조절">
                <span class="m-bar" data-val="0.10" style="--bar-h: 18%;"></span>
                <span class="m-bar" data-val="0.20" style="--bar-h: 27%;"></span>
                <span class="m-bar" data-val="0.30" style="--bar-h: 36%;"></span>
                <span class="m-bar" data-val="0.40" style="--bar-h: 45%;"></span>
                <span class="m-bar" data-val="0.50" style="--bar-h: 54%;"></span>
                <span class="m-bar" data-val="0.60" style="--bar-h: 63%;"></span>
                <span class="m-bar" data-val="0.70" style="--bar-h: 72%;"></span>
                <span class="m-bar" data-val="0.80" style="--bar-h: 81%;"></span>
                <span class="m-bar" data-val="0.90" style="--bar-h: 90%;"></span>
                <span class="m-bar" data-val="1.00" style="--bar-h: 100%;"></span>
              </div>
              <input id="master-volume" type="hidden" value="1">
            </div>
          </div>
        </div>
      </section>
      <div id="message" role="status" aria-live="polite"></div>
    </section>
  </main>
  <dialog id="youtube-dialog">
    <h2>유튜브 링크로 분리하기</h2>
    <textarea id="youtube-url" rows="5" placeholder="유튜브 링크를 한 줄에 하나씩 입력하세요" aria-label="유튜브 링크 입력, 한 줄에 하나" class="url-input" autocomplete="off" spellcheck="false"></textarea>
    <p id="youtube-error" class="error" role="alert" hidden></p>
    <div class="dialog-actions">
      <button id="youtube-close" class="button secondary">취소</button>
      <button id="youtube-confirm" class="button primary">대기열에 추가</button>
    </div>
  </dialog>
  <dialog id="theme-dialog" class="theme-dialog">
    <div class="dialog-header-row">
      <h2>테마 선택</h2>
      <button id="theme-dialog-close" class="dialog-close-btn" aria-label="닫기">✕</button>
    </div>
    <button id="theme-create" class="button primary">+ 테마 제작</button>
    <div id="theme-grid" class="theme-grid"></div>
    <div class="dialog-actions">
      <button id="theme-confirm" class="button primary">완료</button>
    </div>
  </dialog>`;

function el<T extends Element = HTMLElement>(id: string): T { return document.getElementById(id) as unknown as T; }
function text(id: string, value: string) { el(id).textContent = value; }
function time(seconds: number) { return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`; }

function getStemIconSvg(id: string): string {
  switch (id) {
    case 'vocals':
      return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/></svg>`;
    case 'drums':
      return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 2 8 8"/><path d="m22 2-8 8"/><ellipse cx="12" cy="9" rx="10" ry="5"/><path d="M7 13.4v7.9"/><path d="M12 14v8"/><path d="M17 13.4v7.9"/><path d="M2 9v8a10 5 0 0 0 20 0V9"/></svg>`;
    case 'bass':
      return `<svg viewBox="-35 220 400 400" aria-hidden="true" focusable="false" fill="currentColor" stroke="currentColor" stroke-width="8" stroke-linejoin="round"><path d="M68.635,513.758l-16.047,16.047l-7.385-7.385l16.047-16.047L68.635,513.758z M70.965,516.073l-16.047,16.048l7.385,7.385l16.047-16.047L70.965,516.073z M80.688,525.765L64.64,541.813l7.386,7.386l16.048-16.048L80.688,525.765z M74.366,551.555l7.385,7.387l16.051-16.046l-7.385-7.387L74.366,551.555z M612,28.05c-0.021,10.689-6.912,19.605-17.149,22.186l-2.91,0.734c-2.638,0.666-4.917,2.407-6.253,4.775l-34.084,60.421c-2.75,4.527-7.587,7.229-12.943,7.229c-2.336,0-4.601-0.512-6.735-1.52c-2.865-1.354-6.066-2.069-9.255-2.069c-5.784,0-11.223,2.252-15.313,6.342l-8.001,8.001L238.443,400.651c-3.314,7.421-2.811,13.382,1.526,17.718c6.215,6.217,17.009,5.694,33-1.598c0.631-0.273,1.498-0.689,2.749-1.315c5.096-2.493,10.363-2.388,14.875,0.281c5.362,3.171,8.91,9.732,9.26,17.123c0.421,8.874-2.922,16.546-10.517,24.141c-8.877,8.878-29.309,18.901-44.109,24.789c-14.553,5.796-25.327,18.304-28.818,33.457c-5.274,22.95-12.89,41.103-22.637,53.956c-3.195,5.407-7.084,10.417-11.564,14.896C167.995,598.313,149.1,606.142,129,606.144c-0.002,0-0.009,0-0.012,0C108.891,606.146,90,598.32,75.791,584.11l-53.747-53.749C7.828,516.146-0.001,497.246,0,477.144c0.002-20.1,7.83-38.997,22.044-53.209c4.16-4.161,8.776-7.803,13.783-10.88l-0.221-0.207l6.89-3.46c5.333-2.556,10.923-4.479,16.624-5.722l32.552-11.176c21.921-7.537,38.886-24.268,46.543-45.898c10.112-28.591,23.34-48.16,40.437-59.823c0.269-0.183,0.788-0.584,1.522-1.144c32.149-24.478,54.388-29.959,66.105-16.292c1.804,2.107,2.596,4.754,2.29,7.658c-1.052,9.994-16.042,22.718-32.083,34.979c-1.388,1.059-2.584,1.974-3.128,2.428c-4.006,3.345-8.238,10.7-8.579,18.291c-0.227,5.037,1.25,9.183,4.387,12.32c2.751,2.751,6.523,4.188,11.26,4.294l248.65-241.79c2.29-2.218,4.001-4.99,4.953-8.022l1.567-4.989c1.689-5.377,5.248-9.945,10.036-12.903l5.072-3.993l-4.282-5.928c-1.689-2.338-1.164-5.603,1.175-7.292c2.337-1.688,5.604-1.164,7.291,1.175l4.03,5.58l15.746-12.393l-4.291-5.938c-1.689-2.338-1.163-5.603,1.176-7.292c2.337-1.688,5.604-1.164,7.291,1.175l4.038,5.59l15.694-12.352l-4.537-6.281c-1.689-2.338-1.163-5.603,1.174-7.292c2.341-1.688,5.603-1.164,7.292,1.175l4.285,5.932l15.731-12.381l-4.617-6.392c-1.689-2.338-1.163-5.603,1.175-7.292c2.336-1.688,5.604-1.164,7.291,1.175l4.365,6.042l3.901-3.071c4.473-3.697,9.771-5.69,15.229-5.69c1.901,0,3.811,0.243,5.678,0.721C605.559,9.141,612.019,17.569,612,28.05z M232.584,425.755c-3.58-3.579-5.728-7.824-6.46-12.52l-10.534,10.761l-35.482-35.484l31.146-30.286c-3.623-1.229-6.818-3.179-9.47-5.83c-5.224-5.225-7.795-12.2-7.437-20.176c0.434-9.666,5.385-20.051,12.319-25.84c0.717-0.598,1.875-1.484,3.479-2.71c25.482-19.476,28-25.982,28.049-27.717c-7.257-8.062-26.069-1.524-51.688,17.983c-0.949,0.722-1.622,1.229-1.966,1.463c-14.985,10.222-27.258,28.619-36.475,54.677c-8.727,24.653-28.043,43.714-52.997,52.295l-33.452,11.444c-4.695,1.003-9.311,2.543-13.734,4.584l-0.949,0.464c-6.522,3.174-12.411,7.365-17.502,12.457c-12.241,12.241-18.983,28.516-18.984,45.825c0,17.311,6.741,33.587,18.983,45.827l53.746,53.749c12.237,12.235,28.507,18.975,45.814,18.975c0.002,0,0.005,0,0.008,0c17.311-0.003,33.583-6.744,45.825-18.985c3.931-3.932,7.334-8.334,10.112-13.087l0.383-0.654l0.247-0.232c10.947-14.521,17.276-35.087,20.666-49.834c4.259-18.495,17.394-33.754,35.133-40.82c17.713-7.046,34.404-16.284,40.587-22.47c5.514-5.514,7.748-10.376,7.47-16.261c-0.184-3.858-1.81-7.244-4.145-8.626c-1.443-0.854-3.054-0.825-4.924,0.092c-1.427,0.713-2.408,1.182-3.143,1.499C269.796,429.699,246.946,440.118,232.584,425.755z M601.555,28.029c0.008-4.412-2.249-9.707-8.604-11.333c-4.044-1.037-8.133-0.014-11.761,2.981l-89.609,70.528l-0.29,0.172c-2.738,1.635-4.773,4.208-5.728,7.25l-1.568,4.989c-1.473,4.685-4.116,8.967-7.643,12.386L194.982,388.615l20.528,20.528L491.93,126.8l8.04-8.041c6.064-6.062,14.125-9.401,22.698-9.401c4.722,0,9.467,1.062,13.718,3.071c2.269,1.073,5.009,0.353,6.253-1.631l33.949-60.188c2.735-4.85,7.401-8.411,12.8-9.772l2.911-0.734C599.117,38.388,601.545,32.526,601.555,28.029z M151.096,503.437l-34.667-34.667l19.904-19.904L171,483.532L151.096,503.437z M151.095,488.664l5.131-5.132l-19.894-19.895l-5.131,5.132L151.095,488.664z M157.836,465.242l-34.667-34.667l19.904-19.904l34.667,34.668L157.836,465.242z M157.835,450.47l5.131-5.131l-19.894-19.896l-5.131,5.132L157.835,450.47z M184.433,545.078c0.914,8.087-4.922,15.412-13.01,16.329c-0.555,0.063-1.116,0.094-1.671,0.094c0,0,0,0-0.001,0c-7.511-0.001-13.813-5.636-14.657-13.105c-0.442-3.917,0.666-7.774,3.124-10.858c2.457-3.084,5.968-5.026,9.887-5.469c0.553-0.063,1.115-0.095,1.67-0.095C177.285,531.974,183.586,537.608,184.433,545.078z M174.054,546.252c-0.247-2.185-2.086-3.832-4.279-3.832c-0.165,0-0.329,0.008-0.497,0.027c-1.146,0.129-2.173,0.697-2.891,1.6c-0.719,0.901-1.043,2.03-0.913,3.175c0.247,2.186,2.085,3.834,4.277,3.834c0,0,0,0,0.001,0c0.163,0,0.329-0.008,0.495-0.027C172.614,550.761,174.322,548.617,174.054,546.252z M160.042,571.396c0.914,8.089-4.922,15.414-13.011,16.329c-0.554,0.063-1.115,0.094-1.67,0.094c0,0,0,0-0.001,0c-7.511,0-13.813-5.634-14.656-13.104c-0.442-3.917,0.666-7.774,3.123-10.858c2.458-3.084,5.969-5.027,9.887-5.47c0.554-0.063,1.115-0.094,1.67-0.094C152.893,558.293,159.194,563.926,160.042,571.396z M149.661,572.569c-0.247-2.185-2.086-3.832-4.278-3.832c-0.165,0-0.329,0.008-0.498,0.027c-1.145,0.129-2.173,0.697-2.891,1.6c-0.719,0.902-1.043,2.03-0.913,3.175c0.247,2.187,2.085,3.834,4.277,3.834c0.165,0,0.331-0.008,0.498-0.027C148.223,577.078,149.929,574.937,149.661,572.569z"/></svg>`;
    case 'piano':
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M7 4v16M12 4v16M17 4v16M5 4v8h4V4m1 0v8h4V4m1 0v8h4V4"/></svg>';
    case 'other-six':
      return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4"/></svg>';
    case 'guitar':
    case 'other':
    default:
      return `<svg viewBox="60 210 400 400" aria-hidden="true" focusable="false" fill="currentColor" stroke="currentColor" stroke-width="8" stroke-linejoin="round"><path d="M700.383,6.596C698.093,2.527,693.838,0,689.279,0c-2.255,0-4.517,0.637-6.536,1.843l-12.723,7.592l-1.777-4.237c-1.054-2.512-3.831-3.983-6.432-3.172c-2.981,0.931-4.449,4.189-3.271,7l2.436,5.806l-6.835,4.078l-1.776-4.236c-1.053-2.51-3.829-3.983-6.429-3.172c-2.981,0.93-4.452,4.189-3.272,7l2.437,5.807l-6.841,4.082l-1.77-4.233c-1.051-2.512-3.824-3.988-6.426-3.182c-2.983,0.926-4.457,4.184-3.282,6.997l2.432,5.815l-6.834,4.079l-1.769-4.232c-1.051-2.512-3.824-3.988-6.425-3.182c-2.983,0.925-4.457,4.183-3.281,6.995l2.431,5.814l-6.836,4.08l-1.778-4.247c-1.051-2.512-3.825-3.986-6.426-3.179c-2.983,0.927-4.456,4.186-3.279,6.998l2.438,5.824l-6.835,4.078l-1.776-4.244c-1.052-2.511-3.828-3.987-6.428-3.177c-2.982,0.928-4.454,4.186-3.277,6.998l2.438,5.822l-4.778,2.852l-4.422,14.073c-1.012,3.223-2.831,6.168-5.258,8.521L353.602,294.492c-5.65,5.473-14.542,6.445-20.859,1.758c-0.649-0.481-1.262-1.01-1.839-1.587c-9.84-9.84-5.578-18.726-5.091-19.651l0.29-0.602c0.031-0.079,3.244-7.904,10.491-17.243c6.214-8.001,6.751-18.784,1.367-27.472c-5.268-8.502-14.939-12.73-24.579-10.788c-1.157,0.219-2.246,0.543-3.25,0.969c-26.204,11.197-45.847,36.161-60.049,76.314c-8.96,25.311-28.806,44.884-54.444,53.698l-37.761,12.955c-6.505,1.417-12.876,3.606-18.945,6.509l-7.394,2.882l0.708,0.708c-6.181,3.672-11.862,8.087-16.954,13.18c-16.11,16.111-25.072,37.467-25.288,60.217c-0.226,23.603,9.586,46.199,26.277,62.891l61.274,61.273c16.834,16.834,38.946,25.251,61.059,25.251s44.225-8.417,61.059-25.251c5.144-5.145,9.615-10.91,13.29-17.141c14.006-18.441,21.924-44.003,26.104-62.228c4.101-17.826,16.776-32.542,33.903-39.362c17.075-6.796,40.627-18.346,50.808-28.526c8.635-8.635,12.432-17.322,11.951-27.337c-0.396-8.291-4.356-15.636-10.337-19.166c-4.979-2.939-10.796-3.045-16.414-0.288c-1.299,0.649-2.387,1.17-3.212,1.535c-18.891,8.606-31.708,9.153-39.183,1.678c-6.834-6.835-4.709-15.82-1.656-22.237c1.878-3.946,4.481-7.506,7.535-10.633l226.047-231.559l8.026-8.026c4.075-4.076,9.452-6.716,15.205-7.059c6.664-0.397,12.997,2.016,17.671,6.69l4.694,4.695l56.006-92.192C702.53,15.36,702.632,10.595,700.383,6.596z M410.043,387.501c0.91-0.403,2.153-0.997,3.563-1.702c2.43-1.192,4.553-1.22,6.485-0.078c2.947,1.739,4.997,5.935,5.226,10.686c0.338,7.061-2.326,12.882-8.91,19.466c-7.227,7.226-26.674,18.005-47.294,26.212c-20.309,8.087-35.339,25.55-40.208,46.715c-3.944,17.198-11.334,41.206-24.176,58.164l-0.248,0.248l-0.339,0.58c-3.259,5.577-7.243,10.737-11.841,15.335c-29.602,29.604-77.769,29.604-107.371,0l-62.263-62.263c-14.344-14.34-22.241-33.407-22.24-53.688c0.001-20.277,7.9-39.343,22.24-53.683c5.972-5.973,12.868-10.886,20.499-14.605l0.247-0.121c5.432-2.601,11.136-4.551,16.957-5.795l38.657-13.225c28.667-9.854,50.859-31.752,60.887-60.081c13.177-37.254,30.943-60.218,54.301-70.198c0.211-0.09,0.575-0.218,1.17-0.331c6.534-1.315,11.368,2.26,13.714,6.047c2.438,3.935,3.524,10.096-0.74,15.586c-7.513,9.681-11.146,17.881-11.818,19.478c-0.59,1.163-2.264,4.893-2.427,10.071c-0.171,5.438,1.324,13.619,9.418,21.714c3.892,3.891,8.784,6.43,14.457,7.582l-38.141,36.946l36.861,36.86l14.987-15.353c-0.187,6.538,1.764,13.218,7.517,18.971C375.438,403.267,401.521,391.384,410.043,387.501z M336.618,368.59l-21.909-21.907c0.001,0,260.29-252.169,260.594-252.491l14.767,14.766L336.618,368.59z M691.197,13.932l-49.442,81.393c-5.456-3.669-11.875-5.642-18.599-5.642c-8.924,0-17.313,3.476-23.624,9.786l-2.103,2.102l-16.257-16.257c0.434-0.997,0.827-2.012,1.154-3.051l3.231-10.281l102.529-61.187c0.416-0.248,0.807-0.369,1.192-0.369c0.774,0,1.584,0.516,2.015,1.283C691.701,12.429,691.67,13.156,691.197,13.932z M232.757,486.208l-35.68-35.681l7.374-7.374l35.68,35.681L232.757,486.208z M257.972,452.604c2.036,2.035,2.036,5.336,0,7.373c-1.02,1.017-2.353,1.526-3.688,1.526s-2.669-0.509-3.687-1.526l-27.286-27.286c-2.036-2.036-2.036-5.336,0-7.373c2.036-2.036,5.336-2.036,7.373,0L257.972,452.604z M267.401,448.384c-1.334,0-2.669-0.508-3.688-1.525l-27.286-27.286c-2.036-2.036-2.036-5.336,0-7.373c2.036-2.036,5.336-2.036,7.373,0l27.286,27.286c2.036,2.035,2.036,5.336,0,7.373C270.069,447.876,268.736,448.384,267.401,448.384z M301.127,409.445c2.036,2.035,2.036,5.336,0,7.373c-1.02,1.017-2.353,1.526-3.688,1.526c-1.334,0-2.669-0.509-3.687-1.526l-27.285-27.285c-2.036-2.036-2.036-5.336,0-7.373c2.036-2.036,5.336-2.036,7.373,0L301.127,409.445z M313.583,396.99c2.036,2.035,2.036,5.337,0,7.373c-1.019,1.017-2.354,1.526-3.687,1.526c-1.335,0-2.669-0.509-3.688-1.526l-27.285-27.286c-2.036-2.036-2.036-5.338,0-7.373c2.037-2.036,5.337-2.035,7.373,0L313.583,396.99z M240.21,505.817c-10.777,0-15.603,17.898-15.603,35.638c0,18.353,10.989,32.973,11.457,33.587l4.146,5.435l4.146-5.435c0.468-0.614,11.457-15.234,11.457-33.587C255.813,523.716,250.988,505.817,240.21,505.817z M240.2,561.732c-2.486-5.009-5.164-12.267-5.164-20.278c0-14.023,3.279-22.48,5.176-24.788c1.897,2.308,5.176,10.765,5.176,24.788C245.386,549.423,242.692,556.703,240.2,561.732z M281.42,516.335c0.571,0,1.148-0.032,1.716-0.098c4.021-0.455,7.624-2.447,10.146-5.612c2.522-3.166,3.66-7.123,3.204-11.143c-0.867-7.665-7.333-13.446-15.04-13.446c-0.569,0-1.147,0.032-1.715,0.098c-4.021,0.455-7.623,2.447-10.145,5.612c-2.522,3.166-3.66,7.123-3.204,11.143C267.248,510.555,273.713,516.335,281.42,516.335z M277.74,498.244c0.786-0.986,1.909-1.606,3.163-1.749c0.183-0.021,0.364-0.031,0.543-0.031c2.397,0,4.408,1.803,4.679,4.193c0.142,1.252-0.212,2.485-0.999,3.472c-0.786,0.987-1.909,1.607-3.163,1.75c-0.183,0.021-0.364,0.031-0.543,0.031c-2.397,0-4.408-1.803-4.679-4.193C276.599,500.464,276.954,499.229,277.74,498.244z M282.213,520.652c-0.57,0-1.147,0.032-1.715,0.097c-8.3,0.939-14.288,8.456-13.349,16.756c0.867,7.665,7.333,13.445,15.041,13.445c0.569,0,1.147-0.032,1.715-0.097c4.021-0.455,7.624-2.447,10.146-5.612c2.522-3.166,3.66-7.123,3.204-11.143C296.387,526.433,289.921,520.652,282.213,520.652z M285.895,538.744c-0.786,0.986-1.91,1.607-3.162,1.749c-2.613,0.293-4.932-1.592-5.223-4.161c-0.293-2.586,1.574-4.93,4.16-5.223c0.183-0.021,0.364-0.03,0.543-0.03c2.397,0,4.41,1.801,4.679,4.193C287.035,536.524,286.681,537.758,285.895,538.744z"/></svg>`;
  }
}

interface ABLoop { a: number | null; b: number | null; active: boolean; }
let abLoop: ABLoop = { a: null, b: null, active: false };
let lastSelectedId: string | null = null;

let view: View = { tracks: [], selectedId: null, coverPath: null, masterVolume: 1, job: { active: false, stage: '', detail: '', progress: null }, root: '', queue: { items: [], paused: false, canAdd: true, error: null } };
let playback: Playback = { position: 0, duration: 0, speed: 1, playing: false, looping: false, counting: false, error: null };
let sidebarCollapsed = false;
let seeking = false;
let operationBusy = false;
let settingsQueue = Promise.resolve();
let masterQueue = Promise.resolve();
let masterFrame: number | null = null;
let separationStemCount: 4 | 6 = localStorage.getItem('bandmixer_stem_count') === '6' ? 6 : 4;
const pendingStemGains = Array.from({ length: 6 }, () => ({ gain: 1, muted: false }));
const stemFrames: (number | null)[] = Array(6).fill(null);

function applyStemGainPreview(index: number, val: number, isMuted: boolean) {
  pendingStemGains[index] = { gain: val, muted: isMuted };
  if (stemFrames[index] === null) {
    stemFrames[index] = requestAnimationFrame(() => {
      stemFrames[index] = null;
      const { gain, muted } = pendingStemGains[index];
      void action(async () => {
        await invoke('preview_stem_gain', { index, gain, muted });
      });
    });
  }
}
let lastAudioError = '';

const themes = mountThemes(() => updateThemeSpeedBlocks(), error => message(error, true));
const getActiveTheme = themes.getActiveTheme;
const renderThemeDialog = themes.renderThemeDialog;
const selected = () => view.tracks.find(t => t.id === view.selectedId);
const messageNotice = new TimedNotice(() => { el('message').hidden = true; });
const jobNotice = new TimedNotice(() => { el('job-panel').hidden = true; });
function message(value: string, error = false) {
  messageNotice.update(error ? `${view.selectedId || ''}:${value}` : '');
  text('message', error ? briefError(value) : value);
  el('message').hidden = !value || (error && messageNotice.dismissed);
  el('message').classList.toggle('error', error);
}
async function action(work: () => Promise<void>) {
  try { await work(); } catch (error) { message(String(error), true); }
}
async function exclusive(work: () => Promise<void>) {
  if (operationBusy) return;
  operationBusy = true; updateAvailability();
  try { await action(work); } finally { operationBusy = false; updateAvailability(); }
}

function updateAvailability() {
  const waiting = view.queue.items.some(item => item.state === 'waiting');
  el<HTMLButtonElement>('add-source').disabled = view.job.active || waiting || operationBusy;
  el<HTMLButtonElement>('add-youtube').disabled = !view.queue.canAdd || operationBusy;
  el<HTMLButtonElement>('youtube-confirm').disabled = !view.queue.canAdd || operationBusy;
  el<HTMLButtonElement>('queue-resume').disabled = view.job.active || !view.queue.canAdd || operationBusy;
  document.querySelectorAll<HTMLButtonElement>('#queue-items button').forEach(button => {
    button.disabled = operationBusy || (button.dataset.queueAction === 'retry_queued_youtube' && !view.queue.canAdd);
  });
  for (const id of ['play', 'repeat', 'restart', 'seek', 'cover', 'open-folder', 'edit-title', 'master-volume', 'ab-set-a', 'ab-set-b']) {
    const btn = el<HTMLButtonElement>(id);
    if (btn) btn.disabled = !selected() || operationBusy;
  }
  const speedDisabled = !selected() || operationBusy;
  document.querySelectorAll<HTMLButtonElement>('.speed-block').forEach(btn => {
    btn.disabled = speedDisabled;
  });
  el<HTMLButtonElement>('cancel').disabled = !view.job.active;
  updateABVisuals();
}

function renderQueue(queue: YouTubeQueue) {
  view.queue = queue;
  const visibleItems = queue.items.filter(item => item.state !== 'complete');
  el('youtube-queue').hidden = !visibleItems.length && !queue.error;
  const waiting = queue.items.filter(item => item.state === 'waiting').length;
  text('queue-title', `유튜브 대기열${waiting ? ` · 대기 ${waiting}` : ''}${queue.paused && waiting ? ' · 멈춤' : ''}`);
  el('queue-resume').hidden = !waiting || view.job.active;
  text('queue-error', queue.error || ''); el('queue-error').hidden = !queue.error;
  const labels = { waiting: '대기', running: '처리 중', complete: '완료', failed: '실패', cancelled: '취소' };
  const rows = visibleItems.map(item => {
    const row = document.createElement('li'); row.dataset.state = item.state;
    const info = document.createElement('div'); info.className = 'queue-item-info';
    const title = document.createElement('span'); title.textContent = `${item.title} · ${item.stemCount || 4} STEM`; title.title = item.url;
    const status = document.createElement('span'); status.className = 'queue-state'; status.textContent = labels[item.state];
    info.append(title, status);
    if ((item.state === 'failed' || item.state === 'cancelled') && item.detail) {
      const detail = document.createElement('small'); detail.textContent = briefError(item.detail); info.append(detail);
    }
    row.append(info);
    const addButton = (label: string, command: string) => {
      const button = document.createElement('button'); button.className = 'button secondary small';
      button.textContent = label; button.dataset.queueId = item.id; button.dataset.queueAction = command;
      button.setAttribute('aria-label', `${item.title} ${label}`); row.append(button);
    };
    if (item.state === 'failed' || item.state === 'cancelled') addButton('재시도', 'retry_queued_youtube');
    if (item.state !== 'running' && item.state !== 'complete') addButton('삭제', 'remove_queued_youtube');
    return row;
  });
  el('queue-items').replaceChildren(...rows); updateAvailability();
}

function renderJob(job: Job) {
  view.job = job;
  const display = jobPresentation(job);
  jobNotice.update(display.terminal ? `${job.stage}:${job.detail}` : '');
  el('job-panel').hidden = (!job.active && !display.terminal) || jobNotice.dismissed;
  el('drop-zone').hidden = view.tracks.length > 0 || job.active;
  text('job-title', display.title);
  text('job-detail', display.detail);
  el('job-detail').hidden = !display.detail;
  el('cancel').hidden = !job.active;
  const progress = el<HTMLProgressElement>('progress');
  progress.hidden = !job.active;
  if (job.progress === null) progress.removeAttribute('value'); else progress.value = job.progress;
  el('job-detail').classList.toggle('error', display.terminal);
  el('queue-resume').hidden = job.active || !view.queue.items.some(item => item.state === 'waiting');
  updateAvailability();
}

const titleObserver = new ResizeObserver(entries => {
  for (const {target} of entries) {
    const label = target as HTMLElement;
    const content = label.firstElementChild as HTMLElement | null;
    const distance = content ? Math.max(0, content.scrollWidth - label.clientWidth) : 0;
    label.classList.toggle('is-overflowing', distance > 1);
    label.style.setProperty('--title-overflow', `${distance}px`);
    label.style.setProperty('--title-duration', `${Math.max(6, distance / 24)}s`);
  }
});

function render() {
  titleObserver.disconnect();
  text('track-count', String(view.tracks.length));
  const list = el('tracks'); list.replaceChildren();
  if (!view.tracks.length) {
    const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = '아직 저장된 곡이 없습니다.\n원곡을 추가해 시작하세요.'; list.append(empty);
  }
  for (const track of view.tracks) {
    const button = document.createElement('button');
    button.className = `track ${track.id === view.selectedId ? 'selected' : ''}`;
    button.dataset.id = track.id;

    const thumb = document.createElement('div');
    thumb.className = 'track-thumb';
    if (track.cover && view.root) {
      const img = document.createElement('img');
      img.src = convertFileSrc(`${view.root}/${track.cover}`);
      img.alt = '';
      thumb.append(img);
    } else {
      const placeholder = document.createElement('span');
      placeholder.textContent = '♫';
      placeholder.className = 'track-thumb-placeholder';
      thumb.append(placeholder);
    }

    const textDiv = document.createElement('div');
    textDiv.className = 'track-info';
    const label = document.createElement('span');
    const titleContent = document.createElement('span');
    titleContent.textContent = track.title;
    label.append(titleContent);
    label.title = track.title;
    label.className = 'track-title';
    const duration = document.createElement('small');
    duration.textContent = time(track.duration);
    textDiv.append(label, duration);

    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'track-delete-btn';
    deleteBtn.type = 'button';
    deleteBtn.title = '곡 삭제';
    deleteBtn.ariaLabel = `${track.title} 삭제`;
    deleteBtn.innerHTML = '✕';
    deleteBtn.addEventListener('click', e => {
      e.stopPropagation();
      void deleteTrack(track.id, track.title);
    });

    button.append(thumb, textDiv, deleteBtn);
    list.append(button);
    titleObserver.observe(label);
  }

  const track = selected();
  if (track?.id !== lastSelectedId) {
    stemFrames.forEach((frame, index) => { if (frame !== null) cancelAnimationFrame(frame); stemFrames[index] = null; });
    abLoop.a = null;
    abLoop.b = null;
    abLoop.active = false;
    lastSelectedId = track?.id ?? null;
    lastAudioError = '';
    message('');
  }
  el<HTMLInputElement>('master-volume').value = String(view.masterVolume);
  text('master-label', `${Math.round(view.masterVolume * 100)}%`);
  text('title', track?.title ?? '곡을 선택하세요');
  text('subtitle', '');
  el('subtitle').hidden = true;

  const cover = el('cover'); cover.replaceChildren();
  if (view.coverPath) {
    const img = document.createElement('img');
    img.src = convertFileSrc(view.coverPath);
    img.alt = track?.title ?? '앨범 커버';
    cover.append(img);
  } else {
    const span = document.createElement('span');
    span.textContent = '♫';
    cover.append(span);
  }

  const mixer = el('mixer'); mixer.replaceChildren();
  const six = track?.stemCount === 6;
  mixer.classList.toggle('six-stems', six);
  const displayParts = six ? DISPLAY_PARTS : PARTS.slice(0, 4);
  displayParts.forEach(part => {
    const i = PARTS.indexOf(part);
    const name = !six && i === 3 && track?.fourthLabel === '기타' ? 'GUITAR' : part.toUpperCase();
    const stemId = six && part === 'other' ? 'other-six' : name === 'GUITAR' ? 'guitar' : part;
    const available = Boolean(track?.stems[i]);
    const gain = track?.settings.gains[i] ?? 1;
    const isMuted = track?.settings.muted[i] ?? false;
    const initialPct = Math.round(gain * 100);

    const card = document.createElement('div');
    card.className = `stem stem-${i} part-${part} ${available ? '' : 'unavailable'} ${isMuted ? 'muted' : ''}`;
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

    if (name === 'OTHER' && !six) {
      const hint = document.createElement('span');
      hint.className = 'stem-hint';
      hint.textContent = 'GUITAR / PIANO';
      meta.append(hint);
    }

    headerLeft.append(iconBox, meta);

    const volume = document.createElement('output');
    volume.id = `gain-label-${i}`;
    volume.className = 'stem-volume';
    volume.textContent = available ? `${initialPct}%` : '파트 없음';

    top.append(headerLeft, volume);

    // Middle: Compact Rail Slider & Level Scale
    const sliderGroup = document.createElement('div');
    sliderGroup.className = 'stem-slider-group';

    const sliderRail = document.createElement('div');
    sliderRail.className = 'stem-slider-rail';

    const sliderVisual = document.createElement('div');
    sliderVisual.className = 'stem-slider-visual';
    sliderVisual.setAttribute('aria-hidden', 'true');

    const sliderFill = document.createElement('div');
    sliderFill.className = 'stem-slider-fill';
    sliderVisual.append(sliderFill);

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '1';
    slider.step = '0.01';
    slider.value = String(gain);
    slider.disabled = !available;
    slider.className = 'stem-slider-input';
    slider.ariaLabel = `${name} 볼륨`;

    sliderRail.append(sliderVisual, slider);

    const sliderFooter = document.createElement('div');
    sliderFooter.className = 'stem-slider-footer';

    const volumeGuide = document.createElement('span');
    volumeGuide.className = 'stem-slider-label';
    volumeGuide.textContent = 'VOLUME';
    sliderFooter.append(volumeGuide);

    sliderGroup.append(sliderRail, sliderFooter);

    // Bottom section: Mute toggle and 0% / 50% / 100% quick volume presets
    const bottom = document.createElement('div');
    bottom.className = 'stem-bottom';

    const mute = document.createElement('button');
    mute.type = 'button';
    mute.className = `mute ${isMuted ? 'active' : ''}`;
    mute.textContent = isMuted ? 'MUTED' : 'MUTE';
    mute.disabled = !available;
    mute.ariaLabel = `${name} 뮤트`;
    mute.setAttribute('aria-pressed', String(isMuted));

    const quickGroup = document.createElement('div');
    quickGroup.className = 'stem-quick-group';

    const presetValues = [0, 0.5, 1];
    const presetButtons: HTMLButtonElement[] = [];

    const updatePresetButtons = (val: number, mutedState: boolean) => {
      presetButtons.forEach(btn => {
        const p = Number(btn.dataset.preset);
        const isActive = !mutedState && Math.abs(val - p) < 0.02;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
      });
    };

    [0, 50, 100].forEach((pct, pIdx) => {
      const pVal = presetValues[pIdx];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'stem-quick-btn';
      btn.dataset.preset = String(pVal);
      btn.textContent = `${pct}%`;
      btn.disabled = !available;
      btn.title = `${name} 음량 ${pct}%`;
      btn.addEventListener('click', () => {
        slider.value = String(pVal);
        const nextPct = Math.round(pVal * 100);
        volume.textContent = `${nextPct}%`;
        card.style.setProperty('--stem-volume', `${nextPct}%`);
        const mutedState = track?.settings.muted[i] ?? false;
        updatePresetButtons(pVal, mutedState);
        if (track) {
          track.settings.gains[i] = pVal;
        }
        applyStemGainPreview(i, pVal, mutedState);
        saveSetting(s => { s.gains[i] = pVal; });
      });
      presetButtons.push(btn);
      quickGroup.append(btn);
    });

    updatePresetButtons(gain, isMuted);

    slider.addEventListener('input', () => {
      const val = Number(slider.value);
      const nextPct = Math.round(val * 100);
      volume.textContent = `${nextPct}%`;
      card.style.setProperty('--stem-volume', `${nextPct}%`);
      const mutedState = track?.settings.muted[i] ?? false;
      updatePresetButtons(val, mutedState);
      if (track) {
        track.settings.gains[i] = val;
      }
      applyStemGainPreview(i, val, mutedState);
    });
    slider.addEventListener('change', () => {
      const val = Number(slider.value);
      saveSetting(s => { s.gains[i] = val; });
    });

    mute.addEventListener('click', () => saveSetting(s => {
      s.muted[i] = !s.muted[i];
      const nextMuted = s.muted[i];
      mute.classList.toggle('active', nextMuted);
      mute.textContent = nextMuted ? 'MUTED' : 'MUTE';
      mute.setAttribute('aria-pressed', String(nextMuted));
      card.classList.toggle('muted', nextMuted);
      updatePresetButtons(Number(slider.value), nextMuted);
      applyStemGainPreview(i, Number(slider.value), nextMuted);
    }));

    bottom.append(mute, quickGroup);

    card.append(top, sliderGroup, bottom);
    mixer.append(card);
  });

  const currentSpeed = track?.settings.speed ?? 1;
  el<HTMLInputElement>('speed').value = String(currentSpeed);
  updateSpeedUI(currentSpeed);

  const masterInput = el<HTMLInputElement>('master-volume');
  masterInput.value = String(view.masterVolume);
  updateMasterBarsUI(view.masterVolume);
  text('master-label', `${Math.round(view.masterVolume * 100)}%`);
  el('repeat').classList.toggle('active', track?.settings.looping ?? false);
  el('repeat').setAttribute('aria-pressed', String(track?.settings.looping ?? false));

  // Reset rename box if active
  el('rename-box').hidden = true;
  document.querySelector<HTMLElement>('.title-row')!.hidden = false;

  renderJob(view.job); renderQueue(view.queue); updateTransport(); updateAvailability();
}

function saveSetting(change: (s: Settings) => void) {
  const track = selected(); if (!track) return;
  change(track.settings);
  const snapshot = structuredClone(track.settings);
  settingsQueue = settingsQueue.then(async () => {
    await invoke('set_settings', { id: track.id, settings: snapshot });
  }).catch(async error => { message(String(error), true); view = await invoke<View>('library_view'); render(); });
}

function updateTransport() {
  text('elapsed', time(playback.position)); text('duration', time(playback.duration || selected()?.duration || 0));
  const seek = el<HTMLInputElement>('seek'); seek.max = String(playback.duration || selected()?.duration || 1);
  if (!seeking) seek.value = String(playback.position);
  text('play', playback.playing ? '⏸' : '▶');
  el('play').ariaLabel = playback.playing ? '일시정지' : '재생';
  if (playback.error && playback.error !== lastAudioError) { message(playback.error, true); lastAudioError = playback.error; }
  if (!playback.error && lastAudioError) { lastAudioError = ''; message(''); }
  updateABVisuals();
}

function updateABVisuals() {
  const duration = playback.duration || selected()?.duration || 0;
  const setABtn = el<HTMLButtonElement>('ab-set-a');
  const setBBtn = el<HTMLButtonElement>('ab-set-b');
  const toggleInput = el<HTMLInputElement>('ab-toggle');
  const clearBtn = el<HTMLButtonElement>('ab-clear');
  const statusSpan = el('ab-status');
  const rangeVisual = el('ab-range');
  const markerA = el<HTMLButtonElement>('ab-marker-a');
  const markerB = el<HTMLButtonElement>('ab-marker-b');

  if (setABtn) {
    setABtn.textContent = abLoop.a !== null ? `A: ${time(abLoop.a)}` : 'A 설정';
    setABtn.classList.toggle('active', abLoop.a !== null);
  }
  if (setBBtn) {
    setBBtn.textContent = abLoop.b !== null ? `B: ${time(abLoop.b)}` : 'B 설정';
    setBBtn.classList.toggle('active', abLoop.b !== null);
  }
  if (toggleInput) {
    const canToggle = Boolean(selected() && !operationBusy && abLoop.a !== null && abLoop.b !== null);
    toggleInput.disabled = !canToggle;
    toggleInput.checked = abLoop.active;
    toggleInput.setAttribute('aria-checked', String(abLoop.active));
  }
  if (clearBtn) {
    clearBtn.hidden = abLoop.a === null && abLoop.b === null;
  }
  if (statusSpan) {
    if (abLoop.active && abLoop.a !== null && abLoop.b !== null) {
      statusSpan.textContent = `${time(abLoop.a)} ⇄ ${time(abLoop.b)} 반복`;
    } else if (abLoop.a !== null || abLoop.b !== null) {
      statusSpan.textContent = '구간 설정됨';
    } else {
      statusSpan.textContent = '';
    }
  }

  if (duration > 0 && (abLoop.a !== null || abLoop.b !== null)) {
    if (abLoop.a !== null && markerA) {
      markerA.style.display = 'inline-flex';
      markerA.style.left = `${Math.min(100, Math.max(0, (abLoop.a / duration) * 100))}%`;
    } else if (markerA) {
      markerA.style.display = 'none';
    }

    if (abLoop.b !== null && markerB) {
      markerB.style.display = 'inline-flex';
      markerB.style.left = `${Math.min(100, Math.max(0, (abLoop.b / duration) * 100))}%`;
    } else if (markerB) {
      markerB.style.display = 'none';
    }

    if (abLoop.a !== null && abLoop.b !== null && rangeVisual) {
      rangeVisual.style.display = 'block';
      const start = Math.min(abLoop.a, abLoop.b);
      const end = Math.max(abLoop.a, abLoop.b);
      const leftPct = Math.min(100, Math.max(0, (start / duration) * 100));
      const widthPct = Math.min(100 - leftPct, Math.max(0, ((end - start) / duration) * 100));
      rangeVisual.style.left = `${leftPct}%`;
      rangeVisual.style.width = `${widthPct}%`;
    } else if (rangeVisual) {
      rangeVisual.style.display = 'none';
    }
  } else {
    if (markerA) markerA.style.display = 'none';
    if (markerB) markerB.style.display = 'none';
    if (rangeVisual) rangeVisual.style.display = 'none';
  }
}

async function refresh() { view = await invoke<View>('library_view'); render(); }

function updateMasterBarsUI(volume: number) {
  const bars = el('master-bars').querySelectorAll<HTMLElement>('.m-bar');
  const total = bars.length;
  const activeCount = volume <= 0 ? 0 : Math.max(1, Math.round(volume * total));
  bars.forEach((bar, idx) => {
    bar.classList.toggle('active', idx < activeCount);
  });
  el('master-bars').setAttribute('aria-valuenow', String(Math.round(volume * 100)));
}

function applyMasterVolume(pct: number) {
  pct = Math.max(0, Math.min(1, pct));
  view.masterVolume = pct;
  const masterInput = el<HTMLInputElement>('master-volume');
  masterInput.value = String(pct);
  updateMasterBarsUI(pct);
  text('master-label', `${Math.round(pct * 100)}%`);
  if (masterFrame === null) masterFrame = requestAnimationFrame(() => {
    masterFrame = null;
    void action(async () => { await invoke('preview_master_volume', { volume: view.masterVolume }); });
  });
}

function commitMasterVolume() {
  const volume = view.masterVolume;
  masterQueue = masterQueue.then(async () => { await invoke('set_master_volume', { volume }); })
    .catch(async error => { message(String(error), true); await refresh(); });
}

function setMasterFromEvent(e: MouseEvent) {
  const container = el('master-bars');
  const rect = container.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const steppedVolume = Math.round(ratio * 100) / 100;
  applyMasterVolume(steppedVolume);
}

let masterDragging = false;
const masterBars = el('master-bars');
masterBars.addEventListener('mousedown', e => {
  if (operationBusy) return;
  e.preventDefault();
  masterDragging = true;
  setMasterFromEvent(e);
  window.addEventListener('mousemove', onMasterDragMove);
  window.addEventListener('mouseup', onMasterDragEnd);
});
function onMasterDragMove(e: MouseEvent) {
  if (masterDragging) setMasterFromEvent(e);
}
function onMasterDragEnd() {
  if (masterDragging) {
    masterDragging = false;
    commitMasterVolume();
    window.removeEventListener('mousemove', onMasterDragMove);
    window.removeEventListener('mouseup', onMasterDragEnd);
  }
}
masterBars.addEventListener('keydown', e => {
  let delta = 0;
  if (e.key === 'ArrowRight' || e.key === 'ArrowUp') delta = 0.05;
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') delta = -0.05;
  if (delta !== 0) {
    e.preventDefault();
    const next = Math.max(0, Math.min(1, Math.round((view.masterVolume + delta) * 100) / 100));
    applyMasterVolume(next);
    commitMasterVolume();
  }
});

el('sidebar-toggle').addEventListener('click', () => {
  sidebarCollapsed = !sidebarCollapsed;
  el('layout').classList.toggle('sidebar-collapsed', sidebarCollapsed);
  el('sidebar-toggle').setAttribute('aria-expanded', String(!sidebarCollapsed));
  el('sidebar-toggle').ariaLabel = sidebarCollapsed ? '라이브러리 펼치기' : '라이브러리 접기';
  el('sidebar-toggle').title = sidebarCollapsed ? '라이브러리 펼치기' : '라이브러리 접기';
});

el('open-folder').addEventListener('click', () => void action(async () => {
  const track = selected(); if (track) await invoke('open_track_folder', { id: track.id });
}));

el('tracks').addEventListener('click', event => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-id]');
  if (button) void exclusive(async () => { await settingsQueue; view = await invoke<View>('select_track', { id: button.dataset.id }); playback = await invoke<Playback>('playback_state'); render(); });
});

async function separate(path: string) {
  if (view.job.active) { message('현재 분리가 끝난 뒤 추가하세요.', true); return; }
  await invoke('start_separation', { path, stemCount: separationStemCount }); renderJob({ active: true, stage: 'starting', detail: '음원을 준비하고 있습니다.', progress: null });
}

el('add-source').addEventListener('click', () => void exclusive(async () => { const path = await invoke<string | null>('pick_audio'); if (path) await separate(path); }));

async function deleteTrack(id: string, title: string) {
  if (!confirm(`'${title}' 곡을 라이브러리에서 완전히 삭제하시겠습니까?`)) return;
  await exclusive(async () => {
    await settingsQueue;
    view = await invoke<View>('delete_track', { id });
    playback = await invoke<Playback>('playback_state');
    render();
  });
}

const youtubeDialog = el<HTMLDialogElement>('youtube-dialog');
const youtubeUrl = el<HTMLTextAreaElement>('youtube-url');

el('add-youtube').addEventListener('click', () => {
  youtubeUrl.value = '';
  el('youtube-error').hidden = true;
  youtubeDialog.showModal();
  youtubeUrl.focus();
});
el('youtube-close').addEventListener('click', () => {
  youtubeUrl.value = '';
  youtubeDialog.close();
});
youtubeDialog.addEventListener('close', () => {
  youtubeUrl.value = '';
});
youtubeUrl.addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    el('youtube-confirm').click();
  }
});
el('youtube-confirm').addEventListener('click', () => void exclusive(async () => {
  const url = youtubeUrl.value.trim();
  if (!url) { message('유튜브 URL을 입력하세요.', true); return; }
  try {
    view = await invoke<View>('start_youtube_separation', { url, stemCount: separationStemCount });
    youtubeDialog.close(); render();
  } catch (error) {
    text('youtube-error', briefError(String(error))); el('youtube-error').hidden = false;
  }
}));

el('queue-resume').addEventListener('click', () => void exclusive(async () => {
  view = await invoke<View>('resume_youtube_queue'); render();
}));
el('queue-items').addEventListener('click', event => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-queue-action]');
  if (!button) return;
  void exclusive(async () => {
    view = await invoke<View>(button.dataset.queueAction!, { id: button.dataset.queueId }); render();
  });
});

function renderStemChoice() {
  document.querySelectorAll<HTMLButtonElement>('#stem-choice button').forEach(button => {
    button.setAttribute('aria-pressed', String(Number(button.dataset.stems) === separationStemCount));
  });
  text('stem-choice-label', `현재 선택: ${separationStemCount} STEM`);
  renderThemeDialog();
}
el('stem-choice').addEventListener('click', event => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-stems]');
  if (!button) return;
  const count = Number(button.dataset.stems) === 6 ? 6 : 4;
  try { localStorage.setItem('bandmixer_stem_count', String(count)); separationStemCount = count; renderStemChoice(); }
  catch { message('분리 모델 선택을 저장하지 못했습니다.', true); }
});
renderStemChoice();
const themeDialog = el<HTMLDialogElement>('theme-dialog');

el('theme-toggle').addEventListener('click', () => {
  renderThemeDialog();
  themeDialog.showModal();
});
el('theme-dialog-close').addEventListener('click', () => {
  themeDialog.close();
});
el('theme-confirm').addEventListener('click', () => {
  themeDialog.close();
});
themeDialog.addEventListener('click', (e) => {
  if (e.target === themeDialog) {
    themeDialog.close();
  }
});

window.addEventListener('paste', e => {
  const tag = (document.activeElement as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  const pasted = e.clipboardData?.getData('text')?.trim();
  if (pasted && (pasted.includes('youtube.com/') || pasted.includes('youtu.be/'))) {
    youtubeUrl.value = pasted;
    youtubeDialog.showModal();
    youtubeUrl.focus();
  }
});

window.addEventListener('keydown', e => {
  const tag = (document.activeElement as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (selected() && !operationBusy) {
      el<HTMLButtonElement>('play').click();
    }
  }
});

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const bigint = parseInt(clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean, 16);
  return [(bigint >> 16) & 255, (bigint >> 8) & 255, bigint & 255];
}

// Segmented Speed Control Handler: 0.5x ~ 1.5x interpolated palette based on active theme
function getSpeedColor(speed: number): string {
  const theme = getActiveTheme();
  const anchors: [number, [number, number, number]][] = [
    [0.5, hexToRgb(theme.speedPalette[0])],
    [0.75, hexToRgb(theme.speedPalette[1])],
    [1.0, hexToRgb(theme.speedPalette[2])],
    [1.25, hexToRgb(theme.speedPalette[3])],
    [1.5, hexToRgb(theme.speedPalette[4])],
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
  const r = Math.round(lower[1][0] + t * (upper[1][0] - lower[1][0]));
  const g = Math.round(lower[1][1] + t * (upper[1][1] - lower[1][1]));
  const b = Math.round(lower[1][2] + t * (upper[1][2] - lower[1][2]));
  return `rgb(${r}, ${g}, ${b})`;
}

function updateThemeSpeedBlocks() {
  const speedBlocks = el('speed-blocks');
  if (!speedBlocks) return;
  const blocks = speedBlocks.querySelectorAll<HTMLButtonElement>('.speed-block');
  blocks.forEach(btn => {
    const val = Number(btn.dataset.val);
    btn.style.setProperty('--block-color', getSpeedColor(val));
  });
  const currentSpeed = Number(el<HTMLInputElement>('speed')?.value || 1);
  updateSpeedUI(currentSpeed);
}

function updateSpeedUI(speed: number) {
  speed = Math.max(0.5, Math.min(1.5, Math.round(speed * 10) / 10));
  const speedLabel = el('speed-label');
  const speedBlocks = el('speed-blocks');
  speedLabel.textContent = `${speed.toFixed(1)}×`;

  const activeColor = getSpeedColor(speed);
  speedLabel.style.background = activeColor.replace('rgb', 'rgba').replace(')', ', 0.16)');
  speedLabel.style.color = activeColor;
  speedLabel.style.borderColor = activeColor;

  const blocks = speedBlocks.querySelectorAll<HTMLButtonElement>('.speed-block');
  blocks.forEach(btn => {
    const val = Number(btn.dataset.val);
    btn.classList.toggle('active', Math.abs(val - speed) < 0.05);
  });

  const marks = document.querySelectorAll<HTMLElement>('.speed-mark');
  marks.forEach(mark => {
    const s = Number(mark.dataset.speed);
    mark.classList.toggle('active', Math.abs(s - speed) < 0.05);
  });
}

function applySpeed(speed: number) {
  speed = Math.max(0.5, Math.min(1.5, Math.round(speed * 10) / 10));
  const current = Number(el<HTMLInputElement>('speed').value);
  if (current === speed) return;
  el<HTMLInputElement>('speed').value = String(speed);
  updateSpeedUI(speed);
  saveSetting(s => { s.speed = speed; });
}

function setSpeedFromEvent(e: MouseEvent) {
  const targetBtn = (e.target as HTMLElement)?.closest<HTMLButtonElement>('.speed-block');
  if (targetBtn && targetBtn.dataset.val && !speedDragging) {
    applySpeed(Number(targetBtn.dataset.val));
    return;
  }
  const container = el('speed-blocks');
  const rect = container.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(0.9999, (e.clientX - rect.left) / rect.width));
  const stepIndex = Math.min(10, Math.floor(ratio * 11));
  const steppedSpeed = Math.round((0.5 + stepIndex * 0.1) * 10) / 10;
  applySpeed(steppedSpeed);
}

let speedDragging = false;
const speedBlocksContainer = el('speed-blocks');
speedBlocksContainer.addEventListener('mousedown', e => {
  if (selected() && !operationBusy) {
    e.preventDefault();
    setSpeedFromEvent(e);
    speedDragging = true;
    window.addEventListener('mousemove', onSpeedDragMove);
    window.addEventListener('mouseup', onSpeedDragEnd);
  }
});
function onSpeedDragMove(e: MouseEvent) {
  if (speedDragging) setSpeedFromEvent(e);
}
function onSpeedDragEnd() {
  if (speedDragging) {
    speedDragging = false;
    window.removeEventListener('mousemove', onSpeedDragMove);
    window.removeEventListener('mouseup', onSpeedDragEnd);
  }
}

document.querySelectorAll<HTMLElement>('.speed-mark').forEach(mark => {
  mark.addEventListener('click', e => {
    e.stopPropagation();
    const targetSpeed = Number((e.currentTarget as HTMLElement).dataset.speed);
    if (!isNaN(targetSpeed) && selected() && !operationBusy) {
      applySpeed(targetSpeed);
    }
  });
});

// Rename track handlers
const editTitleBtn = el<HTMLButtonElement>('edit-title');
const renameBox = el<HTMLDivElement>('rename-box');
const renameInput = el<HTMLInputElement>('rename-input');
const renameConfirm = el<HTMLButtonElement>('rename-confirm');
const renameCancel = el<HTMLButtonElement>('rename-cancel');
const titleRow = document.querySelector<HTMLDivElement>('.title-row')!;

function openRename() {
  const track = selected();
  if (!track) return;
  renameInput.value = track.title;
  titleRow.hidden = true;
  renameBox.hidden = false;
  renameInput.focus();
  renameInput.select();
}
function closeRename() {
  renameBox.hidden = true;
  titleRow.hidden = false;
}
async function commitRename() {
  const track = selected();
  if (!track) return;
  const newTitle = renameInput.value.trim();
  if (!newTitle) { message('곡명을 입력하세요.', true); return; }
  closeRename();
  if (newTitle !== track.title) {
    await exclusive(async () => {
      view = await invoke<View>('rename_track', { id: track.id, title: newTitle });
      render();
    });
  }
}

editTitleBtn.addEventListener('click', openRename);
renameCancel.addEventListener('click', closeRename);
renameConfirm.addEventListener('click', () => void commitRename());
renameInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); void commitRename(); }
  else if (e.key === 'Escape') { e.preventDefault(); closeRename(); }
});

el('cancel').addEventListener('click', () => void action(async () => { await invoke('cancel_job'); }));
el('play').addEventListener('click', () => void exclusive(async () => { await settingsQueue; await invoke(playback.playing ? 'pause' : 'play'); playback = await invoke<Playback>('playback_state'); updateTransport(); }));
el('restart').addEventListener('click', () => void action(async () => { await invoke('seek', { seconds: 0 }); playback = await invoke<Playback>('playback_state'); updateTransport(); }));
el('repeat').addEventListener('click', () => saveSetting(s => { s.looping = !s.looping; el('repeat').classList.toggle('active', s.looping); el('repeat').setAttribute('aria-pressed', String(s.looping)); }));
function releaseSeek() { seeking = false; }
// Normal release may precede range's change event: do not overwrite its pending value.
for (const event of ['pointerup', 'mouseup', 'touchend']) {
  window.addEventListener(event, releaseSeek);
}
for (const event of ['pointercancel', 'touchcancel', 'blur']) {
  window.addEventListener(event, () => { releaseSeek(); updateTransport(); });
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { releaseSeek(); updateTransport(); } });
el('seek').addEventListener('input', () => { seeking = true; text('elapsed', time(Number(el<HTMLInputElement>('seek').value))); });
el('seek').addEventListener('change', () => void action(async () => { try { await invoke('seek', { seconds: Number(el<HTMLInputElement>('seek').value) }); playback = await invoke<Playback>('playback_state'); } finally { seeking = false; updateTransport(); } }));
el('speed').addEventListener('input', () => updateSpeedUI(Number(el<HTMLInputElement>('speed').value)));
el('speed').addEventListener('change', () => saveSetting(s => { s.speed = Number(el<HTMLInputElement>('speed').value); }));
el('cover').addEventListener('click', () => void exclusive(async () => { await settingsQueue; view = await invoke<View>('pick_cover'); render(); }));

el('ab-set-a').addEventListener('click', () => {
  if (!selected()) return;
  abLoop.a = playback.position;
  if (abLoop.b !== null && abLoop.a >= abLoop.b) {
    abLoop.b = null;
    abLoop.active = false;
  }
  if (abLoop.a !== null && abLoop.b !== null && abLoop.b > abLoop.a) {
    abLoop.active = true;
  }
  updateABVisuals();
});

el('ab-set-b').addEventListener('click', () => {
  if (!selected()) return;
  abLoop.b = playback.position;
  if (abLoop.a !== null && abLoop.b <= abLoop.a) {
    abLoop.a = null;
    abLoop.active = false;
  }
  if (abLoop.a !== null && abLoop.b !== null && abLoop.b > abLoop.a) {
    abLoop.active = true;
  }
  updateABVisuals();
});

el<HTMLInputElement>('ab-toggle').addEventListener('change', () => {
  const toggleInput = el<HTMLInputElement>('ab-toggle');
  if (abLoop.a === null || abLoop.b === null) {
    toggleInput.checked = false;
    abLoop.active = false;
    return;
  }
  abLoop.active = toggleInput.checked;
  if (abLoop.active) {
    if (playback.position < abLoop.a || playback.position >= abLoop.b) {
      void action(async () => {
        await invoke('seek', { seconds: abLoop.a! });
        playback = await invoke<Playback>('playback_state');
        updateTransport();
      });
    }
  }
  updateABVisuals();
});

el('ab-clear').addEventListener('click', () => {
  abLoop.a = null;
  abLoop.b = null;
  abLoop.active = false;
  updateABVisuals();
});

function setupMarkerDrag(markerId: 'ab-marker-a' | 'ab-marker-b', type: 'a' | 'b') {
  const marker = el<HTMLButtonElement>(markerId);
  let startX = 0;
  let hasMoved = false;

  const onPointerMove = (e: PointerEvent) => {
    const duration = playback.duration || selected()?.duration || 0;
    if (duration <= 0) return;
    if (Math.abs(e.clientX - startX) > 3) {
      hasMoved = true;
    }
    const trackWrapper = el('seek-track-wrapper');
    const rect = trackWrapper.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    let newPos = ratio * duration;

    if (type === 'a') {
      if (abLoop.b !== null) {
        newPos = Math.min(newPos, Math.max(0, abLoop.b - 0.05));
      }
      abLoop.a = Math.max(0, Math.round(newPos * 100) / 100);
    } else {
      if (abLoop.a !== null) {
        newPos = Math.max(newPos, Math.min(duration, abLoop.a + 0.05));
      }
      abLoop.b = Math.min(duration, Math.round(newPos * 100) / 100);
    }

    updateABVisuals();
  };

  const onPointerUp = () => {
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    document.body.classList.remove('dragging-marker');
    marker.classList.remove('dragging');

    if (!hasMoved) {
      const targetSec = type === 'a' ? abLoop.a : abLoop.b;
      if (targetSec !== null) {
        void action(async () => {
          await invoke('seek', { seconds: targetSec });
          playback = await invoke<Playback>('playback_state');
          updateTransport();
        });
      }
    } else {
      if (abLoop.active && abLoop.a !== null && abLoop.b !== null) {
        if (playback.position < abLoop.a || playback.position >= abLoop.b) {
          void action(async () => {
            await invoke('seek', { seconds: abLoop.a! });
            playback = await invoke<Playback>('playback_state');
            updateTransport();
          });
        }
      }
    }
  };

  marker.addEventListener('pointerdown', (e: PointerEvent) => {
    if (!selected() || operationBusy) return;
    e.preventDefault();
    e.stopPropagation();
    startX = e.clientX;
    hasMoved = false;
    marker.classList.add('dragging');
    document.body.classList.add('dragging-marker');
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  });
}

setupMarkerDrag('ab-marker-a', 'a');
setupMarkerDrag('ab-marker-b', 'b');

async function poll() {
  if (selected() && playback.playing && !document.hidden) await action(async () => {
    playback = await invoke<Playback>('playback_state');
    if (abLoop.active && abLoop.a !== null && abLoop.b !== null && abLoop.b > abLoop.a) {
      if (playback.position >= abLoop.b || playback.position < abLoop.a - 0.5) {
        await invoke('seek', { seconds: abLoop.a });
        playback.position = abLoop.a;
      }
    }
    updateTransport();
  });
  window.setTimeout(() => void poll(), abLoop.active && playback.playing ? 60 : 250);
}

async function initialize() {
  themes.applyTheme();
  render();
  if (!isTauri()) {
    message('이 화면은 디자인 미리보기입니다. 음원 분리와 재생은 Windows 앱에서 사용할 수 있습니다.');
    for (const button of document.querySelectorAll<HTMLButtonElement>('button')) {
      if (button.id !== 'theme-toggle' && button.id !== 'theme-dialog-close' && button.id !== 'theme-confirm' && !button.closest('#theme-dialog') && button.id !== 'sidebar-toggle') {
        button.disabled = true;
      }
    }
    return;
  }
  const refreshJob = () => void action(async () => {
    // A new item may have started before a previous runner's notification arrives.
    const latest = await invoke<View>('library_view'); renderJob(latest.job); renderQueue(latest.queue);
  });
  await listen<Job>('separation-status', refreshJob);
  await listen<YouTubeQueue>('youtube-queue-changed', refreshJob);
  await listen('library-changed', () => void action(async () => {
    await refresh();
    if (!view.selectedId && view.tracks.length) { view = await invoke<View>('select_track', { id: view.tracks[view.tracks.length - 1].id }); render(); }
  }));
  await getCurrentWebview().onDragDropEvent(event => {
    el('drop-zone').classList.toggle('drag-over', event.payload.type === 'over' || event.payload.type === 'enter');
    if (event.payload.type === 'drop') {
      if (event.payload.paths.length !== 1) { message('한 번에 원곡 하나를 놓아 주세요.', true); return; }
      void exclusive(() => separate(event.payload.type === 'drop' ? event.payload.paths[0] : ''));
    }
  });
  await refresh(); playback = await invoke<Playback>('playback_state'); updateTransport(); void poll();
}
void action(initialize);
