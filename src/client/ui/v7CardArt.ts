/**
 * ver7 のカード絵(インラインSVG)。キットの作法(白ふち・パステル・OPEN/CLOSE)は cardArt.ts の部品をそのまま使う。
 * 減刑(年数を大きく)・アウト(絵柄は5種類あるが見た目だけ。2アウトは大きく「×2」)・看守(看守うさぎ)。
 * 看守イベント山のカード(看守うさぎ+イベント名+短い説明)は v7GuardEventArtSvg。
 */

import type { V7Card, V7GuardEventKind } from '../../shared/v7/engine.js';
import { GUARD_EVENT_LABELS } from '../../shared/v7/labels.js';
import { caption, DELA, frame, guardRabbit, hiddenArt, INK, openClose, title } from './cardArt.js';

const FILL = {
  relief: '#cdefd8',
  out: '#ffb9b0',
  guard: '#fff0a6',
} as const;

function reliefArt(years: number): string {
  return `
    ${frame(FILL.relief)}
    ${openClose()}
    <circle cx="30" cy="34" r="17" fill="#ffffff" stroke="${INK}" stroke-width="1.4"/>
    <text x="30" y="43" text-anchor="middle" font-size="26" fill="${INK}" ${DELA}>${years}</text>
    ${title('減刑', 9.5, 61)}
    ${caption(`刑期 −${years}年`)}
  `;
}

/** アウトの絵柄(見た目だけで、ルールには関係ない)。 */
const OUT_ICONS: readonly { readonly svg: string }[] = [
  { svg: guardRabbit(16, 14, 28) },
  {
    svg: `<g stroke="${INK}" stroke-width="1.3" stroke-linejoin="round">
      <path d="M20 44 V34 a10 10 0 0 1 20 0 V44 Z" fill="#e5533d"/>
      <rect x="16" y="44" width="28" height="5" rx="1.5" fill="#3a3340"/>
      <path d="M30 18 V13 M17 24 l-4 -3 M43 24 l4 -3 M13 34 h-4 M47 34 h4" fill="none" stroke="#e5533d" stroke-width="1.8" stroke-linecap="round"/>
      <path d="M25 33 a5 5 0 0 1 5 -5" fill="none" stroke="#ffffff" stroke-width="1.4"/>
    </g>`,
  },
  {
    svg: `<g stroke="${INK}" stroke-width="1.3" stroke-linejoin="round">
      <path d="M17 22 L14 36 L21 33 Z M43 22 L46 36 L39 33 Z" fill="#8a5a3c"/>
      <circle cx="30" cy="33" r="12" fill="#c58a5c"/>
      <ellipse cx="30" cy="39" rx="6" ry="4.5" fill="#f2dcc4"/>
      <circle cx="25.5" cy="30" r="1.6" fill="${INK}"/><circle cx="34.5" cy="30" r="1.6" fill="${INK}"/>
      <ellipse cx="30" cy="36.5" rx="2.2" ry="1.6" fill="${INK}"/>
      <path d="M27 41 Q30 43 33 41" fill="none"/>
      <rect x="20" y="45" width="20" height="3.5" rx="1.5" fill="#e5533d"/>
    </g>`,
  },
  {
    svg: `<g stroke="${INK}" stroke-width="1.3" stroke-linejoin="round">
      <path d="M26 24 L6 50 H30 Z" fill="#fff6b0" stroke="none" opacity="0.9"/>
      <rect x="28" y="16" width="16" height="12" rx="3" transform="rotate(-35 36 22)" fill="#4a4452"/>
      <circle cx="29" cy="27" r="4" fill="#fff6b0"/>
      <path d="M38 30 L42 46 M34 46 H50" fill="none" stroke-width="2"/>
    </g>`,
  },
  {
    svg: `<g stroke="${INK}" stroke-width="1.3">
      <rect x="14" y="16" width="32" height="32" rx="2" fill="#4a4452"/>
      <path d="M20 16 V48 M26 16 V48 M32 16 V48 M38 16 V48 M14 24 H46 M14 40 H46" stroke="#cfcfd8" stroke-width="2.2"/>
    </g>`,
  },
];

function outArt(value: number, art: number): string {
  const icon = OUT_ICONS[((art % OUT_ICONS.length) + OUT_ICONS.length) % OUT_ICONS.length] as (typeof OUT_ICONS)[number];
  const double = value >= 2;
  return `
    ${frame(FILL.out)}
    ${openClose()}
    ${icon.svg}
    ${
      double
        ? `<circle cx="45" cy="18" r="10" fill="#e5533d" stroke="${INK}" stroke-width="1.2"/>
    <text x="45" y="23" text-anchor="middle" font-size="13" fill="#ffffff" ${DELA}>×2</text>`
        : ''
    }
    ${title(double ? '2アウト' : 'アウト', 7.5, 61)}
    ${caption(double ? 'めくるとアウト2つ分' : '3つでアウト')}
  `;
}

function guardArt(): string {
  return `
    ${frame(FILL.guard)}
    ${openClose()}
    ${guardRabbit(15, 13, 30)}
    ${title('看守', 9.5, 59.5)}
    ${caption('看守イベントを', 64.5, 2.9)}
    ${caption('1枚引く', 68.6, 2.9)}
  `;
}

/** 看守イベントのカードの地色と、カードに書く短い説明(2行)。 */
const GUARD_EVENT_CARD: Readonly<Record<V7GuardEventKind, { readonly fill: string; readonly lines: readonly [string, string] }>> = {
  patrol: { fill: '#fff0a6', lines: ['次の1枚を必ずめくる', '減刑なら+1年'] },
  gift: { fill: '#cdefd8', lines: ['刑期 −1年', 'その場で確定'] },
  inspection: { fill: '#cfe3ff', lines: ['ここまでの仮の減刑を', '確定させる'] },
  doze: { fill: '#e4d9ff', lines: ['次のアウトを', '1つ少なく数える'] },
  lockdown: { fill: '#ffb9b0', lines: ['次のアウトを', '1つ多く数える'] },
  amnesty: { fill: '#ffe1c2', lines: ['出目カードを', '無料で1枚引く'] },
};

/** 看守イベントのカード絵(看守うさぎ+イベント名+短い説明)。 */
export function v7GuardEventArtSvg(kind: V7GuardEventKind): string {
  const { fill, lines } = GUARD_EVENT_CARD[kind];
  const name = GUARD_EVENT_LABELS[kind].name;
  const body = `
    ${frame(fill)}
    ${guardRabbit(17, 6, 26)}
    ${title(name, name.length >= 5 ? 6.2 : 8, 52)}
    ${caption(lines[0], 62, 3.6)}
    ${caption(lines[1], 67.5, 3.6)}
    ${caption('看守イベント', 77, 2.8)}
  `;
  return `<svg viewBox="0 0 60 84" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="看守イベント ${name}">${body}</svg>`;
}

/** ver7 のカード絵(cardがnullなら裏面)。 */
export function v7CardArtSvg(card: V7Card | null): string {
  const body = card === null ? hiddenArt() : card.kind === 'relief' ? reliefArt(card.years) : card.kind === 'out' ? outArt(card.value, card.art) : guardArt();
  return `<svg viewBox="0 0 60 84" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true">${body}</svg>`;
}
