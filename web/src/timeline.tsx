import { createEffect, createMemo, createSignal, For, on, onCleanup, Show, type JSX } from 'solid-js';
import { dayKey, dayName } from './format.ts';
import { Icon } from './ui.tsx';

type Entry = { key: string; at: number; seq: number; senderId: string };
/** Messages or posts by day, newest at the bottom. Older ones load while scrolling up. */
export function Timeline<T extends Entry>(p: {
  id: string; items: T[]; me: string; hasOlder: boolean; loadOlder: () => Promise<unknown>; newFrom: number | null; unread: number;
  onBottom: (at: boolean) => void; top: JSX.Element; children: (item: T, place: { first: boolean; last: boolean }) => JSX.Element;
}) {
  let box!: HTMLDivElement;
  let bottom = true;
  let loading = false;
  const [away, setAway] = createSignal(false);
  const byDay = createMemo(() => {
    const out = new Map<string, T[]>();
    for (const m of p.items) {
      const key = dayKey(m.at);
      const list = out.get(key);
      if (list) list.push(m);
      else out.set(key, [m]);
    }
    return out;
  });
  // Names, not objects: loading older messages then leaves the days already on screen untouched.
  const days = createMemo(() => [...byDay().keys()]);
  const toBottom = (smooth = false) => box.scrollTo({ top: box.scrollHeight, behavior: smooth ? 'smooth' : 'instant' });

  const older = async () => {
    if (loading || !p.hasOlder) return;
    loading = true;
    const height = box.scrollHeight, top = box.scrollTop;
    await p.loadOlder();
    // Keeps the same message under the reader's eyes.
    box.scrollTop = top + box.scrollHeight - height;
    loading = false;
  };
  const scrolled = () => {
    const now = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    if (now !== bottom) { bottom = now; setAway(!now); p.onBottom(now); }
    if (box.scrollTop < 1400) older();
  };

  // First the newest messages, then older ones a moment later, still at the bottom.
  let shownFor = '';
  let second = 0;
  onCleanup(() => clearTimeout(second));
  createEffect(on(() => [p.id, p.items.length, p.items.at(-1)?.key] as const, ([id, length, last], before) => {
    if (shownFor !== id && length) {
      shownFor = id;
      bottom = true;
      setAway(false);
      toBottom();
      const line = box.querySelector('.new-line');
      if (line && line.getBoundingClientRect().top < box.getBoundingClientRect().top + 70) line.scrollIntoView({ block: 'center' });
      clearTimeout(second);
      second = window.setTimeout(older, 320);
    } else if (last !== before?.[2] && (bottom || p.items.at(-1)?.senderId === p.me)) toBottom();
  }));
  let resize: ResizeObserver | undefined;
  const watch = (el: HTMLDivElement) => {
    box = el;
    resize = new ResizeObserver(() => bottom && toBottom());
    resize.observe(el);
    el.addEventListener('load', () => bottom && toBottom(), true); // a photo that arrives late
  };
  onCleanup(() => resize?.disconnect());

  return (
    <div class="messages-wrap">
      <div class="messages" ref={watch} onScroll={scrolled} tabindex="0" role="log" aria-label="Messages">
        <Show when={!p.hasOlder}><div class="notices">{p.top}</div></Show>
        <For each={days()}>{(key) => {
          const list = createMemo(() => byDay().get(key) ?? [], [], { equals: (a, b) => a.length === b.length && a.every((m, i) => m === b[i]) });
          return (
            <section class="day">
              <h2><span>{dayName(Date.parse(key))}</span></h2>
              <For each={list()}>{(m, i) => (
                <>
                  <Show when={p.newFrom !== null && m.senderId !== p.me && m.seq === p.newFrom}><p class="new-line"><span>New messages</span></p></Show>
                  {p.children(m, { get first() { return list()[i() - 1]?.senderId !== m.senderId; }, get last() { return list()[i() + 1]?.senderId !== m.senderId; } })}
                </>
              )}</For>
            </section>
          );
        }}</For>
      </div>
      <Show when={away()}>
        <button type="button" class="jump" aria-label="Go to newest messages" onClick={() => toBottom(true)}><Icon name="down" /><Show when={p.unread}><span class="count">{p.unread}</span></Show></button>
      </Show>
    </div>
  );
}

const link = /(https?:\/\/[^\s<>"']+[^\s<>"'.,!?;:)\]])/g;
export const Linked = (p: { text: string }) => (
  <For each={p.text.split(link)}>{(part, i) => (i() % 2 ? <a href={part} target="_blank" rel="noopener noreferrer nofollow">{part}</a> : part)}</For>
);
export const Reactions = (p: { counts: Record<string, number>; mine?: string | null; onPick: (emoji: string | null) => void }) => (
  <Show when={Object.keys(p.counts).length}>
    <span class="reactions"><For each={Object.entries(p.counts)}>{([e, n]) => <button type="button" classList={{ on: p.mine === e }} aria-label={`${e} ${n}`} aria-pressed={p.mine === e} onClick={() => p.onPick(p.mine === e ? null : e)}>{e}<Show when={n > 1}><b>{n}</b></Show></button>}</For></span>
  </Show>
);
