import { createMemo } from 'solid-js';
import { encode } from 'uqr';
import { mark } from './ui.tsx';

export const joinLink = (code: string) => `${location.origin}/#/join/${code}`;
export const memberLink = (id: string) => `${location.origin}/#/u/${id}`;
/** What a scanned code means. Anything that is not from this JordChat is refused. */
export function readCode(text: string): string | null {
  try { const u = new URL(text); return u.origin === location.origin && /^#\/(join\/[0-9a-f]{32}|u\/\d{8})$/.test(u.hash) ? u.hash.slice(1) : null; } catch { return null; }
}

/** High error correction leaves room for the logo in the middle. Always dark on white, so any camera reads it. */
const cells = (text: string) => encode(text, { ecc: 'H', border: 0 }).data;
const path = (data: boolean[][]) => {
  const n = data.length, from = Math.floor(n * .39), to = n - from;
  let d = '';
  data.forEach((row, y) => row.forEach((on, x) => { if (on && !(x >= from && x < to && y >= from && y < to)) d += `M${x} ${y}h1v1h-1z`; }));
  return { n, d };
};
export function QrCode(p: { text: string; label: string }) {
  const q = createMemo(() => path(cells(p.text)));
  return (
    <div class="qr"><svg viewBox={`-3 -3 ${q().n + 6} ${q().n + 6}`} role="img" aria-label={p.label}>
      <rect x="-3" y="-3" width={q().n + 6} height={q().n + 6} rx="3" fill="#fff" /><path d={q().d} fill="#0e0f12" shape-rendering="crispEdges" />
      <svg x={q().n * .4} y={q().n * .4} width={q().n * .2} height={q().n * .2} viewBox="346 268 574 577"><path d={mark} fill="#0e0f12" /></svg>
    </svg></div>
  );
}

/** Saves a picture to print or post: the name, the code and one line about what to do. */
export async function saveQr(text: string, title: string, note: string) {
  const { n, d } = path(cells(text)), canvas = document.createElement('canvas'), c = canvas.getContext('2d')!;
  canvas.width = 1080; canvas.height = 1350;
  await document.fonts.ready;
  c.fillStyle = '#fff'; c.fillRect(0, 0, 1080, 1350);
  c.fillStyle = '#0e0f12'; c.textAlign = 'center';
  c.font = "700 72px 'Figtree Variable', sans-serif"; c.fillText(title, 540, 150, 960);
  c.save(); c.translate(140, 230); c.scale(800 / n, 800 / n); c.fill(new Path2D(d)); c.restore();
  c.save(); c.translate(140 + 800 * .4, 230 + 800 * .4); c.scale(160 / 577, 160 / 577); c.translate(-346, -268); c.fill(new Path2D(mark)); c.restore();
  c.font = "500 42px 'Figtree Variable', sans-serif"; c.fillText(note, 540, 1130, 960);
  c.fillStyle = '#60616c'; c.font = "400 34px 'Figtree Variable', sans-serif"; c.fillText(location.host, 540, 1200);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await new Promise<Blob>((ok) => canvas.toBlob((b) => ok(b!), 'image/png')));
  a.download = `jordchat-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
