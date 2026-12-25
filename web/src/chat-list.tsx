import { createMemo, createSignal, For, Show } from 'solid-js';
import { api } from './api.ts';
import { explain, startChat, state, time } from './engine.ts';
import { shortTime } from './format.ts';
import type { Chat, Peer } from './store.ts';
import { Ticks } from './ticks.tsx';
import { Avatar, Dialog, Icon, IconButton, Logo, Verified } from './ui.tsx';

export const go = (path: string) => { location.hash = path; };

export function ChatList(p: { current: string | null }) {
  const [filter, setFilter] = createSignal<'all' | 'unread'>('all');
  const [query, setQuery] = createSignal<string | null>(null);
  const [adding, setAdding] = createSignal(false);
  const all = createMemo(() => Object.values(state.chats).sort((a, b) => Number(b.pinned) - Number(a.pinned) || time(b) - time(a)));
  const unread = createMemo(() => all().filter((c) => c.unread > 0).length);
  const shown = createMemo(() => {
    const q = query()?.trim().toLowerCase().replace(/^@/, '');
    return all().filter((c) => (filter() === 'all' || c.unread > 0) && (!q || c.peer.displayName.toLowerCase().includes(q) || c.peer.username.includes(q)));
  });
  return (
    <section class="list-pane" aria-label="Chats">
      <header class="bar">
        <Show when={query() !== null} fallback={<><Logo /><h1>JordChat</h1><IconButton icon="search" label="Search chats" onClick={() => setQuery('')} /></>}>
          <IconButton icon="back" label="Close search" onClick={() => setQuery(null)} />
          <input class="search" type="search" placeholder="Search chats" aria-label="Search chats" value={query()!} ref={(el) => setTimeout(() => el.focus())}
            onInput={(e) => setQuery(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery(null)} />
        </Show>
      </header>
      <div class="chips" role="group" aria-label="Filter chats">
        <button type="button" aria-pressed={filter() === 'all'} onClick={() => setFilter('all')}>All</button>
        <button type="button" aria-pressed={filter() === 'unread'} onClick={() => setFilter('unread')}>Unread <Show when={unread()}>{unread()}</Show></button>
      </div>
      <Show when={state.link === 'offline'}><p class="offline" role="status">Waiting for connection. New messages will be sent when you are back.</p></Show>
      <div class="rows">
        <Show when={shown().length} fallback={<Empty filtered={query() !== null || filter() === 'unread'} onAdd={() => setAdding(true)} />}>
          <For each={shown()}>{(c, i) => (
            <>
              <Show when={c.pinned && i() === 0}><h2 class="group"><Icon name="pin" />Pinned</h2></Show>
              <Show when={!c.pinned && i() > 0 && shown()[i() - 1]!.pinned}><h2 class="group">All chats</h2></Show>
              <Row chat={c} selected={p.current === c.id} />
            </>
          )}</For>
        </Show>
      </div>
      <button type="button" class="fab" aria-label="New chat" title="New chat" onClick={() => setAdding(true)}><Icon name="pencil" /></button>
      <Show when={adding()}><NewChat onClose={() => setAdding(false)} /></Show>
    </section>
  );
}

function Row(p: { chat: Chat; selected: boolean }) {
  const c = () => p.chat;
  const mine = () => c().preview?.senderId === state.me?.id;
  return (
    <a class="row" href={'#/chat/' + c().id} aria-current={p.selected ? 'page' : undefined}>
      <Avatar id={c().peer.id} name={c().peer.displayName} online={c().peer.online} />
      <span class="row-main">
        <span class="row-line"><b>{c().peer.displayName}</b><Show when={c().peer.verified}><Verified /></Show><time classList={{ hot: c().unread > 0 }}>{c().preview ? shortTime(c().preview!.at) : ''}</time></span>
        <span class="row-line dim">
          <Show when={!state.typing[c().id]} fallback={<span class="typing">typing</span>}>
            <Show when={mine() && c().preview}><Ticks status={c().preview!.status} seq={c().preview!.seq} chat={c()} /></Show>
            <span class="preview">{c().preview ? c().preview!.text ?? 'Message could not be opened' : c().gap ? 'Earlier messages are on your other device' : 'Say hello'}</span>
          </Show>
          <Show when={c().unread}><span class="count" aria-label={`${c().unread} unread`}>{c().unread > 99 ? '99+' : c().unread}</span></Show>
        </span>
      </span>
    </a>
  );
}

const Empty = (p: { filtered: boolean; onAdd: () => void }) => (
  <Show when={state.loaded} fallback={<div class="empty"><p>Loading your chats</p></div>}>
    <div class="empty">
      <Show when={!p.filtered} fallback={<p>No chats match.</p>}>
        <Logo /><h2>No chats yet</h2><p>Find someone by their username. Admins have a blue tick next to their name.</p>
        <button type="button" class="primary" onClick={p.onAdd}>Start a chat</button>
      </Show>
    </div>
  </Show>
);

type Found = Pick<Peer, 'id' | 'username' | 'displayName' | 'verified'>;
function NewChat(p: { onClose: () => void }) {
  const [found, setFound] = createSignal<Found[] | null>(null);
  const [note, setNote] = createSignal('Type at least 3 letters of a username.');
  let timer = 0;
  let latest = '';
  const search = (value: string) => {
    latest = value.trim();
    clearTimeout(timer);
    if (latest.replace(/^@/, '').length < 3) { setFound(null); return setNote('Type at least 3 letters of a username.'); }
    timer = window.setTimeout(async () => {
      const asked = latest;
      try {
        const { users } = await api('GET', '/api/users/search?q=' + encodeURIComponent(asked.slice(0, 20)));
        if (asked !== latest) return;
        setFound(users);
        setNote(users.length ? '' : 'Nobody has that username.');
      } catch (e) { setNote(explain(e)); }
    }, 250);
  };
  const open = async (u: Found) => { try { const id = await startChat(u); p.onClose(); go('/chat/' + id); } catch (e) { setFound(null); setNote(explain(e)); } };
  return (
    <Dialog title="New chat" onClose={p.onClose}>
      <input class="search" type="search" placeholder="Username" aria-label="Username" autocapitalize="none" spellcheck={false} autofocus onInput={(e) => search(e.currentTarget.value)} />
      <p class="dim" role="status">{note()}</p>
      <For each={found()}>{(u) => (
        <button type="button" class="row" onClick={() => open(u)}><Avatar id={u.id} name={u.displayName} />
          <span class="row-main"><span class="row-line"><b>{u.displayName}</b><Show when={u.verified}><Verified /></Show></span><span class="row-line dim">@{u.username}</span></span></button>
      )}</For>
    </Dialog>
  );
}
