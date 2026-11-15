/**
 * 手錠ルールの部位(首・右足・左足・右腕・左腕)の絵(インラインSVG、外部アセット無し)。
 * 「封印された五体を1つずつ解き放つ」イメージのオリジナル絵柄: 石像のような部位に、封印の紋様と手錠。
 * - unlocked: 手錠が割れて外れ、鎖が千切れ、錠前が開いている(手錠解除カードの表面・外れた部位)。
 * - locked: 手錠と鎖が掛かったまま、錠前が閉じている(囚人カード上のまだ外れていない部位)。
 * 左右の部位は、右側の絵を左右反転して描く。
 */

import { CUFF_LOCATION_LABELS, type CuffLocation } from '../../shared/rules/cuffs.js';

const VIEWBOX = '0 0 60 84';

const STONE = '#cdbfa3';
const STONE_SHADE = '#8f8068';
const OUTLINE = '#3a2c20';
const GOLD = '#e0a94a';
const IRON = '#7d7468';
const IRON_DARK = '#4a443c';

type BodyPart = 'neck' | 'arm' | 'leg';

const PART_OF: Readonly<Record<CuffLocation, BodyPart>> = {
  neck: 'neck',
  rightArm: 'arm',
  leftArm: 'arm',
  rightLeg: 'leg',
  leftLeg: 'leg',
};

const MIRRORED: ReadonlySet<CuffLocation> = new Set(['leftArm', 'leftLeg']);

/** 部位ごとに手錠を掛ける高さ(手首・足首・首元)。 */
const CUFF_Y: Readonly<Record<BodyPart, number>> = { neck: 41, arm: 40, leg: 45 };

function frame(locked: boolean): string {
  const fill = locked ? '#221b17' : '#2e2419';
  const stroke = locked ? '#5a4636' : GOLD;
  return `
    <rect x="2" y="2" width="56" height="80" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="3"/>
    <rect x="6" y="6" width="48" height="64" rx="5" fill="none" stroke="${stroke}" stroke-width="0.8" opacity="0.6"/>
  `;
}

/** 部位の背後に浮かぶ封印陣(円+5つの点)。外れた部位では金色に光る。 */
function sealCircle(locked: boolean): string {
  const color = locked ? '#5a4636' : GOLD;
  const dots = Array.from({ length: 5 }, (_, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / 5;
    return `<circle cx="${(30 + 19 * Math.cos(a)).toFixed(1)}" cy="${(38 + 19 * Math.sin(a)).toFixed(1)}" r="1.4" fill="${color}"/>`;
  }).join('');
  return `
    <circle cx="30" cy="38" r="22" fill="${locked ? 'none' : 'rgba(224,169,74,0.12)'}" stroke="${color}" stroke-width="0.8" stroke-dasharray="2 2"/>
    <circle cx="30" cy="38" r="19" fill="none" stroke="${color}" stroke-width="0.5" opacity="0.7"/>
    ${dots}
  `;
}

function bodyPart(part: BodyPart): string {
  const style = `fill="${STONE}" stroke="${OUTLINE}" stroke-width="1.2" stroke-linejoin="round"`;
  switch (part) {
    case 'arm':
      // 前腕と、指を開いた手(上向き)。
      return `
        <path d="M23 70 L26 37 L35 37 L38 70 Z" ${style}/>
        <rect x="24" y="23" width="13" height="15" rx="4" ${style}/>
        <rect x="24.5" y="13" width="3" height="11" rx="1.5" ${style}/>
        <rect x="28" y="11" width="3" height="13" rx="1.5" ${style}/>
        <rect x="31.5" y="12" width="3" height="12" rx="1.5" ${style}/>
        <rect x="35" y="15" width="2.8" height="10" rx="1.4" ${style}/>
        <path d="M24 31 C19 29 17 25 18 22 C20 21 23 24 25 27" ${style}/>
        <path d="M28 50 L30 60 M33 47 L32 57" stroke="${STONE_SHADE}" stroke-width="0.8"/>
      `;
    case 'leg':
      // すねと足(つま先は外側へ)。
      return `
        <path d="M25 10 L36 10 L35 50 L26 50 Z" ${style}/>
        <path d="M25 48 L36 48 L36 58 L45 60 C49 61 49 66 45 66 L27 66 C24 66 23 62 24 58 Z" ${style}/>
        <path d="M28 20 L29 34 M33 18 L32 30" stroke="${STONE_SHADE}" stroke-width="0.8"/>
      `;
    case 'neck':
      // 頭部と首、肩。
      return `
        <path d="M10 68 C10 55 19 50 25 49 L35 49 C41 50 50 55 50 68 Z" ${style}/>
        <rect x="25" y="32" width="10" height="19" ${style}/>
        <ellipse cx="30" cy="22" rx="10" ry="12" ${style}/>
        <path d="M25 22 L28 22 M32 22 L35 22" stroke="${OUTLINE}" stroke-width="1.2" stroke-linecap="round"/>
        <path d="M27 28 C29 29.5 31 29.5 33 28" fill="none" stroke="${OUTLINE}" stroke-width="0.9"/>
        <path d="M18 58 L22 62 M42 58 L38 62" stroke="${STONE_SHADE}" stroke-width="0.8"/>
      `;
  }
}

/** 部位に刻まれた封印の紋様。外れた部位では消えかけている。 */
function runes(part: BodyPart, locked: boolean): string {
  const y = part === 'neck' ? 58 : part === 'arm' ? 55 : 28;
  const opacity = locked ? 0.9 : 0.25;
  return `<path d="M27 ${y} l3 -4 l3 4 l-3 4 Z M30 ${y - 4} v-3" fill="none" stroke="#6a3a8e" stroke-width="0.9" opacity="${opacity}"/>`;
}

function chainLink(cx: number, cy: number, rotate: number): string {
  return `<ellipse cx="${cx}" cy="${cy}" rx="3.2" ry="1.9" fill="none" stroke="${IRON}" stroke-width="1.3" transform="rotate(${rotate} ${cx} ${cy})"/>`;
}

function padlock(cx: number, cy: number, open: boolean): string {
  const shackle = open
    ? `<path d="M${cx - 3} ${cy - 2} v-4 a3 3 0 0 1 6 0 v-2" fill="none" stroke="${GOLD}" stroke-width="1.4"/>`
    : `<path d="M${cx - 3} ${cy - 2} v-3 a3 3 0 0 1 6 0 v3" fill="none" stroke="${IRON}" stroke-width="1.4"/>`;
  return `
    ${shackle}
    <rect x="${cx - 4.5}" y="${cy - 2}" width="9" height="7" rx="1.5" fill="${open ? GOLD : IRON}" stroke="${OUTLINE}" stroke-width="0.8"/>
    <circle cx="${cx}" cy="${cy + 1.2}" r="1" fill="${OUTLINE}"/>
  `;
}

/** 手錠が掛かったまま: 閉じた輪+画面外へ伸びる鎖+閉じた錠前。 */
function closedCuff(part: BodyPart): string {
  const y = CUFF_Y[part];
  const width = part === 'neck' ? 14 : 15;
  const x = 30 - width / 2;
  const links = [0, 1, 2, 3].map((i) => chainLink(x + width + 3 + i * 5, y + i * 1.5, 15)).join('');
  return `
    <rect x="${x}" y="${y - 3}" width="${width}" height="6" rx="2" fill="${IRON}" stroke="${IRON_DARK}" stroke-width="1"/>
    <line x1="${x + 2}" y1="${y}" x2="${x + width - 2}" y2="${y}" stroke="${IRON_DARK}" stroke-width="0.6"/>
    ${links}
    ${padlock(x - 2, y + 7, false)}
  `;
}

/** 手錠が外れた: 割れて開いた輪+千切れて落ちる鎖+開いた錠前+光。 */
function openCuff(part: BodyPart): string {
  const y = CUFF_Y[part];
  const rays = [-60, -30, 0, 30, 60, 120, 150, 180, 210, 240]
    .map((deg) => {
      const a = (deg * Math.PI) / 180;
      const r1 = 11;
      const r2 = 16;
      return `<line x1="${(30 + r1 * Math.cos(a)).toFixed(1)}" y1="${(y + r1 * Math.sin(a)).toFixed(1)}" x2="${(30 + r2 * Math.cos(a)).toFixed(1)}" y2="${(y + r2 * Math.sin(a)).toFixed(1)}" stroke="${GOLD}" stroke-width="1" stroke-linecap="round" opacity="0.8"/>`;
    })
    .join('');
  return `
    ${rays}
    <g transform="rotate(-28 22 ${y})"><rect x="15" y="${y - 3}" width="8" height="6" rx="2" fill="${IRON}" stroke="${IRON_DARK}" stroke-width="1"/></g>
    <g transform="rotate(28 38 ${y})"><rect x="37" y="${y - 3}" width="8" height="6" rx="2" fill="${IRON}" stroke="${IRON_DARK}" stroke-width="1"/></g>
    ${chainLink(48, y + 9, 40)}
    ${chainLink(51, y + 15, 70)}
    ${chainLink(11, y + 12, -50)}
    ${padlock(13, y - 8, true)}
    <path d="M44 ${y - 12} l1.2 2.8 l2.8 1.2 l-2.8 1.2 l-1.2 2.8 l-1.2 -2.8 l-2.8 -1.2 l2.8 -1.2 Z" fill="${GOLD}"/>
  `;
}

function label(location: CuffLocation, locked: boolean): string {
  return `<text x="30" y="79" text-anchor="middle" font-size="8" font-weight="bold" fill="${locked ? '#8a7a6a' : GOLD}" font-family="sans-serif">${CUFF_LOCATION_LABELS[location]}</text>`;
}

/** 部位の絵。`locked`=trueならまだ手錠が掛かっている状態、falseなら外れた状態(手錠解除カードの表面)。 */
export function cuffPartSvg(location: CuffLocation, locked: boolean): string {
  const part = PART_OF[location];
  const art = `${sealCircle(locked)}${bodyPart(part)}${runes(part, locked)}${locked ? closedCuff(part) : openCuff(part)}`;
  const drawn = MIRRORED.has(location) ? `<g transform="translate(60 0) scale(-1 1)">${art}</g>` : art;
  const dim = locked ? '<rect x="2" y="2" width="56" height="80" rx="8" fill="#000" opacity="0.25"/>' : '';
  return `<svg viewBox="${VIEWBOX}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${CUFF_LOCATION_LABELS[location]}">${frame(locked)}${drawn}${dim}${label(location, locked)}</svg>`;
}

/** 手錠解除カードの裏面(鍵穴の紋章)。 */
export function releaseCardBackSvg(): string {
  return `<svg viewBox="${VIEWBOX}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="手錠解除カード(裏)">
    <rect x="2" y="2" width="56" height="80" rx="8" fill="#2a1f18" stroke="${GOLD}" stroke-width="3"/>
    <rect x="7" y="7" width="46" height="70" rx="5" fill="none" stroke="${GOLD}" stroke-width="0.8" stroke-dasharray="3 2"/>
    <circle cx="30" cy="38" r="15" fill="#3a2c20" stroke="${GOLD}" stroke-width="1.5"/>
    <circle cx="30" cy="34" r="4.5" fill="${GOLD}"/>
    <path d="M27.5 36 L26 46 L34 46 L32.5 36 Z" fill="${GOLD}"/>
    <text x="30" y="68" text-anchor="middle" font-size="7" font-weight="bold" fill="${GOLD}" font-family="sans-serif">手錠解除</text>
  </svg>`;
}
