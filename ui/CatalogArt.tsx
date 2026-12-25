import { createMemo, type JSX } from 'solid-js';
import './catalog-art.css';

/** An isometric box: top, left and right faces give the volume. */
const Box = (p: { x: number; y: number; w: number; h: number; k?: 'a' | 'b' | 'c' }) => {
  const k = () => p.k ?? 'a';
  const d = () => p.w / 2;
  return <g>
    <path class={k()} d={`M${p.x} ${p.y}l${p.w} ${d()}v${p.h}l${-p.w} ${-d()}z`} />
    <path class={`${k()}d`} d={`M${p.x + 2 * p.w} ${p.y}l${-p.w} ${d()}v${p.h}l${p.w} ${-d()}z`} />
    <path class={k() === 'a' ? 'al' : 'p'} d={`M${p.x} ${p.y}l${p.w} ${-d()}l${p.w} ${d()}l${-p.w} ${d()}z`} />
  </g>;
};
const Shadow = (p: { x: number; y: number; r: number }) => <ellipse class="shade" cx={p.x} cy={p.y} rx={p.r} ry={p.r / 7} />;

const covers: Record<string, () => JSX.Element> = {
  // A mug, a notebook with a pen, a chat bubble and a calendar on a desk.
  everyday: () => <>
    <path class="bg2" d="M0 86h360v26H0z" />
    <Shadow x={90} y={94} r={42} /><path class="n" d="M104 56c22-2 22 28-2 27" /><path class="a" d="M58 48h48v36q-4 10-24 10t-24-10z" />
    <ellipse class="ad" cx="82" cy="48" rx="24" ry="6" /><path class="n" d="M72 36c-7-8 7-10 0-19M90 36c-7-8 7-10 0-19" />
    <g transform="rotate(-6 180 58)"><rect class="bd" x="143" y="22" width="76" height="76" rx="6" /><rect class="p" x="138" y="18" width="76" height="76" rx="6" />
      <path class="n" d="M154 34h46M154 46h46M154 58h32M154 70h40M146 18v76" /><rect class="c" x="186" y="14" width="10" height="28" /></g>
    <path class="b" d="M214 92l34-48 8 6-34 48-10 4z" /><path class="p" d="M214 92l8 6-10 4z" />
    <Shadow x={292} y={96} r={38} /><rect class="p" x="262" y="44" width="62" height="48" rx="5" /><path class="c" d="M262 49q0-5 5-5h52q5 0 5 5v9h-62z" />
    <path class="al" d="M272 66h9v7h-9zM288 66h9v7h-9zM304 66h9v7h-9zM272 79h9v7h-9z" /><path class="a" d="M288 79h9v7h-9z" />
    <path class="b" d="M236 10h54q6 0 6 6v20q0 6-6 6h-34l-12 10 2-10h-10q-6 0-6-6V16q0-6 6-6z" /><path class="p" d="M246 23h6v6h-6zM260 23h6v6h-6zM274 23h6v6h-6z" />
  </>,
  // A code window, a branch graph, stacked modules and a terminal.
  develop: () => <>
    <path class="guide" d="M0 94h360M30 112l60-30M300 82l60 30" />
    <Shadow x={130} y={100} r={78} /><rect class="ad" x="62" y="17" width="138" height="80" rx="7" /><rect class="p" x="56" y="12" width="138" height="80" rx="7" />
    <path class="al" d="M56 19q0-7 7-7h124q7 0 7 7v8H56z" /><circle class="b" cx="65" cy="20" r="2.5" /><circle class="c" cx="74" cy="20" r="2.5" />
    <path class="a" d="M68 37h28v5H68zM78 49h50v5H78z" /><path class="b" d="M102 37h44v5h-44zM78 61h22v5H78z" /><path class="c" d="M106 61h58v5h-58zM68 73h36v5H68z" />
    <Box x={222} y={68} w={26} h={14} /><Box x={222} y={50} w={26} h={12} k="b" /><Box x={222} y={32} w={26} h={12} k="c" />
    <path class="n" d="M300 18v72M300 34q26 4 26 22t-26 22" /><circle class="b" cx="300" cy="22" r="6" /><circle class="p" cx="300" cy="52" r="6" /><circle class="c" cx="326" cy="56" r="7" /><circle class="a" cx="300" cy="84" r="6" />
    <rect class="ad" x="150" y="70" width="62" height="34" rx="5" /><path class="n" d="M159 80l7 6-7 6M172 93h16" style={{ stroke: '#fff' }} />
  </>,
  // Artboards, a bezier curve with handles, a pen nib and swatches.
  interface: () => <>
    <path class="guide" d="M0 28h360M0 84h360M80 0v112M280 0v112" />
    <Shadow x={130} y={100} r={66} /><rect class="p" x="80" y="16" width="104" height="80" rx="6" /><rect class="a" x="88" y="24" width="88" height="28" rx="3" />
    <circle class="b" cx="160" cy="36" r="7" /><path class="al" d="M88 51l24-18 20 18z" /><rect class="al" x="88" y="60" width="40" height="28" rx="3" /><path class="n" d="M136 64h40M136 73h32" /><rect class="b" x="136" y="80" width="28" height="9" rx="4.5" />
    <rect class="ad" x="194" y="28" width="42" height="74" rx="8" /><rect class="p" x="198" y="33" width="34" height="62" rx="4" /><circle class="c" cx="215" cy="47" r="8" /><path class="al" d="M204 62h22v8h-22zM204 74h22v8h-22z" />
    <path class="n" d="M36 82C54 6 112 108 156 6" /><path class="guide" d="M24 62l24-30" /><path class="p" d="M32 78h8v8h-8zM152 2h8v8h-8z" /><circle class="c" cx="48" cy="32" r="3.5" /><circle class="c" cx="24" cy="62" r="3.5" />
    <g transform="translate(-12 0) rotate(38 260 55)"><path class="a" d="M250 14h20v34l-10 26-10-26z" /><path class="ad" d="M260 14h10v34l-10 26z" /><circle class="p" cx="260" cy="48" r="4" /><path class="b" d="M247 2h26v12h-26z" /></g>
    <g transform="translate(276 24)"><rect class="a" width="30" height="42" rx="4" transform="rotate(-16 15 60)" /><rect class="b" width="30" height="42" rx="4" transform="rotate(4 15 60)" /><rect class="c" width="30" height="42" rx="4" transform="rotate(24 15 60)" /><circle class="p" cx="15" cy="60" r="4" /></g>
  </>,
  // A browser under a magnifier, a checklist and a pointer.
  site: () => <>
    <circle class="bg2" cx="300" cy="20" r="62" />
    <Shadow x={132} y={101} r={84} /><rect class="p" x="52" y="12" width="156" height="86" rx="7" /><path class="a" d="M52 19q0-7 7-7h142q7 0 7 7v10H52z" /><rect class="p" x="92" y="16" width="92" height="9" rx="4.5" />
    <rect class="al" x="62" y="37" width="136" height="24" rx="3" /><path class="al" d="M62 68h40v22H62zM110 68h40v22h-40zM158 68h40v22h-40z" /><path class="n" d="M72 47h60M72 54h38" /><rect class="b" x="158" y="45" width="30" height="10" rx="5" />
    <circle class="p" cx="214" cy="60" r="28" /><circle class="al" cx="214" cy="60" r="21" /><path class="n" d="M203 60l8 8 15-17" style={{ 'stroke-width': '3' }} /><path class="ad" d="M232 82l8-7 20 21q2 6-3 8t-8-2z" />
    <rect class="p" x="262" y="24" width="62" height="70" rx="5" /><rect class="b" x="281" y="19" width="24" height="10" rx="3" />
    <path class="c" d="M270 40h11v11h-11zM270 58h11v11h-11z" /><path class="p" d="M270 76h11v11h-11z" /><path class="n" d="M272 45l3 3 4-6M272 63l3 3 4-6M288 46h26M288 64h20M288 82h24" />
    <path class="b" d="M150 66l2 32 8-8 7 14 8-4-7-13h11z" />
  </>,
  // A gamepad, dice, a platform level and a coin.
  games: () => <>
    <path class="bg2" d="M0 112V82l40-22 34 20 46-34 50 40 60-26 48 24 40-30 42 26v32z" />
    <Box x={42} y={72} w={22} h={14} k="c" /><Box x={64} y={50} w={22} h={36} k="c" /><path class="n" d="M86 38V14" /><path class="b" d="M86 14l22 7-22 8z" />
    <Shadow x={184} y={100} r={62} /><path class="ad" d="M146 34h76q20 2 26 40 4 26-12 26-10 0-24-20h-56q-14 20-24 20-16 0-12-26 6-38 26-40z" />
    <path class="a" d="M146 28h76q20 2 26 40 4 26-12 26-10 0-24-20h-56q-14 20-24 20-16 0-12-26 6-38 26-40z" />
    <path class="p" d="M147 40h9v9h9v9h-9v9h-9v-9h-9v-9h9z" /><circle class="b" cx="216" cy="43" r="5" /><circle class="c" cx="228" cy="54" r="5" /><circle class="p" cx="204" cy="55" r="5" /><circle class="al" cx="174" cy="66" r="7" /><circle class="al" cx="196" cy="66" r="7" />
    <Box x={268} y={58} w={23} h={26} k="b" /><g class="pips"><circle class="ad" cx="291" cy="58" r="3" /><circle class="p" cx="280" cy="78" r="3" /><circle class="p" cx="303" cy="72" r="3" /><circle class="p" cx="303" cy="84" r="3" /></g>
    <circle class="b" cx="264" cy="22" r="13" /><circle class="p" cx="264" cy="22" r="7" /><path class="b" d="M314 16l4 9 10 1-8 7 3 10-9-6-9 6 3-10-8-7 10-1z" />
  </>,
  // Studded building blocks, a terrain tile, a blocky character and a transform gizmo (own shapes, no platform marks).
  roblox: () => <>
    <path class="guide" d="M20 112l120-60M80 112l120-60M220 52l120 60M160 52l120 60M0 86h360" />
    <Box x={42} y={70} w={30} h={16} k="c" /><Box x={72} y={52} w={30} h={18} /><Box x={50} y={38} w={22} h={14} k="b" />
    <ellipse class="al" cx="72" cy="35" rx="7" ry="3.5" /><ellipse class="al" cx="102" cy="50" rx="7" ry="3.5" />
    <Shadow x={180} y={101} r={34} /><path class="b" d="M160 48h40v30h-40z" /><path class="bd" d="M200 48l8-4v30l-8 4z" /><path class="a" d="M148 49h11v30h-11zM202 49h11v30h-11z" /><path class="c" d="M162 80h17v20h-17zM181 80h17v20h-17z" />
    <path class="p" d="M165 18h30v27h-30z" /><path class="al" d="M195 18l8-5v27l-8 5z" /><path class="p" d="M165 18l8-5h30l-8 5z" /><path class="ad" d="M173 27h4v5h-4zM184 27h4v5h-4z" /><path class="n" d="M173 37q7 4 14 0" />
    <Box x={236} y={76} w={44} h={10} k="c" /><Box x={258} y={46} w={14} h={28} /><Box x={298} y={66} w={12} h={14} k="b" />
    <path class="n" d="M272 40V10M272 40l30 15M272 40l-30 15" style={{ 'stroke-width': '2' }} /><path class="c" d="M272 4l6 11h-12z" /><path class="a" d="M308 58l-12 0 5-10z" /><path class="b" d="M236 58l12 0-5-10z" /><circle class="p" cx="272" cy="40" r="5" />
  </>,
  // A video camera, a film strip, a waveform and a microphone.
  media: () => <>
    <path class="ad" d="M0 82h360v24H0z" /><path class="p" d={Array.from({ length: 18 }, (_, i) => `M${i * 20 + 6} 85h8v4h-8zM${i * 20 + 6} 99h8v4h-8z`).join('')} />
    <Shadow x={96} y={80} r={52} /><rect class="a" x="54" y="34" width="70" height="44" rx="7" /><path class="ad" d="M124 46l28-13v46l-28-13z" /><circle class="b" cx="68" cy="24" r="13" /><circle class="c" cx="102" cy="21" r="16" /><circle class="p" cx="68" cy="24" r="4" /><circle class="p" cx="102" cy="21" r="5" />
    <circle class="p" cx="88" cy="56" r="13" /><circle class="ad" cx="88" cy="56" r="7" />
    <g style={{ 'stroke-width': '5' }}>{[10, 22, 40, 28, 56, 36, 18, 44, 24, 12].map((h, i) => <rect class={i % 3 ? 'a' : 'b'} x={166 + i * 9} y={46 - h / 2} width="5" height={h} rx="2.5" />)}</g>
    <path class="n" d="M268 42v8a24 24 0 0 0 48 0v-8M292 74v8M278 82h28" style={{ 'stroke-width': '2.5' }} /><rect class="c" x="278" y="10" width="28" height="56" rx="14" /><path class="n" d="M278 26h28M278 36h28M278 46h28" />
  </>,
  // A roadmap, sticky notes, a target and a bar chart.
  product: () => <>
    <path class="guide" d="M0 96C70 60 120 120 190 84S310 60 360 80" />
    <g transform="rotate(-5 90 55)"><path class="p" d="M44 20l30 8 30-8 30 8v68l-30-8-30 8-30-8z" /><path class="al" d="M74 28l30-8v68l-30 8z" /><path class="n" d="M56 76q4-30 30-24t34-18" stroke-dasharray="4 4" /><path class="b" d="M120 14a9 9 0 0 1 9 9q0 6-9 17-9-11-9-17a9 9 0 0 1 9-9z" /><circle class="c" cx="56" cy="76" r="4" /></g>
    <path class="b" d="M154 18l34-4 4 34-34 4z" /><path class="c" d="M162 56l34 3-3 34-34-3z" /><path class="a" d="M194 30l32 6-7 32-31-6z" /><path class="n" d="M162 28h20M163 36h14M168 70h20M167 78h14M201 45h18" />
    <Shadow x={262} y={96} r={30} /><circle class="p" cx="262" cy="52" r="34" /><circle class="a" cx="262" cy="52" r="23" /><circle class="p" cx="262" cy="52" r="12" /><circle class="b" cx="262" cy="52" r="4" /><path class="n" d="M262 52l30-32" style={{ 'stroke-width': '2.5' }} /><path class="c" d="M288 16l12-6-3 12 9 4-13 4z" />
    <Box x={306} y={86} w={7} h={12} k="c" /><Box x={320} y={72} w={7} h={26} k="b" /><Box x={334} y={56} w={7} h={42} />
  </>,
};

/** A pack's editorial cover: no words, decorative. */
export function CatalogArt(props: { pack: string }) {
  return <svg class="cart" data-pack={props.pack} viewBox="0 0 360 112" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect class="bg" width="360" height="112" />{(covers[props.pack] ?? covers.everyday)!()}
  </svg>;
}

// One silhouette per kind of help, drawn on a 40x40 tile.
const P = (k: string, d: string) => <path class={k} d={d} />;
const C = (k: string, x: number, y: number, r: number) => <circle class={k} cx={x} cy={y} r={r} />;
const kinds: Record<string, () => JSX.Element> = {
  debugging: () => <>{P('n', 'M12 18l-5-3M12 24H6M13 29l-5 4M28 18l5-3M28 24h6M27 29l5 4M17 11l-3-4M23 11l3-4')}{C('ad', 20, 14, 5)}<ellipse class="a" cx="20" cy="24" rx="8" ry="10" />{P('n', 'M20 16v18')}</>,
  testing: () => <>{P('p', 'M16 8h8v9l8 14q1 3-3 3H11q-4 0-3-3l8-14z')}{P('a', 'M13 24h14l5 8q0 2-3 2H11q-3 0-3-2z')}{P('n', 'M14 8h12')}</>,
  lean: () => <>{P('a', 'M31 7C17 8 9 19 11 29c10 2 21-6 20-22z')}{P('n', 'M7 34l19-21M15 25h8M19 20h7')}</>,
  architecture: () => <>{P('a', 'M7 27l7-4 7 4-7 4z')}{P('al', 'M19 27l7-4 7 4-7 4z')}{P('ad', 'M7 27v4l7 4v-4zM19 27v4l7 4v-4z')}{P('b', 'M13 16l7-4 7 4-7 4z')}{P('bd', 'M13 16v5l7 4v-5z')}{P('a', 'M27 16v5l-7 4v-5z')}</>,
  mcp: () => <>{P('n', 'M20 30v6M16 7v8M24 7v8')}{P('a', 'M11 15h18v6q0 9-9 9t-9-9z')}{P('al', 'M11 15h18v4H11z')}</>,
  skills: () => <>{P('ad', 'M8 30l17-17 3 3-17 17z')}{P('b', 'M28 5l2 5 5 2-5 2-2 5-2-5-5-2 5-2z')}{C('a', 13, 13, 2.5)}</>,
  performance: () => <>{P('a', 'M6 29a14 14 0 0 1 28 0z')}{P('p', 'M11 29a9 9 0 0 1 18 0z')}{P('n', 'M20 29l7-9')}{C('b', 20, 29, 2.5)}</>,
  design: () => <>{P('a', 'M20 7c-18 0-19 26-2 27 7 0 0-9 8-9 14 0 10-18-6-18z')}{C('p', 13, 17, 2.5)}{C('b', 21, 13, 2.5)}{C('c', 28, 17, 2.5)}</>,
  plan: () => <>{P('p', 'M10 8h20v26H10z')}{P('a', 'M16 5h8v6h-8z')}{P('b', 'M13 16h4v4h-4z')}{P('c', 'M13 25h4v4h-4z')}{P('n', 'M20 18h7M20 27h7')}</>,
  database: () => <>{P('a', 'M9 11v18q0 5 11 5t11-5V11z')}{P('n', 'M9 17q0 5 11 5t11-5M9 23q0 5 11 5t11-5')}<ellipse class="al" cx="20" cy="11" rx="11" ry="4" /></>,
  payments: () => <><rect class="a" x="6" y="11" width="28" height="19" rx="3" />{P('ad', 'M6 15h28v4H6z')}{P('b', 'M10 23h7v4h-7z')}</>,
  platform: () => <>{P('a', 'M12 29a7 7 0 0 1 0-14 9 9 0 0 1 17-1 7.5 7.5 0 0 1 0 15z')}{P('n', 'M20 25v10M16 31l4 4 4-4')}</>,
  auth: () => <>{P('n', 'M14 18v-5a6 6 0 0 1 12 0v5')}<rect class="a" x="10" y="18" width="20" height="16" rx="3" />{C('p', 20, 25, 2.5)}{P('n', 'M20 27v3')}</>,
  measure: () => <>{P('p', 'M7 8h26v24H7z')}{P('al', 'M11 22h4v7h-4z')}{P('b', 'M18 17h4v12h-4z')}{P('a', 'M25 12h4v17h-4z')}</>,
  mobile: () => <><rect class="ad" x="12" y="5" width="16" height="30" rx="4" />{P('p', 'M14 9h12v21H14z')}{P('a', 'M16 12h8v7h-8z')}{P('b', 'M16 22h8v3h-8z')}</>,
  documents: () => <>{P('p', 'M10 6h14l7 7v21H10z')}{P('a', 'M24 6v7h7z')}{P('n', 'M14 18h12M14 23h12M14 28h8')}</>,
  marketing: () => <>{P('a', 'M9 17l20-9v22L9 23z')}{P('ad', 'M13 24h6l2 10h-6z')}{P('b', 'M6 16h5v8H6z')}{P('n', 'M32 14l3-2M33 19h3M32 24l3 2')}</>,
  games: () => <>{P('a', 'M12 13h16q6 2 7 14 0 8-6 4l-4-5H15l-4 5q-6 4-6-4 1-12 7-14z')}{P('n', 'M13 17v6M10 20h6')}{C('b', 27, 18, 2)}{C('c', 30, 22, 2)}</>,
  'game-design': () => <>{P('a', 'M8 15l12 6v14L8 29z')}{P('ad', 'M32 15l-12 6v14l12-6z')}{P('al', 'M8 15l12-7 12 7-12 6z')}{C('p', 14, 25, 1.8)}{C('p', 26, 23, 1.8)}{C('p', 26, 29, 1.8)}{C('b', 20, 14.5, 2)}</>,
  audio: () => <><rect class="a" x="7" y="16" width="4" height="9" rx="2" /><rect class="b" x="13" y="10" width="4" height="21" rx="2" /><rect class="a" x="19" y="6" width="4" height="29" rx="2" /><rect class="c" x="25" y="12" width="4" height="17" rx="2" /><rect class="a" x="31" y="17" width="4" height="7" rx="2" /></>,
};
const aliases: Record<string, string> = { code: 'architecture', services: 'platform' };
const jobHues: Record<string, number> = {
  debugging: 8, testing: 165, lean: 95, architecture: 225, mcp: 190, skills: 265, performance: 35, design: 295, plan: 130,
  database: 205, payments: 150, platform: 200, auth: 45, measure: 180, mobile: 250, documents: 215, marketing: 340, games: 275, 'game-design': 320, audio: 20,
};

// The best-known tools get their own object; every other one is its kind plus a mark from its id.
const own: Record<string, () => JSX.Element> = {
  'writing-plans': () => <>{P('p', 'M9 5h22v30H9z')}{P('n', 'M13 13h4m4 0h6M13 20h4m4 0h6M13 27h4m4 0h6')}{P('ad', 'M15 3h10v5H15z')}</>,
  'receiving-code-review': () => <>{P('p', 'M5 7h30v21H21l-9 7v-7H5z')}{P('n', 'M15 13l-5 5 5 5m10-10 5 5-5 5m-3-11-4 12')}</>,
  stageshow: () => <>{P('p', 'M8 10h24v22H8z')}{P('a', 'M6 8h28v5q-10 2-12 19H6z')}{P('b', 'M22 17l9 6-9 6z')}{P('n', 'M5 34h30')}</>,
  'systematic-debugging': () => <>{C('p', 17, 17, 11)}{P('ad', 'M24 28l4-4 8 8-4 4z')}<ellipse class="a" cx="17" cy="18" rx="4" ry="5" />{P('n', 'M10 15l3 2M24 15l-3 2M10 22l3-2M24 22l-3-2M17 9v4')}</>,
  'test-driven-development': () => <>{P('p', 'M12 6h8v11l7 14q1 3-3 3H8q-4 0-3-3l7-14z')}{P('c', 'M9 25h14l3 6q1 2-2 2H8q-3 0-2-2z')}{C('a', 29, 12, 8)}{P('n', 'M25 12l3 3 5-6')}</>,
  ponytail: () => <>{P('a', 'M17 13c16-6 21 8 13 23-1-9-5-13-12-15z')}{C('p', 13, 19, 9)}{P('ad', 'M4 18q2-13 16-9l-2 7q-7-2-14 2z')}{P('b', 'M19 10l6 4-4 5-4-5z')}</>,
  'design-taste-frontend': () => <><rect class="p" x="5" y="8" width="30" height="24" rx="3" />{P('a', 'M8 11h24v8H8z')}{P('al', 'M8 22h11v7H8z')}{C('b', 25, 25.5, 3.5)}{C('c', 31, 31, 5)}</>,
  'improve-codebase-architecture': () => <>{P('a', 'M6 34V20a14 14 0 0 1 28 0v14h-8V21a6 6 0 0 0-12 0v13z')}{P('b', 'M17 5h6l-1 8h-4z')}{P('n', 'M6 26h8M26 26h8M10 12l6 5M30 12l-6 5')}</>,
  'grill-me': () => <>{P('a', 'M7 7h26v20H19l-9 8 2-8H7z')}{P('n', 'M16 13q4-4 8 0t-4 7v1M20 24v.1')}</>,
  'skill-creator': () => <>{P('a', 'M8 16h8q-2-6 4-6t4 6h8v8q6-2 6 4t-6 4v2H8z')}{P('b', 'M31 4l1.5 4.500 4.500 1.500-4.500 1.500-1.500 4.500-1.500-4.500-4.500-1.500 4.500-1.500z')}</>,
  'emil-design-eng': () => <>{P('n', 'M6 32C8 6 26 30 34 7')}{C('b', 6, 32, 3)}{C('c', 34, 7, 3)}{P('a', 'M17 16l2 19 5-5 4 7 5-3-4-7h7z')}</>,
  'break-ui': () => <><rect class="p" x="6" y="8" width="28" height="25" rx="3" />{P('a', 'M6 11q0-3 3-3h22q3 0 3 3v4H6z')}{P('b', 'M22 15l-7 9 6 1-4 10 11-13-6-1 5-6z')}</>,
  humanizer: () => <>{P('p', 'M7 7h21v27H7z')}{P('n', 'M11 14h12M11 20h8M11 29q4-6 6 0t7-2')}{P('a', 'M35 6c-10 1-15 9-15 18 8-2 15-9 15-18z')}</>,
  'frontend-design': () => <>{P('a', 'M13 7h14v15l-7 13-7-13z')}{P('ad', 'M20 7h7v15l-7 13z')}{C('p', 20, 21, 3)}{P('b', 'M11 4h18v5H11z')}</>,
  'playwright-mcp': () => <><rect class="p" x="5" y="8" width="30" height="23" rx="3" />{P('c', 'M5 11q0-3 3-3h24q3 0 3 3v4H5z')}{P('a', 'M17 18l2 18 5-5 4 6 4-3-4-6h7z')}</>,
  'chrome-devtools': () => <>{P('p', 'M5 7h30v26H5z')}{P('ad', 'M5 22h30v11H5z')}{P('n', 'M16 11l-5 4 5 4M24 11l5 4-5 4')}{P('b', 'M9 25h13v2H9z')}{P('c', 'M9 29h20v2H9z')}</>,
  context7: () => <>{P('a', 'M7 8h7v26H7z')}{P('b', 'M15 12h7v22h-7z')}{P('c', 'M22 13l7-2 6 22-7 2z')}{P('n', 'M7 14h7M15 18h7M24 19l6-2M4 35h32')}</>,
  'sequential-thinking': () => <>{P('n', 'M11 11h18v9H11v9h18')}{C('a', 11, 11, 5)}{C('b', 29, 16, 5)}{C('c', 11, 24, 5)}{C('a', 29, 29, 5)}</>,
  animate: () => <><rect class="al" x="4" y="22" width="11" height="11" rx="2" /><rect class="a" x="12" y="15" width="13" height="13" rx="2" /><rect class="b" x="21" y="7" width="15" height="15" rx="3" />{P('n', 'M6 17q3-9 11-10')}</>,
  'gsap-core': () => <>{P('n', 'M7 33C24 33 16 7 33 7M7 33h13M33 7H20')}{C('a', 7, 33, 3.5)}{C('a', 33, 7, 3.5)}{C('b', 20, 33, 2.5)}{C('b', 20, 7, 2.5)}</>,
  copywriting: () => <>{P('p', 'M7 8h22v26H7z')}{P('n', 'M11 15h13M11 21h9M11 27h7')}{P('b', 'M18 27l13-18 5 4-13 18-6 2z')}</>,
  'faster-whisper': () => <><rect class="a" x="14" y="5" width="12" height="21" rx="6" />{P('n', 'M9 19q0 12 11 12t11-12M20 31v4M14 35h12M16 12h8M16 17h8')}{P('b', 'M30 4l-4 8h4l-2 6 8-10h-4l2-4z')}</>,
  'chatterbox-multilingual': () => <>{P('a', 'M4 7h22v16H14l-6 6 1-6H4z')}{P('b', 'M17 18h19v14h-4l1 5-7-5h-9z')}{P('n', 'M10 13v5M14 11v9M18 14v3M23 25h8')}</>,
  'roblox-dev-skill': () => <>{P('a', 'M6 20l10 5v11L6 31z')}{P('ad', 'M26 20l-10 5v11l10-5z')}{P('al', 'M6 20l10-5 10 5-10 5z')}{P('bd', 'M22 17l9-9 3 3-9 9z')}{P('b', 'M27 4l11 11-4 3-10-11z')}</>,
  'game-feel': () => <>{P('b', 'M20 4l4 10 11-4-6 10 8 7-11 1 1 10-7-8-8 8 1-11-10-2 9-6-5-10 10 4z')}{C('a', 20, 20, 6)}</>,
  'mcp-builder': () => <>{P('a', 'M8 18h16v6q0 8-8 8t-8-8z')}{P('n', 'M12 10v8M20 10v8M16 32v5')}{P('b', 'M26 6h10v6h-4v12h-4V12h-2z')}</>,
};

// What a tool is about, read from its id: a corner badge that tells apart tools of the same kind.
const topics: [RegExp, () => JSX.Element][] = [
  [/audio|sound|fluidsynth|musescore|speech|utmos/, () => P('n', 'M-4-1v2M-1.500-4v8M1.500-2v4M4-3v6')],
  [/shader|material|pixi|three/, () => <>{C('p', 0, 0, 4.500)}{P('b', 'M0-4.500a4.500 4.500 0 0 1 0 9z')}</>],
  [/physics/, () => <><ellipse class="n" rx="5" ry="2.500" />{C('b', 0, 0, 2)}</>],
  [/multiplayer|network|community/, () => <>{P('n', 'M-3.500 3L0-3l3.500 6z')}{C('b', 0, -3, 2)}{C('b', -3.500, 3, 2)}{C('b', 3.500, 3, 2)}</>],
  [/save|datastore|sql|data/, () => <>{P('p', 'M-4.500-4.500h7l2 2v7h-9z')}{P('b', 'M-2.500-4.500h4v3h-4z')}</>],
  [/camera/, () => <>{P('p', 'M-5-3h10v7H-5z')}{C('b', 0, .5, 2)}</>],
  [/-ui|input|control/, () => <>{P('p', 'M-5-4H5v8H-5z')}{P('b', 'M-3-1h6v2h-6z')}</>],
  [/animation|character|movement/, () => <>{C('b', 0, -3, 2)}{P('n', 'M0-1v3l-3 3M0 2l3 3M-4 0h8')}</>],
  [/tile|level|world|procedural|map/, () => <>{P('b', 'M-4.500-4.500H0V0h-4.500zM0 0h4.500v4.500H0z')}{P('p', 'M0-4.500h4.500V0H0zM-4.500 0H0v4.500h-4.500z')}</>],
  [/dialogue|interview|meeting|novel/, () => P('p', 'M-5-4H5v7h-5l-4 3 1-3h-2z')],
  [/shooter|fps|tower|survival|rogue|security|intent|permission/, () => P('b', 'M0-5l5 2q0 6-5 8-5-2-5-8z')],
  [/card|puzzle|rpg|platformer/, () => <>{P('p', 'M-4-5h8V5h-8z')}{P('b', 'M0-2.500L2.500 0 0 2.500-2.500 0z')}</>],
  [/3d|2d|unity|unreal|blueprint/, () => <>{P('p', 'M-4.500-2L0-4.500 4.500-2 0 .5z')}{P('b', 'M-4.500-2L0 .5v4.500L-4.500 2.500zM4.500-2L0 .5v4.500l4.500-2.500z')}</>],
  [/seo|aso|research|market-sizing|competitor/, () => <>{C('p', -1, -1, 3.500)}{P('n', 'M2 2l3 3')}</>],
  [/pricing|business|payment|stripe|magnet/, () => <>{C('b', 0, 0, 4.500)}{P('n', 'M0-2.500v5')}</>],
  [/ab-test|metrics|cohort|performance/, () => P('b', 'M-4.500 1h2.500v3.500h-2.500zM-1.200-2h2.500v6.500h-2.500zM2-5h2.500v9.500H2z')],
  [/test|mortem|seo-audit/, () => <>{C('c', 0, 0, 4.500)}{P('n', 'M-2 0l1.500 1.500L2.500-2')}</>],
];

const hash = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** A tool's 40x40 picture: decorative, the name beside it says what it is. */
export function ToolArt(props: { id: string; job: string }) {
  const art = createMemo(() => {
    const kind = aliases[props.job] ?? (kinds[props.job] ? props.job : 'skills');
    const h = hash(props.id);
    const hue = (jobHues[kind]! + (h % 71) - 35 + 360) % 360;
    // Id bits choose the tile's shape, a corner satellite and a row of up to four studs.
    const tile = [8, 14, 20, 3][(h >>> 6) % 4]!;
    const corner = (h >>> 8) % 4;
    const studs = 1 + ((h >>> 10) % 4);
    const topic = topics.find(([match]) => match.test(props.id))?.[1];
    return { kind, hue, tile, corner, studs, mark: (h >>> 12) % 3, topic };
  });
  return <svg class="tart" viewBox="0 0 40 40" aria-hidden="true"
    style={{ '--h': `hsl(${art().hue} 62% 58%)`, '--h2': `hsl(${(art().hue + 150) % 360} 68% 60%)`, '--h3': `hsl(${(art().hue + 65) % 360} 48% 52%)` }}>
    <rect class="bg" width="40" height="40" rx={own[props.id] ? 9 : art().tile} />
    {own[props.id]?.() ?? <>
      <g transform="translate(3 3) scale(.85)">{kinds[art().kind]!()}</g>
      <g transform={`translate(${art().corner % 2 ? 34 : 6} ${art().corner > 1 ? 33 : 7})`}>
        {art().topic ? <g transform={`translate(${art().corner % 2 ? -1.500 : 1.500} ${art().corner > 1 ? -1.500 : 1.500})`}>{art().topic!()}</g> : art().mark === 0 ? C('m', 0, 0, 2.8) : art().mark === 1 ? P('m', 'M0-3.500l3.500 3.500-3.500 3.500-3.500-3.500z') : P('m', 'M0-3.500l3.500 6h-7z')}
      </g>
      {Array.from({ length: art().studs }, (_, i) => <circle class="m" cx={20 + (i - (art().studs - 1) / 2) * 4} cy="37" r="1.2" />)}
    </>}
  </svg>;
}
