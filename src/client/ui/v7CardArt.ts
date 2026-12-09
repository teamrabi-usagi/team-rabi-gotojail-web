/**
 * ver7 のカード絵(インラインSVG)。キットの作法(白ふち・パステル・OPEN/CLOSE)は cardArt.ts の部品をそのまま使う。
 * 減刑(年数を大きく)・アウト(看守/警報/番犬/サーチライト/鉄格子の5種。そのラウンドに同じ種類を2枚めくったらアウト)・看守(看守うさぎ)。
 */

import type { V7Card } from '../../shared/v7/engine.js';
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

/** アウトの絵。種類ごとに帯の色を変え、小さい表示でも種類名で見分けられるようにする。 */
const OUT_ICONS: readonly { readonly label: string; readonly band: string; readonly ink: string; readonly svg: string }[] = [
  { label: '看守', band: '#2f6fb5', ink: '#ffffff', svg: guardRabbit(16, 14, 28) },
  {
    label: '警報',
    band: '#e07b00',
    ink: '#ffffff',
    svg: `<g stroke="${INK}" stroke-width="1.3" stroke-linejoin="round">
      <path d="M20 44 V34 a10 10 0 0 1 20 0 V44 Z" fill="#e5533d"/>
      <rect x="16" y="44" width="28" height="5" rx="1.5" fill="#3a3340"/>
      <path d="M30 18 V13 M17 24 l-4 -3 M43 24 l4 -3 M13 34 h-4 M47 34 h4" fill="none" stroke="#e5533d" stroke-width="1.8" stroke-linecap="round"/>
      <path d="M25 33 a5 5 0 0 1 5 -5" fill="none" stroke="#ffffff" stroke-width="1.4"/>
    </g>`,
  },
  {
    label: '番犬',
    band: '#7a4a2a',
    ink: '#ffffff',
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
    label: 'サーチライト',
    band: '#ffd84a',
    ink: INK,
    svg: `<g stroke="${INK}" stroke-width="1.3" stroke-linejoin="round">
      <path d="M26 24 L6 50 H30 Z" fill="#fff6b0" stroke="none" opacity="0.9"/>
      <rect x="28" y="16" width="16" height="12" rx="3" transform="rotate(-35 36 22)" fill="#4a4452"/>
      <circle cx="29" cy="27" r="4" fill="#fff6b0"/>
      <path d="M38 30 L42 46 M34 46 H50" fill="none" stroke-width="2"/>
    </g>`,
  },
  {
    label: '鉄格子',
    band: '#4a4452',
    ink: '#ffffff',
    svg: `<g stroke="${INK}" stroke-width="1.3">
      <rect x="14" y="16" width="32" height="32" rx="2" fill="#4a4452"/>
      <path d="M20 16 V48 M26 16 V48 M32 16 V48 M38 16 V48 M14 24 H46 M14 40 H46" stroke="#cfcfd8" stroke-width="2.2"/>
    </g>`,
  },
];

function outArt(art: number): string {
  const icon = OUT_ICONS[((art % OUT_ICONS.length) + OUT_ICONS.length) % OUT_ICONS.length] as (typeof OUT_ICONS)[number];
  return `
    ${frame(FILL.out)}
    ${openClose()}
    ${icon.svg}
    ${title('アウト', 7.5, 58)}
    <rect x="5" y="60.5" width="50" height="10.5" rx="3" fill="${icon.band}" stroke="${INK}" stroke-width="0.8"/>
    <text x="30" y="68.4" text-anchor="middle" font-size="${icon.label.length > 3 ? 6.4 : 8}" fill="${icon.ink}" ${DELA}>${icon.label}</text>
  `;
}

function guardArt(): string {
  return `
    ${frame(FILL.guard)}
    ${openClose()}
    ${guardRabbit(15, 13, 30)}
    ${title('看守', 9.5, 59.5)}
    ${caption('次の1枚を必ずめくる', 64.5, 2.9)}
    ${caption('アウトのペアでなければ+1年', 68.6, 2.9)}
  `;
}

/** ver7 のカード絵(cardがnullなら裏面)。 */
export function v7CardArtSvg(card: V7Card | null): string {
  const body = card === null ? hiddenArt() : card.kind === 'relief' ? reliefArt(card.years) : card.kind === 'out' ? outArt(card.art) : guardArt();
  return `<svg viewBox="0 0 60 84" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true">${body}</svg>`;
}
