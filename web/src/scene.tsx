import { createEffect, createSignal, on, onCleanup, onMount } from 'solid-js';
import { Icon, mark } from './ui.tsx';

const still = matchMedia('(prefers-reduced-motion: reduce)');
const lines = ['Can you value my ID?', 'Two X-Suits, level 74', 'Squad at 9 tonight?', 'Deal done, thank you'];
const glyphs = '#%&@$*+=?x7k9QZ';
const sealed = (text: string) => [...text].map((c) => (c === ' ' ? ' ' : glyphs[Math.floor(Math.random() * glyphs.length)])).join('');
const smooth = 'cubic-bezier(.3, .8, .3, 1)';

/**
 * The picture beside the login form: a message is locked, carried across and unlocked.
 * It greets with the name being typed, and the lock shuts when the password is long enough.
 */
export function Scene(p: { name: string; locked: boolean }) {
  let box!: HTMLDivElement, lane!: HTMLDivElement, parcel!: HTMLDivElement, lock!: HTMLDivElement, ring!: HTMLElement;
  const layers: HTMLElement[] = [];
  const [text, setText] = createSignal(lines[0]!);
  const [arrived, setArrived] = createSignal(false);
  let live = true;
  let greet = false;
  createEffect(on(() => p.name.trim(), (name) => { greet = name.length > 1; }));

  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const move = (el: Element, frames: Keyframe[], duration: number) => el.animate(frames, { duration, easing: smooth, fill: 'forwards' }).finished.catch(() => {});
  /** Turns letters into cipher, or back, from left to right. */
  async function turn(from: string, to: string) {
    for (let i = 1; i <= 8 && live; i++) { const cut = Math.round((to.length * i) / 8); setText(to.slice(0, cut) + from.slice(cut)); await wait(38); }
  }

  async function play() {
    await wait(900);
    for (let i = 0; live; i++) {
      if (document.hidden) { await wait(500); continue; }
      const message = greet ? `Hi, I'm ${p.name.trim().slice(0, 18)}` : lines[i % lines.length]!;
      greet = false;
      const at = (x: number, y = 0, scale = 1) => `translate(${x}px, ${y}px) scale(${scale})`;
      setArrived(false); setText(message);
      const side = Math.max(0, (lane.clientWidth - parcel.offsetWidth) / 2);
      await move(parcel, [{ opacity: 0, transform: at(-side, 18, .8) }, { opacity: 1, transform: at(-side) }], 380);
      await wait(800);
      const secret = sealed(message);
      await Promise.all([turn(message, secret), move(parcel, [{ transform: at(-side) }, { transform: at(0, 0, .94) }], 560), move(lock, [{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], 560)]);
      await wait(350);
      await move(parcel, [{ transform: at(0, 0, .94) }, { transform: at(side) }], 560);
      setArrived(true);
      await turn(secret, message);
      await wait(1300);
      await move(parcel, [{ opacity: 1, transform: at(side) }, { opacity: 0, transform: at(side, -16, .96) }], 300);
    }
  }

  onMount(() => {
    if (still.matches) return;
    play();
    let frame = 0;
    const follow = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const x = e.clientX / innerWidth - .5, y = e.clientY / innerHeight - .5;
        layers.forEach((el, i) => { const depth = [-46, 24, 12][i]!; el.style.transform = `translate(${x * depth}px, ${y * depth}px)`; });
      });
    };
    addEventListener('pointermove', follow, { passive: true });
    onCleanup(() => { removeEventListener('pointermove', follow); cancelAnimationFrame(frame); });
  });
  onCleanup(() => { live = false; });

  const ripple = (e: MouseEvent) => {
    if (still.matches) return;
    const r = box.getBoundingClientRect();
    const at = `translate(${e.clientX - r.left}px, ${e.clientY - r.top}px)`;
    ring.animate([{ opacity: .6, transform: at + ' scale(0)' }, { opacity: 0, transform: at + ' scale(1)' }], { duration: 700, easing: 'ease-out' });
  };

  return (
    <div class="scene" ref={box} onClick={ripple} aria-hidden="true">
      <div class="layer" ref={(el) => (layers[0] = el)}><i class="fold one" /><i class="fold two" /><i class="fold three" /></div>
      <div class="scene-main">
        <div class="layer-flat" ref={(el) => (layers[1] = el)}>
          <svg class="mark" viewBox="360 281 546 551">
            <defs>
              <linearGradient id="metal" gradientUnits="userSpaceOnUse" x1="430" y1="330" x2="880" y2="760"><stop offset=".25" /><stop offset=".62" /><stop offset=".85" /></linearGradient>
              {/* Two overlapping halves, so the stem can drop in before the bubble swings round. */}
              <clipPath id="stem"><path d="M560 280H910V606H640Z" /></clipPath>
              <clipPath id="base"><path d="M360 540H640V600H910V840H360Z" /></clipPath>
              <clipPath id="whole"><path d={mark} /></clipPath>
            </defs>
            <g class="stem"><path clip-path="url(#stem)" d={mark} /></g>
            <g class="base"><path clip-path="url(#base)" d={mark} /></g>
            <g clip-path="url(#whole)"><path class="sheen" d="M200 200h90l-260 700h-90z" /></g>
          </svg>
        </div>
        <p class="scene-title">Only the two of you can read it.</p>
        <div class="lane" ref={(el) => { lane = el; layers[2] = el; }}>
          <i class="wire" />
          <div class="lane-lock" ref={lock} classList={{ shut: p.locked }}><svg viewBox="0 0 24 24"><path class="shackle" d="M8 11V8a4 4 0 0 1 8 0v3" /><rect x="5.5" y="11" width="13" height="9" rx="2.5" /></svg></div>
          <div class="parcel" ref={parcel}>{text()}<span classList={{ on: arrived() }}><Icon name="check" /></span></div>
        </div>
      </div>
      <i class="ring" ref={ring} />
    </div>
  );
}
