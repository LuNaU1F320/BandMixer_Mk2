export const PARTS = ['vocals', 'drums', 'bass', 'other', 'guitar', 'piano'] as const;
export type Part = typeof PARTS[number];
export const PART_NAMES: Record<Part, string> = { vocals: '보컬', drums: '드럼', bass: '베이스', other: '나머지 악기', guitar: '기타', piano: '피아노' };
export const DISPLAY_PARTS: Part[] = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'];
interface BandTheme { id: string; name: string; primaryColor: string; backgroundColor?: string; tokens: Record<string, string>; colors: Record<Part, string>; speedPalette: string[]; custom?: boolean }
const BUILTINS: BandTheme[] = ([
  {
    "id": "mygo",
    "name": "MyGO!!!!!",
    "primaryColor": "#3388BB",
    "tokens": {
      "--theme-primary": "#3388BB",
      "--theme-primary-hover": "#2772a0",
      "--theme-primary-active": "#1d5b82",
      "--theme-light": "#e4f0f7",
      "--theme-subtle": "#f0f6fa",
      "--theme-shadow": "rgba(23, 50, 70, 0.08)",
      "--vocal-color": "#77BBDD",
      "--vocal-subtle": "rgba(119, 187, 221, 0.16)",
      "--vocal-badge-text": "#4098c8",
      "--vocal-badge-bg": "#ebf5fb",
      "--vocal-badge-border": "#cbe2f2",
      "--drum-color": "#7777AA",
      "--drum-subtle": "rgba(119, 119, 170, 0.16)",
      "--drum-badge-text": "#60609a",
      "--drum-badge-bg": "#f0f0f8",
      "--drum-badge-border": "#d4d4ea",
      "--bass-color": "#FFBB12",
      "--bass-subtle": "rgba(255, 187, 18, 0.16)",
      "--bass-badge-text": "#f09e00",
      "--bass-badge-bg": "#fdf7eb",
      "--bass-badge-border": "#fae5be",
      "--guitar-color-1": "#FF8899",
      "--guitar-color-1-subtle": "rgba(255, 136, 153, 0.16)",
      "--guitar-color-2": "#77DD77",
      "--guitar-color-2-subtle": "rgba(119, 221, 119, 0.16)",
      "--guitar-color-2-text": "#349b52",
      "--guitar-color-2-bg": "#ECFAEF",
      "--guitar-color-2-border": "#BCEFC4",
      "--guitar-stripe": "linear-gradient(90deg, #FF8899 45%, #77DD77 55%)",
      "--seek-track-bg": "linear-gradient(90deg, #77BBDD, #3388BB)",
      "--bg-main": "#eef4f9",
      "--bg-sidebar": "#e4edf4",
      "--bg-card": "#ffffff",
      "--border": "#cadbe7",
      "--border-light": "#dbe7f0",
      "--muted": "#5d778b",
      "--text-primary": "#173246",
      "--text-secondary": "#3d5e75",
      "--mygo-blue": "var(--theme-primary)",
      "--mygo-blue-hover": "var(--theme-primary-hover)",
      "--mygo-blue-active": "var(--theme-primary-active)",
      "--mygo-light": "var(--theme-light)",
      "--mygo-subtle": "var(--theme-subtle)",
      "--tomori-sky": "var(--vocal-color)",
      "--taki-purple": "var(--drum-color)",
      "--soyo-yellow": "var(--bass-color)",
      "--anon-pink": "var(--guitar-color-1)",
      "--raana-green": "var(--guitar-color-2)",
      "--guitar-badge-color": "#48B8A0",
      "color-scheme": "light"
    },
    "speedPalette": [
      "#7777AA",
      "#77BBDD",
      "#77DD77",
      "#FFBB12",
      "#FF8899"
    ]
  },
  {
    "id": "ave-mujica",
    "name": "Ave Mujica",
    "primaryColor": "#881144",
    "tokens": {
      "--theme-primary": "#a31c58",
      "--theme-primary-hover": "#be2569",
      "--theme-primary-active": "#820f42",
      "--theme-light": "#321524",
      "--theme-subtle": "#240d1a",
      "--theme-shadow": "rgba(0, 0, 0, 0.4)",
      "--seek-track-bg": "linear-gradient(90deg, #7799CC, #881144)",
      "--vocal-color": "#D4B066",
      "--vocal-subtle": "rgba(212, 176, 102, 0.18)",
      "--vocal-badge-text": "#E5C37E",
      "--vocal-badge-bg": "#2d2417",
      "--vocal-badge-border": "#624f2b",
      "--drum-color": "#C2568E",
      "--drum-subtle": "rgba(194, 86, 142, 0.18)",
      "--drum-badge-text": "#E073AD",
      "--drum-badge-bg": "#2f1725",
      "--drum-badge-border": "#632b4a",
      "--bass-color": "#4E8096",
      "--bass-subtle": "rgba(78, 128, 150, 0.20)",
      "--bass-badge-text": "#78A8BE",
      "--bass-badge-bg": "#15242b",
      "--bass-badge-border": "#2f505f",
      "--guitar-color-1": "#779977",
      "--guitar-color-1-subtle": "rgba(119, 153, 119, 0.20)",
      "--guitar-color-2": "#7799CC",
      "--guitar-color-2-subtle": "rgba(119, 153, 204, 0.20)",
      "--guitar-color-2-text": "#96B7E8",
      "--guitar-color-2-bg": "#162230",
      "--guitar-color-2-border": "#2e4460",
      "--guitar-stripe": "linear-gradient(90deg, #779977 45%, #7799CC 55%)",
      "--bg-main": "#181116",
      "--bg-sidebar": "#130c11",
      "--bg-card": "#22161f",
      "--border": "#422535",
      "--border-light": "#321927",
      "--muted": "#8e6c80",
      "--text-primary": "#f5e6ee",
      "--text-secondary": "#c2a3b5",
      "--mygo-blue": "var(--theme-primary)",
      "--mygo-blue-hover": "var(--theme-primary-hover)",
      "--mygo-blue-active": "var(--theme-primary-active)",
      "--mygo-light": "var(--theme-light)",
      "--mygo-subtle": "var(--theme-subtle)",
      "--tomori-sky": "var(--vocal-color)",
      "--taki-purple": "var(--drum-color)",
      "--soyo-yellow": "var(--bass-color)",
      "--anon-pink": "var(--guitar-color-1)",
      "--raana-green": "var(--guitar-color-2)",
      "--guitar-badge-color": "#8EB1E0",
      "color-scheme": "dark"
    },
    "speedPalette": [
      "#335566",
      "#7799CC",
      "#779977",
      "#BB9955",
      "#AA4477"
    ]
  },
  {
    "id": "yumemita",
    "name": "夢限大みゅーたいぷ",
    "primaryColor": "#FF7788",
    "tokens": {
      "--theme-primary": "#ff687c",
      "--theme-primary-hover": "#f74d64",
      "--theme-primary-active": "#d6324a",
      "--theme-light": "#ffe5eb",
      "--theme-subtle": "#fff2f5",
      "--theme-shadow": "rgba(120, 30, 50, 0.08)",
      "--seek-track-bg": "linear-gradient(90deg, #FFEE55, #FF7788)",
      "--vocal-color": "#E2A000",
      "--vocal-subtle": "rgba(255, 238, 85, 0.24)",
      "--vocal-badge-text": "#AD7800",
      "--vocal-badge-bg": "#fffde6",
      "--vocal-badge-border": "#f7e477",
      "--drum-color": "#EE5577",
      "--drum-subtle": "rgba(238, 85, 119, 0.16)",
      "--drum-badge-text": "#D53258",
      "--drum-badge-bg": "#fdf0f3",
      "--drum-badge-border": "#f7c0cc",
      "--bass-color": "#4477CC",
      "--bass-subtle": "rgba(68, 119, 204, 0.16)",
      "--bass-badge-text": "#2B60B7",
      "--bass-badge-bg": "#f0f5fc",
      "--bass-badge-border": "#bbd3f7",
      "--guitar-color-1": "#FF7799",
      "--guitar-color-1-subtle": "rgba(255, 119, 153, 0.16)",
      "--guitar-color-2": "#9977CC",
      "--guitar-color-2-subtle": "rgba(153, 119, 204, 0.16)",
      "--guitar-color-2-text": "#825DB7",
      "--guitar-color-2-bg": "#f7f2fc",
      "--guitar-color-2-border": "#dacef2",
      "--guitar-stripe": "linear-gradient(90deg, #FF7799 45%, #9977CC 55%)",
      "--bg-main": "#fff5f7",
      "--bg-sidebar": "#fdebed",
      "--bg-card": "#ffffff",
      "--border": "#f8ccd5",
      "--border-light": "#fbe3e8",
      "--muted": "#9c6775",
      "--text-primary": "#451b25",
      "--text-secondary": "#763b4b",
      "--mygo-blue": "var(--theme-primary)",
      "--mygo-blue-hover": "var(--theme-primary-hover)",
      "--mygo-blue-active": "var(--theme-primary-active)",
      "--mygo-light": "var(--theme-light)",
      "--mygo-subtle": "var(--theme-subtle)",
      "--tomori-sky": "var(--vocal-color)",
      "--taki-purple": "var(--drum-color)",
      "--soyo-yellow": "var(--bass-color)",
      "--anon-pink": "var(--guitar-color-1)",
      "--raana-green": "var(--guitar-color-2)",
      "--guitar-badge-color": "#9977CC",
      "color-scheme": "light"
    },
    "speedPalette": [
      "#4477CC",
      "#9977CC",
      "#FF7799",
      "#FFEE55",
      "#EE5577"
    ]
  },
  {
    "id": "millsage",
    "name": "millsage",
    "primaryColor": "#AA22EE",
    "tokens": {
      "--theme-primary": "#9e1fe2",
      "--theme-primary-hover": "#8610c8",
      "--theme-primary-active": "#6c06a3",
      "--theme-light": "#edd8fb",
      "--theme-subtle": "#f8f0ff",
      "--theme-shadow": "rgba(80, 20, 120, 0.08)",
      "--seek-track-bg": "linear-gradient(90deg, #77FFFF, #AA22EE)",
      "--vocal-color": "#26A85B",
      "--vocal-subtle": "rgba(153, 255, 153, 0.22)",
      "--vocal-badge-text": "#198846",
      "--vocal-badge-bg": "#eefbee",
      "--vocal-badge-border": "#b5f0bd",
      "--drum-color": "#D36BD3",
      "--drum-subtle": "rgba(238, 153, 238, 0.18)",
      "--drum-badge-text": "#BA48BA",
      "--drum-badge-bg": "#fcf2fc",
      "--drum-badge-border": "#f1c5f1",
      "--bass-color": "#00AFAF",
      "--bass-subtle": "rgba(119, 255, 255, 0.22)",
      "--bass-badge-text": "#008787",
      "--bass-badge-bg": "#eefcfc",
      "--bass-badge-border": "#adf0f0",
      "--guitar-color-1": "#FF4444",
      "--guitar-color-1-subtle": "rgba(255, 68, 68, 0.16)",
      "--guitar-color-2": "#5555FF",
      "--guitar-color-2-subtle": "rgba(85, 85, 255, 0.16)",
      "--guitar-color-2-text": "#3737E5",
      "--guitar-color-2-bg": "#f1f1ff",
      "--guitar-color-2-border": "#c6c6ff",
      "--guitar-stripe": "linear-gradient(90deg, #FF4444 45%, #5555FF 55%)",
      "--bg-main": "#f6f1fc",
      "--bg-sidebar": "#eee5f7",
      "--bg-card": "#ffffff",
      "--border": "#d9c8eb",
      "--border-light": "#e9dcf7",
      "--muted": "#7f629c",
      "--text-primary": "#2b1740",
      "--text-secondary": "#563973",
      "--mygo-blue": "var(--theme-primary)",
      "--mygo-blue-hover": "var(--theme-primary-hover)",
      "--mygo-blue-active": "var(--theme-primary-active)",
      "--mygo-light": "var(--theme-light)",
      "--mygo-subtle": "var(--theme-subtle)",
      "--tomori-sky": "var(--vocal-color)",
      "--taki-purple": "var(--drum-color)",
      "--soyo-yellow": "var(--bass-color)",
      "--anon-pink": "var(--guitar-color-1)",
      "--raana-green": "var(--guitar-color-2)",
      "--guitar-badge-color": "#7777FF",
      "color-scheme": "light"
    },
    "speedPalette": [
      "#5555FF",
      "#77FFFF",
      "#99FF99",
      "#EE99EE",
      "#FF4444"
    ]
  },
  {
    "id": "dumb-rock",
    "name": "一家Dumb Rock!",
    "primaryColor": "#FFAA33",
    "tokens": {
      "--theme-primary": "#f08b16",
      "--theme-primary-hover": "#d67406",
      "--theme-primary-active": "#b55c00",
      "--theme-light": "#fdeedb",
      "--theme-subtle": "#fff8ed",
      "--theme-shadow": "rgba(100, 50, 10, 0.08)",
      "--seek-track-bg": "linear-gradient(90deg, #FF7700, #FFAA33)",
      "--vocal-color": "#F56B00",
      "--vocal-subtle": "rgba(255, 119, 0, 0.16)",
      "--vocal-badge-text": "#CF5200",
      "--vocal-badge-bg": "#fff2e8",
      "--vocal-badge-border": "#ffcfad",
      "--drum-color": "#F5459E",
      "--drum-subtle": "rgba(255, 85, 170, 0.16)",
      "--drum-badge-text": "#D92783",
      "--drum-badge-bg": "#fdf0f6",
      "--drum-badge-border": "#fbc5df",
      "--bass-color": "#3C8080",
      "--bass-subtle": "rgba(68, 136, 136, 0.16)",
      "--bass-badge-text": "#2A6A6A",
      "--bass-badge-bg": "#eef5f5",
      "--bass-badge-border": "#b5d5d5",
      "--guitar-color-1": "#12B4EA",
      "--guitar-color-1-subtle": "rgba(18, 180, 234, 0.16)",
      "--guitar-color-2": "#7A7AEE",
      "--guitar-color-2-subtle": "rgba(122, 122, 238, 0.16)",
      "--guitar-color-2-text": "#5959DD",
      "--guitar-color-2-bg": "#f2f2fd",
      "--guitar-color-2-border": "#cecefe",
      "--guitar-stripe": "linear-gradient(90deg, #12B4EA 45%, #7A7AEE 55%)",
      "--bg-main": "#fbf5ed",
      "--bg-sidebar": "#f5ebd8",
      "--bg-card": "#ffffff",
      "--border": "#ebd5b4",
      "--border-light": "#f4e5ce",
      "--muted": "#94704e",
      "--text-primary": "#3d2511",
      "--text-secondary": "#694425",
      "--mygo-blue": "var(--theme-primary)",
      "--mygo-blue-hover": "var(--theme-primary-hover)",
      "--mygo-blue-active": "var(--theme-primary-active)",
      "--mygo-light": "var(--theme-light)",
      "--mygo-subtle": "var(--theme-subtle)",
      "--tomori-sky": "var(--vocal-color)",
      "--taki-purple": "var(--drum-color)",
      "--soyo-yellow": "var(--bass-color)",
      "--anon-pink": "var(--guitar-color-1)",
      "--raana-green": "var(--guitar-color-2)",
      "--guitar-badge-color": "#7A7AEE",
      "color-scheme": "light"
    },
    "speedPalette": [
      "#448888",
      "#9999FF",
      "#22CCFF",
      "#FF7700",
      "#FF55AA"
    ]
  }
] as Omit<BandTheme, 'colors'>[]).map(theme => ({ ...theme, colors: {
  vocals: theme.tokens['--vocal-color'], drums: theme.tokens['--drum-color'], bass: theme.tokens['--bass-color'],
  guitar: theme.tokens['--guitar-color-1'], piano: theme.tokens['--guitar-color-2'], other: theme.primaryColor
} }));

const CUSTOM_KEY = 'bandmixer_custom_themes';
const HEX = /^#[0-9A-F]{6}$/i;
function mix(color: string, withColor: string, amount: number): string {
  return '#' + [1, 3, 5].map(i => Math.round(parseInt(color.slice(i, i + 2), 16) * (1 - amount) + parseInt(withColor.slice(i, i + 2), 16) * amount).toString(16).padStart(2, '0')).join('').toUpperCase();
}
function readable(color: string): string {
  const linear = [1, 3, 5].map(i => { const v = parseInt(color.slice(i, i + 2), 16) / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
  return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2] > .179 ? '#17212B' : '#FFFFFF';
}
function customTokens(base: BandTheme, primary: string, colors: Record<Part, string>, background: string): Record<string, string> {
  const tokens = { ...base.tokens };
  const dark = readable(background) === '#FFFFFF';
  const surface = mix(background, '#FFFFFF', dark ? .06 : .78);
  tokens['color-scheme'] = dark ? 'dark' : 'light';
  tokens['--bg-main'] = background;
  tokens['--bg-sidebar'] = mix(background, dark ? '#000000' : primary, .08);
  tokens['--bg-card'] = surface;
  tokens['--text-primary'] = readable(background);
  tokens['--text-secondary'] = mix(tokens['--text-primary'], background, .22);
  tokens['--muted'] = mix(tokens['--text-primary'], background, .4);
  tokens['--border'] = mix(tokens['--text-primary'], background, .8);
  tokens['--border-light'] = mix(tokens['--text-primary'], background, .9);
  tokens['--theme-primary'] = primary;
  tokens['--theme-primary-hover'] = mix(primary, dark ? '#FFFFFF' : '#000000', .14);
  tokens['--theme-primary-active'] = mix(primary, '#000000', .28);
  tokens['--theme-light'] = mix(primary, surface, .86);
  tokens['--theme-subtle'] = mix(primary, surface, .94);
  tokens['--primary-contrast'] = readable(primary);
  const prefixes = { vocals: 'vocal', drums: 'drum', bass: 'bass', guitar: 'guitar-color-1', piano: 'guitar-color-2', other: 'other' };
  PARTS.forEach(part => {
    const color = colors[part];
    const prefix = prefixes[part];
    tokens[`--${prefix}${['vocals', 'drums', 'bass'].includes(part) ? '-color' : ''}`] = color;
    tokens[`--${prefix}-subtle`] = mix(color, surface, .84);
    const background = mix(color, surface, .9);
    tokens[`--${prefix}-badge-bg`] = background;
    tokens[`--${prefix}-badge-text`] = mix(color, dark ? '#FFFFFF' : '#000000', dark ? .25 : .24);
    tokens[`--${prefix}-badge-border`] = mix(color, surface, .55);
  });
  tokens['--guitar-color-2-text'] = tokens['--guitar-color-2-badge-text'];
  tokens['--guitar-color-2-bg'] = tokens['--guitar-color-2-badge-bg'];
  tokens['--guitar-color-2-border'] = tokens['--guitar-color-2-badge-border'];
  tokens['--guitar-stripe'] = `linear-gradient(90deg, ${colors.guitar} 45%, ${colors.piano} 55%)`;
  tokens['--guitar-badge-color'] = colors.piano;
  tokens['--seek-track-bg'] = `linear-gradient(90deg, ${colors.vocals}, ${primary})`;
  return tokens;
}
function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', label = '') {
  const node = document.createElement(tag); node.className = className; node.textContent = label; return node;
}
function button(label: string, click: () => void, className = 'button secondary small') {
  const node = element('button', className, label); node.type = 'button'; node.onclick = click; return node;
}
function swatches(theme: BandTheme, count: number) {
  const list = element('div', 'theme-members-list');
  (count === 6 ? DISPLAY_PARTS : PARTS.slice(0, 4)).forEach(part => {
    const chip = element('span', 'theme-member-chip');
    const dot = element('span', 'theme-member-dot');
    dot.style.background = count === 4 && part === 'other' ? `linear-gradient(90deg, ${theme.colors.guitar} 45%, ${theme.colors.piano} 55%)` : theme.colors[part];
    chip.append(dot, element('span', '', PART_NAMES[part])); list.append(chip);
  });
  return list;
}
export function mountThemes(onApply: () => void, onError: (error: string) => void) {
  let custom: BandTheme[] = [];
  let restoreError = false;
  try {
    const stored = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '{"version":1,"themes":[]}');
    if (stored.version !== 1 || !Array.isArray(stored.themes)) throw new Error();
    const ids = new Set(BUILTINS.map(t => t.id));
    for (const theme of stored.themes) {
      if (!theme || typeof theme.id !== 'string' || !theme.id.startsWith('custom-') || ids.has(theme.id) || typeof theme.name !== 'string' || !theme.name.trim() || !HEX.test(theme.primaryColor) || !theme.colors || !PARTS.every(p => typeof theme.colors[p] === 'string' && HEX.test(theme.colors[p])) || !theme.tokens || !['light', 'dark'].includes(theme.tokens['color-scheme']) || !Array.isArray(theme.speedPalette) || theme.speedPalette.length !== 5 || !theme.speedPalette.every((c: unknown) => typeof c === 'string' && HEX.test(c))) throw new Error();
      if ((theme.backgroundColor !== undefined && (typeof theme.backgroundColor !== 'string' || !HEX.test(theme.backgroundColor))) || !Object.entries(theme.tokens).every(([k, v]) => /^(--[a-z0-9-]+|color-scheme)$/.test(k) && typeof v === 'string' && !/[;{}<>@]|url\(/i.test(v))) throw new Error();
      ids.add(theme.id); custom.push({ ...theme, custom: true });
    }
  } catch { custom = []; restoreError = true; }
  let active = localStorage.getItem('bandmixer_theme') || 'mygo';
  const all = () => [...BUILTINS, ...custom];
  let activeTheme = all().find(t => t.id === active) || BUILTINS[0];
  const getActiveTheme = () => activeTheme;
  const grid = document.getElementById('theme-grid')!;
  const editor = element('dialog', 'theme-editor'); editor.id = 'theme-editor';
  document.body.append(editor);
  const paletteStyle = element('style'); paletteStyle.id = 'theme-palette'; document.head.append(paletteStyle);
  function applyTokens(theme: BandTheme) {
    const tokens = { ...theme.tokens };
    const dark = tokens['color-scheme'] === 'dark';
    const surface = tokens['--bg-card'];
    const prefixes: Record<Part, string> = { vocals: 'vocal', drums: 'drum', bass: 'bass', guitar: 'guitar-color-1', piano: 'guitar-color-2', other: 'other' };
    PARTS.forEach(part => {
      const prefix = prefixes[part], color = theme.colors[part];
      tokens[`--part-${part}`] = color;
      tokens[`--part-${part}-subtle`] = tokens[`--${prefix}-subtle`] || mix(color, surface, .84);
      tokens[`--part-${part}-bg`] = tokens[`--${prefix}-badge-bg`] || tokens[`--${prefix}-bg`] || mix(color, surface, .9);
      tokens[`--part-${part}-text`] = tokens[`--${prefix}-badge-text`] || tokens[`--${prefix}-text`] || mix(color, dark ? '#FFFFFF' : '#000000', dark ? .25 : .24);
      tokens[`--part-${part}-border`] = tokens[`--${prefix}-badge-border`] || tokens[`--${prefix}-border`] || mix(color, surface, .55);
    });
    // Commit the palette once; theme selection must not rebuild the clicked card.
    paletteStyle.textContent = ':root {' + Object.entries(tokens).map(([key, value]) => `${key}:${value}`).join(';') + '}';
    document.documentElement.dataset.theme = theme.id;
    onApply();
  }
  function updateSelection() {
    grid.querySelectorAll<HTMLElement>('.theme-card').forEach(card => {
      const selected = card.dataset.themeId === activeTheme.id;
      card.classList.toggle('selected', selected);
      card.querySelector('.theme-select')!.setAttribute('aria-pressed', String(selected));
      (card.querySelector('.theme-active-mark') as HTMLElement).hidden = !selected;
    });
  }
  function applyTheme(id = active) {
    const theme = all().find(t => t.id === id) || BUILTINS[0];
    try { localStorage.setItem('bandmixer_theme', theme.id); }
    catch { onError('테마 선택을 저장하지 못했습니다.'); return false; }
    active = theme.id; activeTheme = theme; applyTokens(theme); updateSelection(); return true;
  }
  function store(next: BandTheme[], nextActive = active) {
    if (restoreError) { onError('저장된 테마를 읽지 못했습니다. 기존 데이터를 보존하기 위해 저장을 중단했습니다.'); return false; }
    try {
      // One record writes the editable themes; selection has a separate existing key.
      localStorage.setItem(CUSTOM_KEY, JSON.stringify({ version: 1, themes: next }));
    } catch { onError('사용자 테마를 저장하지 못했습니다.'); return false; }
    custom = next; const applied = applyTheme(nextActive); renderThemeDialog(); return applied;
  }
  function openEditor(existing?: BandTheme) {
    editor.replaceChildren();
    editor.append(element('h2', '', existing ? '테마 편집' : '테마 제작'));
    const form = element('form', 'theme-form'); form.noValidate = true;
    const baseLabel = element('label', '', '기준 테마');
    const baseSelect = element('select');
    all().forEach(theme => { const option = element('option', '', theme.name); option.value = theme.id; baseSelect.append(option); });
    baseSelect.value = (existing || getActiveTheme()).id; baseLabel.append(baseSelect); form.append(baseLabel);
    const nameLabel = element('label', '', '테마 이름'); const name = element('input'); name.required = true; name.value = existing?.name || ''; nameLabel.append(name); form.append(nameLabel);
    const nameError = element('small', 'error'); form.append(nameError);
    const fields = element('div', 'theme-color-fields');
    const inputs = new Map<string, HTMLInputElement>();
    const errors = new Map<string, HTMLElement>();
    const pickers = new Map<string, HTMLInputElement>();
    (['primary', 'background', ...DISPLAY_PARTS] as const).forEach(key => {
      const label = element('label', '', key === 'primary' ? '전체 대표색' : key === 'background' ? '전체 배경색' : PART_NAMES[key]);
      const row = element('span', 'theme-color-input'); const picker = element('input'); picker.type = 'color'; const input = element('input');
      input.placeholder = '#RRGGBB'; input.spellcheck = false; input.setAttribute('aria-label', key === 'primary' ? '전체 대표색 HEX' : key === 'background' ? '전체 배경색 HEX' : `${PART_NAMES[key]} HEX`);
      const error = element('small', 'error'); error.id = `theme-error-${key}`; input.setAttribute('aria-describedby', error.id);
      picker.setAttribute('aria-label', key === 'primary' ? '전체 대표색 선택' : key === 'background' ? '전체 배경색 선택' : `${PART_NAMES[key]} 색 선택`);
      pickers.set(key, picker); picker.addEventListener('input', () => { input.value = picker.value.toUpperCase(); updatePreview(); });
      row.append(picker, input); label.append(row, error); fields.append(label); inputs.set(key, input); errors.set(key, error);
      input.addEventListener('input', updatePreview);
    });
    form.append(fields);
    const preview = element('div', 'theme-draft-preview'); form.append(preview);
    function readDraft() {
      const base = all().find(t => t.id === baseSelect.value)!;
      const primary = inputs.get('primary')!.value.trim().toUpperCase();
      const backgroundColor = inputs.get('background')!.value.trim().toUpperCase();
      const colors = Object.fromEntries(PARTS.map(p => [p, inputs.get(p)!.value.trim().toUpperCase()])) as Record<Part, string>;
      let valid = true;
      inputs.forEach((input, key) => {
        const ok = HEX.test(input.value.trim()); errors.get(key)!.textContent = ok ? '' : '#RRGGBB 형식으로 입력하세요.'; input.setAttribute('aria-invalid', String(!ok));
        if (ok) pickers.get(key)!.value = input.value.trim(); valid &&= ok;
      });
      if (!valid) return null;
      return { id: existing?.id || '', name: name.value.trim(), primaryColor: primary, backgroundColor, colors, tokens: customTokens(base, primary, colors, backgroundColor), speedPalette: [colors.vocals, colors.drums, colors.bass, colors.guitar, colors.piano], custom: true } satisfies BandTheme;
    }
    function updatePreview() {
      const draft = readDraft(); preview.replaceChildren();
      if (draft) { preview.append(element('small', '', '6 STEM'), swatches(draft, 6)); }
    }
    function fill(theme: BandTheme) {
      inputs.get('primary')!.value = theme.primaryColor;
      inputs.get('background')!.value = theme.backgroundColor || theme.tokens['--bg-main'];
      PARTS.forEach(p => { inputs.get(p)!.value = theme.colors[p]; }); updatePreview();
    }
    baseSelect.onchange = () => fill(all().find(t => t.id === baseSelect.value)!);
    fill(existing || getActiveTheme());
    const actions = element('div', 'dialog-actions'); actions.append(button('취소', () => editor.close()));
    const save = element('button', 'button primary', '저장'); save.type = 'submit'; actions.append(save); form.append(actions);
    form.onsubmit = event => {
      event.preventDefault(); const draft = readDraft(); nameError.textContent = name.value.trim() ? '' : '테마 이름을 입력하세요.';
      if (!draft || !draft.name) return;
      draft.id = existing?.id || `custom-${crypto.randomUUID()}`;
      const next = existing ? custom.map(t => t.id === draft.id ? draft : t) : [...custom, draft];
      if (store(next, draft.id)) editor.close();
    };
    editor.append(form); editor.showModal(); name.focus();
  }
  function renderThemeDialog() {
    grid.replaceChildren();
    if (restoreError) grid.append(element('p', 'error', '사용자 테마를 읽지 못했습니다. 기존 저장 데이터는 보존했습니다.'));
    all().forEach(theme => {
      const card = element('div', `theme-card ${theme.id === getActiveTheme().id ? 'selected' : ''}`);
      card.dataset.themeId = theme.id;
      card.addEventListener('click', event => { if (!(event.target as HTMLElement).closest('button')) applyTheme(theme.id); });
      const select = button(theme.name, () => applyTheme(theme.id), 'theme-select'); select.setAttribute('aria-pressed', String(theme.id === getActiveTheme().id));
      const dot = element('span', 'theme-primary-swatch'); dot.style.background = theme.primaryColor; select.prepend(dot);
      const mark = element('small', 'theme-active-mark', '✓ 사용 중'); mark.hidden = theme.id !== getActiveTheme().id; select.append(mark);
      card.append(select, swatches(theme, 6));
      if (theme.custom) {
        const actions = element('div', 'theme-card-actions');
        actions.append(button('편집', () => openEditor(theme)), button('삭제', () => store(custom.filter(t => t.id !== theme.id), active === theme.id ? 'mygo' : active)));
        card.append(actions);
      }
      grid.append(card);
    });
  }
  document.getElementById('theme-create')!.onclick = () => openEditor();
  return { getActiveTheme, applyTheme, renderThemeDialog };
}
