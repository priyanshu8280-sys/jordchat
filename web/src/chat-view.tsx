import { createEffect, createMemo, createSignal, For, lazy, on, onCleanup, Show, Suspense } from 'solid-js';
import { block, discardMessage, explain, fresh, loadOlder, notify, pin, retryMessage, safetyCode, send, setAtBottom, state, typing } from './engine.ts';
import { clockTime, dayKey, dayName, longTime } from './format.ts';
import { PENDING, type Chat, type Message } from './store.ts';
import { Ticks } from './ticks.tsx';
import { Avatar, Dialog, Icon, IconButton, Verified } from './ui.tsx';

const Emoji = lazy(() => import('./emoji.tsx'));
const drafts = new Map<string, string>();
const touch = matchMedia('(pointer: coarse)');

export function ChatView(p: { chat: Chat; onBack: () => void }) {
  const [info, setInfo] = createSignal(false);
  const peer = () => p.chat.peer;
  const status = () => state.typing[p.chat.id] ? 'typing' : peer().online ? 'online' : peer().lastSeenAt ? 'last seen ' + longTime(peer().lastSeenAt!) : '@' + peer().username;
  return (
    <section class="chat-pane" aria-label={'Chat with ' + peer().displayName}>
      <header class="bar">
        <IconButton icon="back" label="Back to chats" class="icon-button back" onClick={p.onBack} />
        <button type="button" class="who" onClick={() => setInfo(true)} aria-label={`Details for ${peer().displayName}`}>
          <Avatar id={peer().id} name={peer().displayName} photo={peer().photo} online={peer().online} />
          <span><span class="row-line"><b>{peer().displayName}</b><Show when={peer().verified}><Verified /></Show></span><small classList={{ typing: !!state.typing[p.chat.id] }}>{status()}</small></span>
        </button>
      </header>
      <Messages chat={p.chat} />
      <Show when={!peer().blocked} fallback={<p class="blocked">You blocked {peer().displayName}. <button type="button" onClick={() => block(p.chat.id, false).catch((e) => notify(explain(e)))}>Unblock</button></p>}>
        <Composer chatId={p.chat.id} />
      </Show>
      <Show when={info()}><Details chat={p.chat} onClose={() => setInfo(false)} /></Show>
    </section>
  );
}

function Messages(p: { chat: Chat }) {
  let box!: HTMLDivElement;
  let bottom = true;
  let loading = false;
  const [away, setAway] = createSignal(false);
  const byDay = createMemo(() => {
    const out = new Map<string, Message[]>();
    for (const m of state.messages) {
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
    if (loading || !state.hasOlder) return;
    loading = true;
    const height = box.scrollHeight, top = box.scrollTop;
    await loadOlder();
    // Keeps the same message under the reader's eyes.
    box.scrollTop = top + box.scrollHeight - height;
    loading = false;
  };
  const scrolled = () => {
    const now = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    if (now !== bottom) { bottom = now; setAway(!now); setAtBottom(now); }
    if (box.scrollTop < 1400) older();
  };

  // First the newest messages, then older ones a moment later, still at the bottom.
  let shownFor = '';
  createEffect(on(() => [state.openId, state.messages.length, state.messages.at(-1)?.key] as const, ([id, length, last], before) => {
    if (shownFor !== id && length) {
      shownFor = id!;
      bottom = true;
      setAway(false);
      toBottom();
      const line = box.querySelector('.new-line');
      if (line && line.getBoundingClientRect().top < box.getBoundingClientRect().top) line.scrollIntoView({ block: 'center' });
      setTimeout(() => state.openId === id && older(), 320);
    } else if (last !== before?.[2] && (bottom || state.messages.at(-1)?.senderId === state.me?.id)) toBottom();
  }));
  let resize: ResizeObserver | undefined;
  const watch = (el: HTMLDivElement) => { box = el; resize = new ResizeObserver(() => bottom && toBottom()); resize.observe(el); };
  onCleanup(() => resize?.disconnect());

  return (
    <div class="messages-wrap">
      <div class="messages" ref={watch} onScroll={scrolled} tabindex="0" role="log" aria-label="Messages">
        <Show when={!state.hasOlder}>
          <div class="notices">
            <p><Icon name="lock" />Messages here are end-to-end encrypted. Only you and {p.chat.peer.displayName} can read them.</p>
            <Show when={p.chat.gap}><p>Older messages stay on the device where you first read them.</p></Show>
            <Show when={!p.chat.peer.verified}><p class="warn">{p.chat.peer.displayName} is not a verified JordChat admin. Never share passwords, OTPs or recovery codes.</p></Show>
          </div>
        </Show>
        <For each={days()}>{(key) => {
          const list = createMemo(() => byDay().get(key) ?? [], [], { equals: (a, b) => a.length === b.length && a.every((m, i) => m === b[i]) });
          return (
          <section class="day">
            <h2><span>{dayName(Date.parse(key))}</span></h2>
            <For each={list()}>{(m, i) => {
              const mine = m.senderId === state.me?.id;
              const first = () => list()[i() - 1]?.senderId !== m.senderId;
              return (
                <>
                  <Show when={state.newFrom !== null && !mine && m.seq === state.newFrom}><p class="new-line"><span>New messages</span></p></Show>
                  <Bubble m={m} mine={mine} first={first()} last={list()[i() + 1]?.senderId !== m.senderId} chat={p.chat} />
                </>
              );
            }}</For>
          </section>
          );
        }}</For>
      </div>
      <Show when={away()}>
        <button type="button" class="jump" aria-label="Go to newest messages" onClick={() => toBottom(true)}><Icon name="down" /><Show when={p.chat.unread}><span class="count">{p.chat.unread}</span></Show></button>
      </Show>
    </div>
  );
}

const link = /(https?:\/\/[^\s<>"']+[^\s<>"'.,!?;:)\]])/g;
function Bubble(p: { m: Message; mine: boolean; first: boolean; last: boolean; chat: Chat }) {
  const text = () => p.m.text ?? '';
  const isNew = fresh.delete(p.m.key);
  const onlyEmoji = () => /^(\p{Extended_Pictographic}|\p{Emoji_Component}){1,8}$/u.test(text()) && !/\d/.test(text());
  return (
    <div class="message" classList={{ mine: p.mine, first: p.first, last: p.last, fresh: isNew }}>
      <div class="bubble" classList={{ big: onlyEmoji(), locked: p.m.text === null, unsent: p.m.seq >= PENDING }}>
        <Show when={p.m.text !== null} fallback="This message could not be opened on this device.">
          <For each={text().split(link)}>{(part, i) => (i() % 2 ? <a href={part} target="_blank" rel="noopener noreferrer nofollow">{part}</a> : part)}</For>
        </Show>
        <span class="meta"><time>{clockTime(p.m.at)}</time><Show when={p.mine}><Ticks status={p.m.status} seq={p.m.seq} chat={p.chat} /></Show></span>
      </div>
      <Show when={p.m.status === 'waiting'}><small class="dim">Will be sent when {p.chat.peer.displayName} next logs in</small></Show>
      <Show when={p.m.status === 'failed'}><small class="bad">Not sent. <button type="button" onClick={() => retryMessage(p.m)}>Try again</button> <button type="button" onClick={() => discardMessage(p.m)}>Delete</button></small></Show>
    </div>
  );
}

function Composer(p: { chatId: string }) {
  let input!: HTMLTextAreaElement;
  const [text, setText] = createSignal('');
  const [emoji, setEmoji] = createSignal(false);
  const fit = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 132) + 'px'; };
  createEffect(on(() => p.chatId, (id) => {
    setText(drafts.get(id) ?? '');
    setEmoji(false);
    // Focus once, after the slide-in ends. Phones keep the keyboard closed.
    const timer = setTimeout(() => { fit(); if (!touch.matches) input.focus({ preventScroll: true }); }, 260);
    onCleanup(() => clearTimeout(timer));
  }));
  const change = (value: string) => { setText(value); drafts.set(p.chatId, value); queueMicrotask(fit); };
  const submit = () => {
    const value = text().trim();
    if (!value) return;
    change('');
    send(p.chatId, value).catch(() => { change(value); notify('This phone is out of storage. The message was not saved.'); });
    if (!emoji()) input.focus({ preventScroll: true });
  };
  const insert = (e: string) => { const at = input.selectionStart ?? text().length; change(text().slice(0, at) + e + text().slice(input.selectionEnd ?? at)); queueMicrotask(() => input.setSelectionRange(at + e.length, at + e.length)); };
  return (
    <footer class="composer">
      <div class="composer-line">
        <div class="composer-box">
          <textarea ref={input} rows="1" maxlength="5000" placeholder="Message" aria-label="Message" value={text()}
            onInput={(e) => { change(e.currentTarget.value); typing(); }} onFocus={() => touch.matches && setEmoji(false)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !touch.matches) { e.preventDefault(); submit(); } if (e.key === 'Escape') setEmoji(false); }} />
          <IconButton icon="smile" label="Emoji" aria-expanded={emoji()} onClick={() => { setEmoji(!emoji()); if (emoji()) input.blur(); }} />
        </div>
        <button type="button" class="send" aria-label="Send" disabled={!text().trim()} onPointerDown={(e) => e.preventDefault()} onClick={submit}><Icon name="send" /></button>
      </div>
      <Show when={emoji()}><Suspense fallback={<div class="emoji" />}><Emoji onPick={insert} /></Suspense></Show>
    </footer>
  );
}

function Details(p: { chat: Chat; onClose: () => void }) {
  const [code, setCode] = createSignal<string[] | null | undefined>();
  const [sure, setSure] = createSignal(false);
  safetyCode(p.chat.peer.id).then(setCode, () => setCode(null));
  const peer = () => p.chat.peer;
  return (
    <Dialog title="Details" onClose={p.onClose}>
      <div class="profile"><Avatar id={peer().id} name={peer().displayName} photo={peer().photo} /><h3>{peer().displayName}<Show when={peer().verified}><Verified /></Show></h3><p class="dim">@{peer().username}</p><Show when={peer().bio}><p>{peer().bio}</p></Show>
        <Show when={peer().verified}><p class="good">Verified JordChat admin</p></Show></div>
      <button type="button" class="line" onClick={() => pin(p.chat.id, !p.chat.pinned)}><Icon name="pin" />{p.chat.pinned ? 'Unpin chat' : 'Pin chat'}</button>
      <h4>Safety code</h4>
      <p class="dim">To be sure nobody is in between, compare this code with {peer().displayName} in person or on a call. It changes when either of you adds a device.</p>
      <Show when={code()} fallback={<p class="dim">{code() === undefined ? 'Working it out' : `Available after ${peer().displayName} next logs in.`}</p>}><p class="safety">{code()!.join(' ')}</p></Show>
      <Show when={sure()} fallback={<button type="button" class="line danger" onClick={() => (peer().blocked ? block(p.chat.id, false).catch((e) => notify(explain(e))) : setSure(true))}><Icon name="stop" />{peer().blocked ? 'Unblock' : `Block ${peer().displayName}`}</button>}>
        <p>They will not be able to message you or see when you are online.</p>
        <div class="pair"><button type="button" class="secondary" onClick={() => setSure(false)}>Cancel</button><button type="button" class="primary danger" onClick={() => block(p.chat.id, true).then(p.onClose, (e) => notify(explain(e)))}>Block</button></div>
      </Show>
    </Dialog>
  );
}
