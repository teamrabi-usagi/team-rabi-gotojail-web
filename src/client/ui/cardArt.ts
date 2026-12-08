/**
 * カード種別ごとのカード絵(インラインSVG)。紙のテストプレイキット(カードデザイン一覧.png)に合わせた見た目。
 * `CardKind | 'hidden'` + 番号(1〜5、安全カードのみ)から直接SVG文字列を生成する。
 * 文字は index.html で読み込む Dela Gothic One / Zen Kaku Gothic New を使う。
 */

import type { CardKind, ChanceRole } from '../../shared/types.js';
import guardRabbitSvg from '../assets/guard-rabbit.svg?raw';

export type CardArtKind = CardKind | 'hidden';

const CARD_VIEWBOX = '0 0 60 84';
export const INK = '#1d1720';
const RED = '#b3263a';
export const DELA = `font-family="'Dela Gothic One', sans-serif"`;
export const ZEN = `font-family="'Zen Kaku Gothic New', sans-serif" font-weight="900"`;

/** キットの地色(内側)。外側は白ふち。 */
const FILL = {
  safe: '#cdefd8',
  bomb: '#ffb9b0',
  chance: '#fff0a6',
} as const;

/** 白ふち + 内側の地色。 */
export function frame(fill: string): string {
  return `<rect x="0.5" y="0.5" width="59" height="83" rx="5" fill="#ffffff"/>
    <rect x="3" y="3" width="54" height="78" rx="3.5" fill="${fill}"/>`;
}

/** 上辺中央の OPEN(白地に黒文字)と、下辺中央の上下逆さ CLOSE(黒地に白文字)。 */
export function openClose(): string {
  return `
    <rect x="21" y="5" width="18" height="6" rx="3" fill="#ffffff" stroke="${INK}" stroke-width="0.8"/>
    <text x="30" y="9.6" text-anchor="middle" font-size="4.2" fill="${INK}" ${DELA}>OPEN</text>
    <g transform="rotate(180 30 76)">
      <rect x="21" y="73" width="18" height="6" rx="3" fill="${INK}"/>
      <text x="30" y="77.6" text-anchor="middle" font-size="4.2" fill="#ffffff" ${DELA}>CLOSE</text>
    </g>`;
}

export function title(text: string, size: number, y = 61): string {
  return `<text x="30" y="${y}" text-anchor="middle" font-size="${size}" fill="${INK}" ${DELA}>${text}</text>`;
}

export function caption(text: string, y = 67.5, size = 3.4): string {
  return `<text x="30" y="${y}" text-anchor="middle" font-size="${size}" fill="#3a3340" ${ZEN}>${text}</text>`;
}

/** セーフカードの左上の番号。手札の小さい表示でも読めるよう大きめ。 */
function cornerNumber(number: number | null): string {
  if (number === null) {
    return '';
  }
  return `<text x="5" y="21" font-size="18" fill="${INK}" ${DELA}>${number}</text>`;
}

export function hiddenArt(): string {
  const stripes = Array.from({ length: 12 }, (_, i) => {
    const x = -60 + i * 12;
    return `<path d="M${x} 78 L${x + 60} 0 L${x + 66} 0 L${x + 6} 78 Z" fill="#3a3344"/>`;
  }).join('');
  return `
    ${frame('#2a2230')}
    <svg x="3" y="3" width="54" height="78" viewBox="0 0 54 78">${stripes}</svg>
    <rect x="11" y="20" width="38" height="44" rx="3.5" fill="#ffffff" stroke="${INK}" stroke-width="1.2"/>
    <circle cx="30" cy="31" r="6" fill="none" stroke="${INK}" stroke-width="1.4"/>
    <circle cx="30" cy="29.8" r="1.9" fill="${INK}"/>
    <path d="M29 30.5 L28.4 34.5 H31.6 L31 30.5 Z" fill="${INK}"/>
    <text x="30" y="48" text-anchor="middle" font-size="8.5" fill="${INK}" ${DELA}>GOTO</text>
    <text x="30" y="57.5" text-anchor="middle" font-size="8.5" fill="${INK}" ${DELA}>JAIL!</text>
  `;
}

function carrot(): string {
  return `
    <g transform="rotate(30 30 33)" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round">
      <path d="M30 22 L26 16 M30 22 L30 14 M30 22 L34 16" fill="none" stroke="#3c7a4e" stroke-width="2"/>
      <path d="M24.5 23 Q30 20 35.5 23 L31 46 Q30 48 29 46 Z" fill="#f08a3c"/>
      <path d="M27 29 L30 29.5 M28 35 L31 35.5 M28.8 41 L30.6 41.3" fill="none"/>
    </g>`;
}

function plainArt(number: number | null): string {
  return `
    ${frame(FILL.safe)}
    ${openClose()}
    ${cornerNumber(number)}
    ${carrot()}
    ${title('セーフ', 9.5)}
    ${caption('めくれたら生き残り')}
  `;
}

/** キットの看守うさぎ(viewBox 0 0 200 240)を指定の枠に置く。 */
export function guardRabbit(x: number, y: number, width: number): string {
  const height = (width * 240) / 200;
  return guardRabbitSvg.replace('<svg ', `<svg x="${x}" y="${y}" width="${width}" height="${height}" `);
}

function guardArt(number: number | null): string {
  return `
    ${frame(FILL.safe)}
    ${openClose()}
    ${guardRabbit(15, 13, 32)}
    ${cornerNumber(number)}
    ${title('セーフ', 9.5, 59.5)}
    <rect x="12.5" y="62.5" width="35" height="6" rx="3" fill="${RED}"/>
    <text x="30" y="66.9" text-anchor="middle" font-size="3.6" fill="#ffffff" ${ZEN}>看守イベント発生!</text>
  `;
}

function starPath(cx: number, cy: number, r: number): string {
  const points = Array.from({ length: 10 }, (_, i) => {
    const radius = i % 2 === 0 ? r : r * 0.45;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    return `${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)}`;
  });
  return `M${points.join(' L')} Z`;
}

/** チャンスカードの扱い(差し込まれた位置で決まる)の表示名。 */
export const CHANCE_ROLE_LABELS: Readonly<Record<ChanceRole, string>> = {
  chance: 'チャンス(次がセーフなら刑期を1枚返す)',
  safe: 'セーフ扱い(ボムの直前)',
  bomb: 'ボム扱い(ボムの中。生き残ったら精算時に刑期を1枚返せる)',
};

/** 扱いが「チャンス」以外なら、右上に印を付けて内側の枠を色付けする(Web版だけの表示)。 */
function chanceRoleMark(role: ChanceRole | null): string {
  if (role === 'safe') {
    return `<rect x="3.8" y="3.8" width="52.4" height="76.4" rx="3" fill="none" stroke="#3c7a4e" stroke-width="1.6"/>
      <circle cx="50" cy="10" r="5.5" fill="#3c7a4e" stroke="#ffffff" stroke-width="1"/>
      <path d="M47.2 10 l2 2.4 l3.8 -4.6" fill="none" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  if (role === 'bomb') {
    return `<rect x="3.8" y="3.8" width="52.4" height="76.4" rx="3" fill="none" stroke="#d8402f" stroke-width="1.6"/>
      ${bombIcon(50, 10.5, 4.6)}`;
  }
  return '';
}

function luckyArt(role: ChanceRole | null): string {
  const corner = (x: number, y: number) =>
    `<path d="${starPath(x, y, 4.6)}" fill="#f9d649" stroke="${INK}" stroke-width="0.8" stroke-linejoin="round"/>`;
  return `
    ${frame(FILL.chance)}
    ${openClose()}
    ${corner(10, 10)}
    <g transform="rotate(180 30 42)">${corner(10, 10)}</g>
    <path d="${starPath(30, 33, 15)}" fill="#f9d649" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>
    <path d="M27 27 Q29 25 31 25.5" fill="none" stroke="#ffffff" stroke-width="1.3" stroke-linecap="round"/>
    ${title('チャンス', 8.5, 59)}
    ${caption('次にめくったカードがセーフなら', 64.5, 2.9)}
    ${caption('刑期トークンを1枚返せる', 68.6, 2.9)}
    ${chanceRoleMark(role)}
  `;
}

/** 笑顔の爆弾。(cx, cy) が本体の中心、r が半径。 */
function bombIcon(cx: number, cy: number, r: number): string {
  const s = r / 12;
  return `
    <g transform="translate(${cx} ${cy}) scale(${s})" stroke="${INK}" stroke-linecap="round" stroke-linejoin="round">
      <path d="M7 -9 Q11 -15 15 -16" fill="none" stroke-width="2.2"/>
      <path d="M15 -16 l4 -4 M15 -16 l5 1 M15 -16 l1 -5" fill="none" stroke="#e5533d" stroke-width="2"/>
      <rect x="3.5" y="-13" width="6" height="5" rx="1" transform="rotate(35 6.5 -10.5)" fill="#2a2230"/>
      <circle r="12" fill="#2a2230" stroke-width="2"/>
      <path d="M-6 -1 Q-4 -4 -2 -1 M2 -1 Q4 -4 6 -1" fill="none" stroke="#ffffff" stroke-width="1.8"/>
      <path d="M-6 3 Q0 9 6 3" fill="none" stroke="#ffffff" stroke-width="1.8"/>
    </g>`;
}

function bombArt(): string {
  return `
    ${frame(FILL.bomb)}
    ${openClose()}
    ${bombIcon(10.5, 11, 4.6)}
    <g transform="rotate(180 30 42)">${bombIcon(10.5, 11, 4.6)}</g>
    ${bombIcon(29, 35, 12)}
    ${title('ボム', 11)}
    ${caption('めくったら脱落')}
  `;
}

function artFor(kind: CardArtKind, number: number | null, role: ChanceRole | null): string {
  switch (kind) {
    case 'hidden':
      return hiddenArt();
    case 'plain':
      return plainArt(number);
    case 'guard':
      return guardArt(number);
    case 'lucky':
      return luckyArt(role);
    case 'bomb':
      return bombArt();
  }
}

/** `kind`(+安全カードなら1〜5の`number`、チャンスなら扱い)のカード画像(SVG)をHTML文字列で返す。 */
export function cardArtSvg(kind: CardArtKind, number: number | null = null, chanceRole: ChanceRole | null = null): string {
  return `<svg viewBox="${CARD_VIEWBOX}" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true">${artFor(kind, number, chanceRole)}</svg>`;
}
