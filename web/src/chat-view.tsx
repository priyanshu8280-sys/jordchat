import { createEffect, createResource, createSignal, For, on, Show } from 'solid-js';
import { api } from './api.ts';
import { backup } from './backup.ts';
import type { Quote } from './crypto.ts';
import { Composer } from './composer.tsx';
import { ClearChat, Forward, fromBase64, Lists, PostDialog, SpaceIcon } from './dialogs.tsx';
import { block, deleteForEveryone, discardMessage, explain, fresh, loadOlder, mute, notify, react, retryMessage, safetyCode, send, setAtBottom, star, state, typing } from './engine.ts';
import { clockTime, dayOf, longTime } from './format.ts';
import { asImage, toBase64 } from './images.ts';
import { hold, openMenu, type Item } from './menu.tsx';
import { PENDING, type Chat, type Message } from './store.ts';
import { Ticks } from './ticks.tsx';
import { Linked, Reactions, Timeline } from './timeline.tsx';
import { Avatar, Dialog, Icon, IconButton, Badge, Viewer } from './ui.tsx';

export const copy = (text: string) => navigator.clipboard.writeText(text).then(() => notify('Copied.'), () => notify('Copying is not allowed in this browser.'));

/** The bar that replaces the header while several messages are ticked. */
export const PickBar = (p: { count: number; onCopy: () => void; onDelete: () => void; onClose: () => void }) => (
  <header class="bar picking"><IconButton icon="close" label="Stop selecting" onClick={p.onClose} /><b>{p.count} selected</b><IconButton icon="copy" label="Copy selected" disabled={!p.count} onClick={p.onCopy} /><IconButton icon="trash" label="Delete selected for me" disabled={!p.count} onClick={p.onDelete} /></header>
);

export function ChatView(p: { chat: Chat; onBack: () => void }) {
  const [info, setInfo] = createSignal(false), [lists, setLists] = createSignal(false), [clearing, setClearing] = createSignal(false);
  const [reply, setReply] = createSignal<Quote | null>(null);
  const [forward, setForward] = createSignal<Message | null>(null);
  const [about, setAbout] = createSignal<Message | null>(null);
  const [photo, setPhoto] = createSignal<string | null>(null), [post, setPost] = createSignal<string | null>(null);
  const [picked, setPicked] = createSignal<Set<string> | null>(null);
  const peer = () => p.chat.peer;
  const nameOf = (id: string) => (id === state.me?.id ? 'You' : peer().displayName);
  createEffect(on(() => p.chat.id, () => { setReply(null); setPicked(null); }, { defer: true }));
  const status = () => state.typing[p.chat.id] ? 'typing' : peer().online ? 'online' : peer().lastSeenAt ? 'last seen ' + longTime(peer().lastSeenAt!) : '@' + peer().username;
  const chosen = () => state.messages.filter((m) => picked()?.has(m.key));
  const toggle = (m: Message) => setPicked((s) => { const next = new Set(s); if (!next.delete(m.key)) next.add(m.key); return next; });

  const menu = (m: Message) => (x: number, y: number) => {
    if (picked()) return;
    const mine = m.senderId === state.me?.id, sent = m.seq < PENDING, readable = m.text !== null && !m.deleted;
    const items: Item[] = [];
    if (readable && sent) items.push({ icon: 'reply', label: 'Reply', act: () => setReply({ cid: m.clientId, from: m.senderId, text: m.text || (m.photo ? 'Photo' : '') }) });
    if (readable && m.text) items.push({ icon: 'copy', label: 'Copy', act: () => copy(m.text!) });
    if (readable && !m.post) items.push({ icon: 'forward', label: 'Forward', act: () => setForward(m) });
    if (readable) items.push({ icon: 'star', label: state.stars[m.key] ? 'Unstar' : 'Star', act: () => star({ key: m.key, from: nameOf(m.senderId), place: peer().displayName, link: '/chat/' + m.conversationId, text: m.text!, photo: m.photo ?? m.post?.photo, at: m.at }) });
    items.push({ icon: 'select', label: 'Select', act: () => toggle(m) });
    if (sent) items.push({ icon: 'info', label: 'Message info', act: () => setAbout(m) });
    items.push({ icon: 'trash', label: 'Delete for me', act: () => discardMessage(m) });
    if (mine && sent && !m.deleted) items.push({ icon: 'trash', label: 'Delete for everyone', danger: true, act: () => deleteForEveryone(m) });
    openMenu({ x, y, items, reactions: readable && sent ? { mine: m.reactions?.[state.me!.id], pick: (e) => react(m, e) } : undefined });
  };

  return (
    <section class="chat-pane" aria-label={'Chat with ' + peer().displayName}>
      <Show when={!picked()} fallback={<PickBar count={picked()!.size} onClose={() => setPicked(null)} onCopy={() => { copy(chosen().map((m) => m.text).filter(Boolean).join('\n')); setPicked(null); }} onDelete={() => { chosen().forEach((m) => discardMessage(m)); setPicked(null); }} />}>
        <header class="bar">
          <IconButton icon="back" label="Back to chats" class="icon-button back" onClick={p.onBack} />
          <button type="button" class="who" onClick={() => setInfo(true)} aria-label={`Details for ${peer().displayName}`}>
            <Avatar id={peer().id} name={peer().displayName} photo={peer().photo} online={peer().online} />
            <span><span class="row-line"><b>{peer().displayName}</b><Badge verified={peer().verified} admin={peer().admin} /></span><small classList={{ typing: !!state.typing[p.chat.id] }}>{status()}</small></span>
          </button>
        </header>
      </Show>
      <Timeline id={p.chat.id} items={state.messages} me={state.me?.id ?? ''} hasOlder={state.hasOlder} loadOlder={loadOlder} newFrom={state.newFrom} unread={p.chat.unread} onBottom={setAtBottom}
        top={<>
          <p><Icon name="lock" />Messages here are end-to-end encrypted between you and {peer().displayName}.<Show when={backup.vault}> A locked copy is kept for {backup.keepDays} days for recovery. JordChat admins hold its key.</Show></p>
          <Show when={p.chat.gap}><p>Older messages stay on the device where you first read them.</p></Show>
          <Show when={!peer().admin}><p class="warn">{peer().displayName} is {peer().verified ? 'trusted by JordChat, but is not an admin.' : 'not a JordChat admin.'} Never share passwords, OTPs or recovery codes.</p></Show>
        </>}>
        {(m, place) => <Bubble m={m} first={place.first} last={place.last} chat={p.chat} nameOf={nameOf} menu={menu(m)} picked={picked() ? picked()!.has(m.key) : null} onPick={() => toggle(m)} onPhoto={setPhoto} onPost={setPost} />}
      </Timeline>
      <Show when={!peer().blocked} fallback={<p class="blocked">You blocked {peer().displayName}. <button type="button" onClick={() => block(p.chat.id, false).catch((e) => notify(explain(e)))}>Unblock</button></p>}>
        <Composer id={p.chat.id} placeholder="Message" photos={{ most: 1, side: 1280, bytes: 120_000 }} reply={reply() && { name: nameOf(reply()!.from), text: reply()!.text }} onCancelReply={() => setReply(null)} onTyping={typing}
          onSend={async (text, [first]) => { const quote = reply(); setReply(null); await send(p.chat.id, text, { ...(quote && { reply: { ...quote, text: quote.text.slice(0, 200) } }), ...(first && { photo: await toBase64(first) }) }); }} />
      </Show>
      <Show when={info()}><Details chat={p.chat} onLists={() => { setInfo(false); setLists(true); }} onClear={() => { setInfo(false); setClearing(true); }} onClose={() => setInfo(false)} /></Show>
      <Show when={lists()}><Lists chatId={p.chat.id} onClose={() => setLists(false)} /></Show>
      <Show when={clearing()}><ClearChat chat={p.chat} onClose={() => setClearing(false)} /></Show>
      <Show when={forward()}>{(m) => <Forward text={m().text ?? ''} photos={async () => (m().photo ? [fromBase64(m().photo!)] : [])} onClose={() => setForward(null)} />}</Show>
      <Show when={about()}>{(m) => <Dialog title="Message info" onClose={() => setAbout(null)}><p>Sent {longTime(m().at)}</p><Show when={m().senderId === state.me?.id}><p>{m().seq <= p.chat.peerReadSeq ? `${peer().displayName} has read it.` : m().seq <= p.chat.peerDeliveredSeq ? `Delivered to ${peer().displayName}, not read yet.` : 'Not delivered yet.'}</p></Show></Dialog>}</Show>
      <Show when={photo()}><Viewer photos={[photo()!]} onClose={() => setPhoto(null)} /></Show>
      <Show when={post()}><PostDialog id={post()!} onClose={() => setPost(null)} /></Show>
    </section>
  );
}

function Bubble(p: { m: Message; first: boolean; last: boolean; chat: Chat; nameOf: (id: string) => string; menu: (x: number, y: number) => void; picked: boolean | null; onPick: () => void; onPhoto: (src: string) => void; onPost: (id: string) => void }) {
  const mine = () => p.m.senderId === state.me?.id;
  const isNew = fresh.delete(p.m.key);
  const onlyEmoji = () => !p.m.photo && !p.m.reply && !p.m.post && /^(\p{Extended_Pictographic}|\p{Emoji_Component}){1,8}$/u.test(p.m.text ?? '') && !/\d/.test(p.m.text!);
  const counts = () => { const out: Record<string, number> = {}; for (const e of Object.values(p.m.reactions ?? {})) out[e] = (out[e] ?? 0) + 1; return out; };
  return (
    <div class="message" classList={{ mine: mine(), first: p.first, last: p.last, fresh: isNew, picked: p.picked === true, choosing: p.picked !== null }} onClick={() => p.picked !== null && p.onPick()} {...hold(p.menu)}>
      <div class="bubble" classList={{ big: onlyEmoji(), locked: p.m.text === null || p.m.deleted, wide: !!(p.m.photo || p.m.post) }}>
        <Show when={p.m.forwarded}><small class="forwarded"><Icon name="forward" />Forwarded</small></Show>
        <Show when={p.m.reply}>{(r) => <span class="quote"><b>{p.nameOf(r().from)}</b><span>{r().text}</span></span>}</Show>
        <Show when={p.m.post}>{(x) => <button type="button" class="id-card" aria-label="Open the post" onClick={() => p.onPost(x().postId)}><Show when={x().photo}><img src={asImage(x().photo!)} alt="" /></Show><span><small>{x().space}</small>{x().text || 'Photo'}</span></button>}</Show>
        <Show when={p.m.photo}><button type="button" class="shot" aria-label="Open photo" onClick={() => p.onPhoto(asImage(p.m.photo!))}><img src={asImage(p.m.photo!)} alt="Photo" /></button></Show>
        <Show when={!p.m.deleted} fallback="This message was deleted"><Show when={p.m.text !== null} fallback="This message could not be opened on this device."><Linked text={p.m.text!} /></Show></Show>
        <span class="meta"><Show when={state.stars[p.m.key]}><Icon name="star" /></Show><time>{clockTime(p.m.at)}</time><Show when={mine() && !p.m.deleted}><Ticks status={p.m.status} seq={p.m.seq} chat={p.chat} /></Show></span>
      </div>
      <button type="button" class="more" aria-label="Message options" onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); p.menu(r.left, r.bottom); }}><Icon name="more" /></button>
      <Reactions counts={counts()} mine={p.m.reactions?.[state.me?.id ?? '']} onPick={(e) => react(p.m, e)} />
      <Show when={p.m.status === 'waiting'}><small class="dim">Will be sent when {p.chat.peer.displayName} next logs in</small></Show>
      <Show when={p.m.status === 'failed'}><small class="bad">Not sent. <button type="button" onClick={() => retryMessage(p.m)}>Try again</button> <button type="button" onClick={() => discardMessage(p.m)}>Delete</button></small></Show>
    </div>
  );
}

function Details(p: { chat: Chat; onLists: () => void; onClear: () => void; onClose: () => void }) {
  const [code, setCode] = createSignal<string[] | null | undefined>();
  const [sure, setSure] = createSignal(false);
  safetyCode(p.chat.peer.id).then(setCode, () => setCode(null));
  const peer = () => p.chat.peer;
  const [about] = createResource(() => api('GET', `/api/conversations/${p.chat.id}/about`).then((r) => r.about as { joinedAt: string; memberId: string | null; groups: { id: string; name: string; kind: string; photo: string | null }[] }));
  return (
    <Dialog title="Details" onClose={p.onClose}>
      <div class="profile"><Avatar id={peer().id} name={peer().displayName} photo={peer().photo} /><h3>{peer().displayName}<Badge verified={peer().verified} admin={peer().admin} /></h3><p class="dim">@{peer().username}</p><Show when={peer().bio}><p>{peer().bio}</p></Show>
        <Show when={peer().verified || peer().admin}><p class="good">{peer().admin ? 'Official JordChat admin' : 'Trusted by JordChat'}</p></Show>
        <Show when={!about.error && about()}>{(a) => <><Show when={a().memberId}><p class="member-id">ID {a().memberId!.replace(/(.{4})/, '$1 ')}</p></Show><p class="dim">On JordChat since {dayOf(a().joinedAt)}</p></>}</Show></div>
      <Show when={!about.error && about()?.groups.length}><h4>{about()!.memberId ? 'Groups they joined' : 'Groups you share'}</h4>
        <For each={about()!.groups}>{(g) => <a class="line" href={'#/space/' + g.id} onClick={p.onClose}><SpaceIcon space={g} /><span>{g.name}<small>{g.kind === 'channel' ? 'Channel' : 'Group'}</small></span></a>}</For></Show>
      <button type="button" class="line" onClick={p.onLists}><Icon name="tag" />Add to list</button>
      <button type="button" class="line" onClick={() => mute(p.chat.id, !p.chat.muted)}><Icon name={p.chat.muted ? 'bell' : 'mute'} />{p.chat.muted ? 'Unmute' : 'Mute'}</button>
      <button type="button" class="line danger" onClick={p.onClear}><Icon name="broom" />Clear chat</button>
      <details class="tuck"><summary><Icon name="lock" />Safety code</summary>
        <p class="dim">To be sure nobody is in between, compare this code with {peer().displayName} in person or on a call. It changes when either of you adds a device.</p>
        <Show when={code()} fallback={<p class="dim">{code() === undefined ? 'Working it out' : `Available after ${peer().displayName} next logs in.`}</p>}><p class="safety">{code()!.join(' ')}</p></Show>
      </details>
      <Show when={sure()} fallback={<button type="button" class="line danger" onClick={() => (peer().blocked ? block(p.chat.id, false).catch((e) => notify(explain(e))) : setSure(true))}><Icon name="stop" />{peer().blocked ? 'Unblock' : `Block ${peer().displayName}`}</button>}>
        <p>They will not be able to message you or see when you are online.</p>
        <div class="pair"><button type="button" class="secondary" onClick={() => setSure(false)}>Cancel</button><button type="button" class="primary danger" onClick={() => block(p.chat.id, true).then(p.onClose, (e) => notify(explain(e)))}>Block</button></div>
      </Show>
    </Dialog>
  );
}
