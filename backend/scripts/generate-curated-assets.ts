// 生成 D5 预置精选成品参考图（确定性 SVG，无外链）。运行：npm run assets:gen
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CURATED_CATEGORIES, type CuratedCategory } from '../src/domain/curatedImages';

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h;
}

function rng(seed: number) {
  let x = seed || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return (x % 10000) / 10000;
  };
}

function shapes(c: CuratedCategory): string {
  const r = rng(hash(c.file));
  const [, mid, dark] = c.palette;
  const out: string[] = [];
  switch (c.kind) {
    case 'bowl':
      out.push(`<ellipse cx="160" cy="130" rx="86" ry="14" fill="#00000012"/>`);
      out.push(`<path d="M74 92 h172 a86 62 0 0 1 -172 0z" fill="#fff" stroke="${dark}" stroke-width="3"/>`);
      out.push(`<ellipse cx="160" cy="92" rx="86" ry="14" fill="${mid}" stroke="${dark}" stroke-width="3"/>`);
      for (let i = 0; i < 7; i++) out.push(`<circle cx="${110 + r() * 100}" cy="${88 + r() * 8}" r="${4 + r() * 5}" fill="${dark}" opacity=".55"/>`);
      out.push(`<path d="M130 70 q-8 -14 0 -26 M165 68 q-8 -14 0 -26 M200 70 q-8 -14 0 -26" stroke="#bbb" stroke-width="3" fill="none" stroke-linecap="round"/>`);
      break;
    case 'pile':
      out.push(`<ellipse cx="160" cy="112" rx="104" ry="64" fill="#fff" stroke="#ddd" stroke-width="3"/>`);
      for (let i = 0; i < 16; i++) {
        const a = r() * Math.PI * 2;
        const d = r() * 52;
        out.push(`<circle cx="${160 + Math.cos(a) * d * 1.4}" cy="${110 + Math.sin(a) * d * 0.8}" r="${9 + r() * 12}" fill="${i % 3 === 0 ? dark : mid}" opacity="${0.75 + r() * 0.25}"/>`);
      }
      break;
    case 'slices':
      out.push(`<ellipse cx="160" cy="112" rx="104" ry="64" fill="#fff" stroke="#ddd" stroke-width="3"/>`);
      for (let i = 0; i < 6; i++) {
        out.push(`<rect x="${88 + i * 28}" y="${82 + (i % 2) * 14}" width="34" height="46" rx="8" fill="${i % 2 ? mid : dark}" transform="rotate(${-12 + i * 5} ${105 + i * 28} 105)"/>`);
      }
      break;
    case 'round':
      out.push(`<ellipse cx="160" cy="112" rx="104" ry="64" fill="#fff" stroke="#ddd" stroke-width="3"/>`);
      out.push(`<circle cx="160" cy="108" r="46" fill="${mid}" stroke="${dark}" stroke-width="3"/>`);
      for (let i = 0; i < 5; i++) out.push(`<circle cx="${135 + r() * 50}" cy="${90 + r() * 36}" r="${3 + r() * 4}" fill="${dark}" opacity=".6"/>`);
      break;
    case 'fruit':
      out.push(`<ellipse cx="160" cy="116" rx="100" ry="60" fill="#fff" stroke="#ddd" stroke-width="3"/>`);
      out.push(`<circle cx="130" cy="108" r="34" fill="${mid}"/><circle cx="196" cy="112" r="30" fill="${mid}" opacity=".85"/>`);
      out.push(`<path d="M130 76 q10 -18 28 -16 q-6 16 -28 16z" fill="${dark}"/>`);
      out.push(`<path d="M196 84 q8 -16 24 -14 q-4 14 -24 14z" fill="${dark}"/>`);
      break;
    case 'stack':
      out.push(`<ellipse cx="160" cy="112" rx="104" ry="64" fill="#fff" stroke="#ddd" stroke-width="3"/>`);
      for (let i = 0; i < 4; i++) out.push(`<rect x="${112 + (i % 2) * 12}" y="${70 + i * 16}" width="92" height="22" rx="6" fill="${i % 2 ? mid : '#fff'}" stroke="${dark}" stroke-width="2"/>`);
      break;
    case 'cup':
      out.push(`<ellipse cx="160" cy="138" rx="70" ry="10" fill="#00000012"/>`);
      out.push(`<path d="M104 70 h112 l-12 66 a12 8 0 0 1 -12 8 h-64 a12 8 0 0 1 -12 -8z" fill="#fff" stroke="${dark}" stroke-width="3"/>`);
      out.push(`<path d="M110 92 h100 l-8 44 h-84z" fill="${mid}" opacity=".8"/>`);
      out.push(`<circle cx="140" cy="76" r="9" fill="${dark}" opacity=".7"/><circle cx="170" cy="72" r="8" fill="${c.palette[2]}" opacity=".5"/>`);
      break;
  }
  return out.join('');
}

export function renderSvg(c: CuratedCategory): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 240" width="320" height="240" role="img" aria-label="${c.label}">
<title>${c.label}</title>
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.palette[0]}"/><stop offset="1" stop-color="${c.palette[1]}"/></linearGradient></defs>
<rect width="320" height="240" fill="url(#g)"/>
${shapes(c)}
</svg>
`;
}

const dir = join(__dirname, '..', 'assets', 'curated');
mkdirSync(dir, { recursive: true });
for (const c of CURATED_CATEGORIES) writeFileSync(join(dir, c.file), renderSvg(c));
console.log(`generated ${CURATED_CATEGORIES.length} curated svg files -> ${dir}`);
