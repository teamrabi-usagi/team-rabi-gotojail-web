/**
 * カード種別ごとのプレースホルダー画像(インラインSVG)。
 * 外部アセット無し、`CardKind | 'hidden'` + 番号(1〜5、安全カードのみ)から直接SVG文字列を生成する。
 */

import type { CardKind, ChanceRole } from '../../shared/types.js';

export type CardArtKind = CardKind | 'hidden';

const CARD_VIEWBOX = '0 0 60 84';
const CARD_FRAME = '<rect x="2" y="2" width="56" height="80" rx="8" fill="FILL" stroke="STROKE" stroke-width="3"/>';

function frame(fill: string, stroke: string): string {
  return CARD_FRAME.replace('FILL', fill).replace('STROKE', stroke);
}

function numberGlyph(number: number | null, color: string): string {
  if (number === null) {
    return '';
  }
  return `<text x="30" y="58" text-anchor="middle" font-size="32" font-weight="bold" fill="${color}" font-family="sans-serif">${number}</text>`;
}

function hiddenArt(): string {
  return `
    ${frame('#241a13', '#5a4636')}
    <path d="M22 44c0-9 4-16 8-16s8 7 8 16-4 20-8 20-8-11-8-20z" fill="#3a2c20"/>
    <ellipse cx="25" cy="30" rx="3.2" ry="9" fill="#4a3a2c" transform="rotate(-18 25 30)"/>
    <ellipse cx="35" cy="30" rx="3.2" ry="9" fill="#4a3a2c" transform="rotate(18 35 30)"/>
    <line x1="10" y1="12" x2="50" y2="72" stroke="#1b1410" stroke-width="2" opacity="0.5"/>
    <line x1="50" y1="12" x2="10" y2="72" stroke="#1b1410" stroke-width="2" opacity="0.5"/>
  `;
}

function plainArt(number: number | null): string {
  return `
    ${frame('#e8dcc4', '#6fa96f')}
    ${numberGlyph(number, '#4a7a4a')}
  `;
}

function guardArt(number: number | null): string {
  return `
    ${frame('#e6e0ee', '#6a5a9e')}
    <path d="M13 9 L22 12.5 V22 C22 29.5 18 35 13 37.5 C8 35 4 29.5 4 22 V12.5 Z" fill="none" stroke="#6a5a9e" stroke-width="2.2"/>
    ${numberGlyph(number, '#6a5a9e')}
  `;
}

/** チャンスカードの扱い(差し込まれた位置で決まる)の表示名。 */
export const CHANCE_ROLE_LABELS: Readonly<Record<ChanceRole, string>> = {
  chance: 'チャンス(次がセーフなら刑期を1枚返す)',
  safe: 'セーフ扱い(ボムの直前)',
  bomb: 'ボム扱い(ボムの中。生き残ったら精算時に刑期を1枚返せる)',
};

/** 扱いが「チャンス」以外なら、右上に印を付けて枠の色を変える。 */
function chanceRoleBadge(role: ChanceRole | null): string {
  if (role === 'safe') {
    return '<circle cx="46" cy="15" r="11" fill="#4a7a4a" stroke="#e8dcc4" stroke-width="2"/><path d="M40 15 l4 5 l8 -10" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>';
  }
  if (role === 'bomb') {
    return '<circle cx="45" cy="17" r="10" fill="#15100c" stroke="#c75c4d" stroke-width="2.5"/><path d="M50 9 l4 -5" stroke="#e0a94a" stroke-width="2.5" stroke-linecap="round"/>';
  }
  return '';
}

function luckyArt(role: ChanceRole | null): string {
  const stroke = role === 'safe' ? '#4a7a4a' : role === 'bomb' ? '#c75c4d' : '#e0a94a';
  return `
    ${frame('#f4d27a', stroke)}
    <path d="M30 26 L40 58 L20 58 Z" fill="#e0773a"/>
    <path d="M30 26c-2-6-8-9-14-8 2 6 6 10 14 8z" fill="#6fa96f"/>
    <path d="M30 26c2-6 8-9 14-8-2 6-6 10-14 8z" fill="#6fa96f"/>
    <line x1="24" y1="38" x2="36" y2="38" stroke="#f4d27a" stroke-width="1.5" opacity="0.7"/>
    <line x1="25" y1="46" x2="35" y2="46" stroke="#f4d27a" stroke-width="1.5" opacity="0.7"/>
    ${chanceRoleBadge(role)}
  `;
}

function bombArt(): string {
  return `
    ${frame('#4a2622', '#c75c4d')}
    <circle cx="28" cy="48" r="16" fill="#15100c" stroke="#c75c4d" stroke-width="2"/>
    <circle cx="28" cy="48" r="5" fill="#2a1f18"/>
    <path d="M34 34 L40 24" stroke="#8a6a4a" stroke-width="3" stroke-linecap="round"/>
    <path d="M40 24 l3-6 M40 24 l6 1 M40 24 l-2-6" stroke="#e0a94a" stroke-width="2" stroke-linecap="round"/>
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

/** `kind`(+安全カードなら1〜5の`number`、チャンスなら扱い)のプレースホルダーカード画像(SVG)をHTML文字列で返す。 */
export function cardArtSvg(kind: CardArtKind, number: number | null = null, chanceRole: ChanceRole | null = null): string {
  return `<svg viewBox="${CARD_VIEWBOX}" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true">${artFor(kind, number, chanceRole)}</svg>`;
}
