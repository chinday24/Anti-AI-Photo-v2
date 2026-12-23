// Generates src/theme-light.css: a "light" theme layered over the dark hex-based
// Tailwind classes. Run: node scripts/gen-light-theme.mjs
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve('src');
const OUT = path.join(SRC, 'theme-light.css');

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (p.endsWith('.tsx')) acc.push(p);
  }
  return acc;
}
const files = walk(SRC);
const allText = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
const appText = fs.readFileSync(path.join(SRC, 'App.tsx'), 'utf8');
const hs = appText.indexOf('<header');
const he = appText.indexOf('</header>');
const headerText = hs >= 0 && he > hs ? appText.slice(hs, he) : '';

// ---- Palette -------------------------------------------------------------
const BLUE = [37, 99, 235]; // #2563EB
const BLUE_NAVY = [96, 165, 250]; // #60A5FA (accent on navy)

const TEXT = {
  F4F3EF: '#111827', E4E4E7: '#1F2937', D4D4D8: '#374151', A1A1AA: '#4B5563',
  '71717A': '#4B5563', '52525B': '#6B7280', '0B0B0C': '#FFFFFF',
  F0B84F: '#1D4ED8', F6D58E: '#1D4ED8', F5E6C4: '#1E40AF', E4F7EA: '#166534',
  '4ADE80': '#16A34A', '86EFAC': '#15803D', BBF7D0: '#166534', FCA5A5: '#B91C1C',
  F87171: '#DC2626', F59E0B: '#B45309',
};
const WELL = ['0B0B0C','09090B','09090A','0A0A0D','0B0B0D','0B0B0E','0D0D10','0E0E12','0F0F12','0F0F13','0E0E10x','070708'];
const CARD = ['111114','111113','101012','121216','141416','141418','161619','16161A','17171A','17171B','101012'];
const INNER = ['19191D','19191E','1A1A1F','1A1A20','1C1C20','1C1C22','1E1E22','1E1E24','1F1F24','1F1F25','1F1F26','1E1E22'];
const RAISED = ['232329','24242B','24242C','222227','222228','26262C','26262E','2A2A31','2A2A32','2A2A34','2C2C34','2F2F38','2A2A31'];
const AMBER = ['211C10','1D1A12','1F1A11','2A2315','2A2215','19150E','1E1910','1A1610','2E2614','211612','1D180F'];
const AMBER_HOVER = ['2A2315','2A2215','2E2614'];
const GREEN = ['141A15','101812','111914','111A14','101A14','121A14','14231A','17231A'];
const GREEN_HOVER = ['17231A'];
const RED = ['2A1A1A','3A2222','311A1A','231414','1A1111'];
const RED_HOVER = ['3A2222','311A1A'];

function bgLight(hex, hover) {
  if (hex === '0E0E10') return '#F8FAFC'; // sub-bars; the top <header> gets its own navy gradient
  if (hex === 'E5A93B') return '#2563EB';
  if (hex === 'F0B84F') return '#1D4ED8';
  if (WELL.includes(hex)) return '#F3F4F6';
  if (CARD.includes(hex)) return '#FFFFFF';
  if (AMBER.includes(hex)) return hover && AMBER_HOVER.includes(hex) ? '#DBEAFE' : '#EFF6FF';
  if (GREEN.includes(hex)) return hover && GREEN_HOVER.includes(hex) ? '#DCFCE7' : '#F0FDF4';
  if (RED.includes(hex)) return hover && RED_HOVER.includes(hex) ? '#FEE2E2' : '#FEF2F2';
  if (INNER.includes(hex)) return hover ? '#E5E7EB' : '#F3F4F6';
  if (RAISED.includes(hex)) return '#E5E7EB';
  return null;
}
function borderLight(hex) {
  if (hex === '0B0B0C') return '#FFFFFF';
  if (hex === '4ADE80') return '#16A34A';
  return null;
}
const rgba = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
const hexToRgb = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
const alphaOf = (s) => (s === undefined ? null : s.startsWith('[') ? Number(s.slice(1, -1)) : Number(s) / 100);

const PROP = {
  bg: 'background-color', text: 'color', border: 'border-color', ring: '--tw-ring-color',
  fill: 'fill', accent: 'accent-color', from: '--tw-gradient-from', to: '--tw-gradient-to',
  via: '--tw-gradient-via',
};

function colorFor(kind, hex, alpha, hover, navy) {
  hex = hex.toUpperCase();
  const withAlpha = (value) => {
    if (alpha === null) return value;
    const rgb = value.startsWith('rgba') ? null : hexToRgb(value.slice(1));
    return rgb ? rgba(rgb, alpha) : value;
  };
  if (navy) {
    // On the navy bar keep the original dark look; only recolor the accent.
    if (hex === 'E5A93B') {
      if (kind === 'text' || kind === 'fill') return alpha === null ? '#60A5FA' : rgba(BLUE_NAVY, alpha);
      if (alpha === null) return '#2563EB';
      return rgba(BLUE_NAVY, alpha);
    }
    if (hex === 'F0B84F') return kind === 'bg' ? '#1D4ED8' : '#93C5FD';
    if (kind === 'text') {
      const m = { '0B0B0C': '#FFFFFF', F4F3EF: '#F8FAFC', A1A1AA: '#CBD5E1', '71717A': '#94A3B8' };
      return m[hex] ?? null; // null -> keep original
    }
    if (kind === 'bg') {
      const m = { '09090B': '#0F172A', '1F1F25': '#334155' };
      return m[hex] ?? null;
    }
    return null;
  }
  if (hex === 'E5A93B') return alpha === null ? rgbHex(BLUE) : rgba(BLUE, alpha);
  if (kind === 'text') {
    const v = TEXT[hex];
    return v ? withAlpha(v) : null;
  }
  if (kind === 'bg') {
    const v = bgLight(hex, hover);
    return v ? withAlpha(v) : null;
  }
  if (kind === 'border') {
    const v = borderLight(hex);
    return v ? withAlpha(v) : null;
  }
  if (kind === 'from') return hex === '17171B' ? '#FFFFFF' : null;
  if (kind === 'to') return hex === '111114' ? '#F3F4F6' : null;
  return null;
}
const rgbHex = (rgb) => '#' + rgb.map((n) => n.toString(16).padStart(2, '0')).join('').toUpperCase();

const VARIANTS = {
  '': (t) => `[class~="${t}"]`,
  'hover:': (t) => `[class~="hover:${t}"]:hover`,
  'focus:': (t) => `[class~="focus:${t}"]:focus`,
  'placeholder:': (t) => `[class~="placeholder:${t}"]::placeholder`,
};

function collect(text) {
  const out = new Map(); // key -> {variant, token, kind, hex?, alpha, white}
  const hexRe = /((?:[a-z-]+:)*)(bg|text|border|ring|fill|accent|from|to|via)-\[#([0-9A-Fa-f]{6})\](?:\/(\[[0-9.]+\]|\d+))?/g;
  const whiteRe = /((?:[a-z-]+:)*)(bg|border)-white\/(\[[0-9.]+\]|\d+)/g;
  let m;
  while ((m = hexRe.exec(text))) {
    const [full, variant, kind, hex, a] = m;
    if (!(variant in VARIANTS)) continue;
    const token = full.slice(variant.length);
    out.set(full, { variant, token, kind, hex, alpha: alphaOf(a) });
  }
  while ((m = whiteRe.exec(text))) {
    const [full, variant, kind, a] = m;
    if (!(variant in VARIANTS)) continue;
    const token = full.slice(variant.length);
    out.set(full, { variant, token, kind, white: true, alpha: alphaOf(a) });
  }
  return out;
}

const light = collect(allText);
const navy = collect(headerText);
const rules = [];
const unmapped = new Set();

for (const e of light.values()) {
  const sel = VARIANTS[e.variant](e.token);
  const hover = e.variant === 'hover:';
  let value;
  if (e.white) {
    value = e.kind === 'bg' ? rgba([17, 24, 39], e.alpha) : e.alpha >= 0.14 ? '#D1D5DB' : '#E5E7EB';
    if (hover && e.kind === 'border') value = '#9CA3AF';
    rules.push(`html[data-theme="light"] ${sel}{${PROP[e.kind]}:${value}}`);
    continue;
  }
  value = colorFor(e.kind, e.hex, e.alpha, hover, false);
  if (!value) {
    if (e.kind === 'bg' || e.kind === 'text') unmapped.add(`${e.kind}-[#${e.hex}]`);
    continue;
  }
  rules.push(`html[data-theme="light"] ${sel}{${PROP[e.kind]}:${value}}`);
}

// Navy header: restore original dark look inside it, except for the accent.
const navyRules = [];
for (const e of navy.values()) {
  const sel = VARIANTS[e.variant](e.token);
  const hover = e.variant === 'hover:';
  let value;
  if (e.white) {
    value = e.kind === 'bg' ? rgba([255, 255, 255], e.alpha) : rgba([255, 255, 255], e.alpha);
    if (e.kind === 'border') value = rgba([255, 255, 255], Math.max(e.alpha, 0.12));
  } else {
    const v = colorFor(e.kind, e.hex, e.alpha, hover, true);
    value = v ?? (e.alpha === null ? `#${e.hex.toUpperCase()}` : rgba(hexToRgb(e.hex), e.alpha));
  }
  navyRules.push(`html[data-theme="light"] header ${sel}{${PROP[e.kind]}:${value}}`);
}

const css = `/* AUTO-GENERATED by scripts/gen-light-theme.mjs - do not edit by hand.
   Light theme: white cards, ice-grey surfaces (#F3F4F6 / #E5E7EB), navy nav (#1E293B),
   royal-blue accent (#2563EB), text #111827 / #6B7280. */

html[data-theme="light"] {
  color-scheme: light;
  --bg-canvas: #ffffff;
  --bg-surface: #ffffff;
  --bg-elevated: #f3f4f6;
  --border-subtle: #e5e7eb;
  --border-strong: #d1d5db;
  --text-primary: #111827;
  --text-secondary: #6b7280;
  --text-muted: #9ca3af;
  --accent: #2563eb;
  --accent-hover: #1d4ed8;
}

html[data-theme="light"] body { background-color: #ffffff; color: #111827; }

html[data-theme="light"] input[type="range"].studio-slider::-webkit-slider-runnable-track { background: #d1d5db; }
html[data-theme="light"] input[type="range"].studio-slider::-moz-range-track { background: #d1d5db; }
html[data-theme="light"] input[type="range"].studio-slider::-webkit-slider-thumb {
  background: #ffffff; border-color: #2563eb; box-shadow: 0 1px 4px rgba(17, 24, 39, 0.25);
}
html[data-theme="light"] input[type="range"].studio-slider::-moz-range-thumb {
  background: #ffffff; border-color: #2563eb; box-shadow: 0 1px 4px rgba(17, 24, 39, 0.25);
}
html[data-theme="light"] .studio-scroll { scrollbar-color: #cbd5e1 transparent; }
html[data-theme="light"] .studio-scroll::-webkit-scrollbar-thumb { background: #cbd5e1; }
html[data-theme="light"] .studio-scroll::-webkit-scrollbar-thumb:hover { background: #94a3b8; }

/* Footer icon buttons use hover:text-white on a dark bar */
html[data-theme="light"] footer [class~="hover:text-white"]:hover { color: #111827; }

/* ---- Modern polish (light only) ---- */
html[data-theme="light"] body { -webkit-font-smoothing: antialiased; }

/* Soft elevated cards */
${CARD.map((h) => `html[data-theme="light"] [class~="bg-[#${h}]"][class*="rounded"]`).join(',\n')} {
  box-shadow: 0 1px 2px rgba(16, 24, 40, 0.05), 0 1px 3px rgba(16, 24, 40, 0.06);
}

/* Primary buttons: gradient blue + soft glow */
html[data-theme="light"] :not(header) > [class~="bg-[#E5A93B]"][class*="px-"] {
  background-image: linear-gradient(180deg, #3b82f6 0%, #2563eb 100%);
  box-shadow: 0 1px 2px rgba(37, 99, 235, 0.35), 0 4px 10px -4px rgba(37, 99, 235, 0.45);
}
html[data-theme="light"] :not(header) > [class~="hover:bg-[#F0B84F]"]:hover {
  background-image: linear-gradient(180deg, #2563eb 0%, #1d4ed8 100%);
}

/* Inputs: clear focus glow */
html[data-theme="light"] input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):focus,
html[data-theme="light"] select:focus,
html[data-theme="light"] textarea:focus {
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.15);
}
/* Sliders: no box around the whole row on focus; ring the thumb for keyboard users */
html[data-theme="light"] input[type="range"]:focus { outline: none; box-shadow: none; }
html[data-theme="light"] input[type="range"].studio-slider:focus-visible::-webkit-slider-thumb {
  box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.25);
}
html[data-theme="light"] input[type="range"].studio-slider:focus-visible::-moz-range-thumb {
  box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.25);
}

/* Navy bar: depth */
html[data-theme="light"] header {
  background-image: linear-gradient(180deg, #243247 0%, #1e293b 100%);
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.18);
  position: relative;
  z-index: 10;
}

/* ---- Light mapping ---- */
${rules.join('\n')}

/* ---- Navy top bar: keep dark look, blue accent ---- */
html[data-theme="light"] header { color: #f8fafc; }
${navyRules.join('\n')}

/* ---- Section summary badges: readable chip (after mapping so it wins) ---- */
html[data-theme="light"] .section-badge {
  background-color: #eff6ff;
  border-color: #bfdbfe;
  color: #1e40af;
  font-weight: 600;
}

/* ---- Colour-tab slider icons + gradient tracks ---- */
html[data-theme="light"] .edit-slider-icon { color: #2563eb; }
html[data-theme="light"] input[type="range"].tone-slider::-webkit-slider-thumb { border-color: #2563eb; }
html[data-theme="light"] input[type="range"].tone-slider::-moz-range-thumb { border-color: #2563eb; }
html[data-theme="light"] input[type="range"].tone-slider:focus-visible::-webkit-slider-thumb {
  box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.25);
}
html[data-theme="light"] input[type="range"].tone-slider:focus-visible::-moz-range-thumb {
  box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.25);
}

/* ---- Editor tool tabs: dark text on white, solid blue when active ---- */
html[data-theme="light"] .edit-tool-tabs { background-color: #ffffff; }
html[data-theme="light"] .edit-tool-tabs button {
  color: #1f2937;
  font-size: 11px;
  font-weight: 600;
}
html[data-theme="light"] .edit-tool-tabs button:hover { background-color: #eff6ff; color: #1d4ed8; }
html[data-theme="light"] .edit-tool-tabs button[aria-pressed="true"] {
  background-color: #2563eb;
  border-color: #2563eb;
  color: #ffffff;
}

/* ---- "Chép gửi khách": larger, bolder label ---- */
html[data-theme="light"] header .copy-client-btn { font-size: 13px; font-weight: 700; }
html[data-theme="light"] header .copy-client-btn[class~="bg-[#E5A93B]"] {
  background-image: linear-gradient(180deg, #2563eb 0%, #1d4ed8 100%);
  color: #ffffff;
}

/* ---- Output action bar (bottom-right): white card instead of navy strip ---- */
html[data-theme="light"] .output-bar {
  background-color: #f8fafc;
  border-color: #e2e8f0;
}
html[data-theme="light"] .output-bar-card {
  background-color: #ffffff;
  border-color: #e2e8f0;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04), 0 8px 24px -12px rgba(15, 23, 42, 0.18);
}
html[data-theme="light"] .output-bar-cancel {
  border-color: #fecaca;
  color: #dc2626;
}
html[data-theme="light"] .output-bar-cancel:not(:disabled):hover {
  background-color: #fef2f2;
  border-color: #fca5a5;
}
`;

fs.writeFileSync(OUT, css);
console.log(`wrote ${OUT}: ${rules.length} light rules, ${navyRules.length} navy rules`);
if (unmapped.size) console.log('unmapped (kept dark):', [...unmapped].join(', '));
