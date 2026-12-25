import { createSignal, For, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { Icon, type IconName } from './ui.tsx';

export const emojis = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥'];
export type Item = { icon: IconName; label: string; act: () => unknown; danger?: boolean };
type Menu = { x: number; y: number; items: Item[]; main?: Item; reactions?: { mine?: string | null; pick: (emoji: string | null) => unknown } };
const [menu, setMenu] = createSignal<Menu | null>(null);
export const openMenu = (m: Menu) => { if (!menu()) setMenu(m); };

/** Opens something on a long press, or a right click on a PC. Moving the finger cancels it. */
export function hold(open: (x: number, y: number) => void) {
  let timer = 0, x = 0, y = 0;
  const stop = () => clearTimeout(timer);
  return {
    onPointerDown: (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      x = e.clientX; y = e.clientY;
      stop();
      timer = window.setTimeout(() => { navigator.vibrate?.(12); open(x, y); }, 420);
    },
    onPointerMove: (e: PointerEvent) => { if (Math.hypot(e.clientX - x, e.clientY - y) > 9) stop(); },
    onPointerUp: stop, onPointerCancel: stop, onPointerLeave: stop,
    onContextMenu: (e: MouseEvent) => {
      if ((e.target as Element).closest('a[target]')) return;
      e.preventDefault(); stop(); open(e.clientX, e.clientY);
    },
  };
}

export const MenuLayer = () => <Show when={menu()} keyed>{(m) => <MenuView menu={m} />}</Show>;

function MenuView(p: { menu: Menu }) {
  let box!: HTMLDivElement;
  const before = document.activeElement as HTMLElement | null;
  // Lifting the finger that opened the menu also counts as a tap. Only a new touch may choose something.
  let armed = false;
  const close = () => setMenu(null);
  const run = (e: MouseEvent, act: () => unknown) => { if (!armed && e.detail !== 0) return; close(); act(); };
  onMount(() => {
    // Beside the finger, but always fully on screen.
    const w = box.offsetWidth, h = box.offsetHeight, gap = 10;
    box.style.left = Math.max(gap, Math.min(p.menu.x - (p.menu.x > innerWidth / 2 ? w - 24 : 24), innerWidth - w - gap)) + 'px';
    box.style.top = Math.max(gap, Math.min(p.menu.y - 20, innerHeight - h - gap)) + 'px';
    box.querySelector('button')?.focus({ preventScroll: true });
    addEventListener('resize', close);
  });
  onCleanup(() => { removeEventListener('resize', close); before?.focus?.({ preventScroll: true }); });
  const keys = (e: KeyboardEvent) => {
    const all = [...box.querySelectorAll('button')], at = all.indexOf(document.activeElement as HTMLButtonElement);
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (step || e.key === 'Tab') { e.preventDefault(); all[(at + (step ?? (e.shiftKey ? -1 : 1)) + all.length) % all.length]?.focus(); }
  };
  const Line = (l: { item: Item; class?: string }): JSX.Element => (
    <button type="button" role="menuitem" class={l.class} classList={{ danger: l.item.danger }} onClick={(e) => run(e, l.item.act)}><Icon name={l.item.icon} />{l.item.label}</button>
  );
  return (
    <div class="menu-back" onPointerDown={(e) => { armed = true; if (e.target === e.currentTarget) close(); }} onContextMenu={(e) => e.preventDefault()}>
      <div class="menu" role="menu" ref={box} onKeyDown={keys}>
        <Show when={p.menu.reactions}>{(r) => (
          <div class="menu-emojis"><For each={emojis}>{(e) => <button type="button" role="menuitem" aria-label={'React ' + e} classList={{ on: r().mine === e }} onClick={(ev) => run(ev, () => r().pick(r().mine === e ? null : e))}>{e}</button>}</For></div>
        )}</Show>
        <Show when={p.menu.main}>{(m) => <Line item={m()} class="menu-main" />}</Show>
        <For each={p.menu.items}>{(item) => <Line item={item} />}</For>
      </div>
    </div>
  );
}

/** A list row that slides sideways under a finger. Right does one thing, left another. */
export function Swipe(p: { right?: Item | null; left?: Item | null; children: JSX.Element }) {
  let el!: HTMLDivElement, x = 0, y = 0, by = 0, state: 'idle' | 'maybe' | 'on' = 'idle', swallow = false;
  const [side, setSide] = createSignal<'left' | 'right' | null>(null);
  const place = (v: number) => { by = v; el.style.transform = v ? `translateX(${v}px)` : ''; };
  const down = (e: PointerEvent) => { if (e.pointerType === 'mouse') return; x = e.clientX; y = e.clientY; state = 'maybe'; swallow = false; el.style.transition = 'none'; };
  const move = (e: PointerEvent) => {
    if (state === 'idle') return;
    const dx = e.clientX - x, dy = e.clientY - y;
    if (state === 'maybe') {
      if (Math.abs(dy) > 10) return void (state = 'idle');
      if (Math.abs(dx) < 12) return;
      state = 'on'; swallow = true;
      el.setPointerCapture(e.pointerId);
    }
    const want = dx > 0 ? p.right : p.left;
    setSide(dx > 0 ? 'right' : 'left');
    place(want ? Math.sign(dx) * Math.min(120, Math.abs(dx)) : 0);
  };
  const up = () => {
    if (state === 'on' && Math.abs(by) > 76) { navigator.vibrate?.(12); (by > 0 ? p.right : p.left)?.act(); }
    state = 'idle';
    el.style.transition = 'transform .2s';
    place(0);
  };
  const shown = () => (side() === 'right' ? p.right : side() === 'left' ? p.left : null);
  return (
    <div class="swipe" ref={(box) => box.addEventListener('click', (e) => { if (swallow) { e.preventDefault(); e.stopPropagation(); swallow = false; } }, true)}>
      <Show when={shown()}>{(s) => <span class={'swipe-label ' + side()}><Icon name={s().icon} />{s().label}</span>}</Show>
      <div class="swipe-top" ref={el} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>{p.children}</div>
    </div>
  );
}
