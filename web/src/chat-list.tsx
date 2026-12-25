import { createMemo, createSignal, For, Show } from 'solid-js';
import { api } from './api.ts';
import { explain, startChat, state, time } from './engine.ts';
import { shortTime } from './format.ts';
import type { Chat, Peer } from './store.ts';
import { Ticks } from './ticks.tsx';
import { Avatar, Icon, IconButton, Logo, Name, Tabs, Verified } from './ui.tsx';

export const go = (path: string) => { location.hash = path; };

const SearchBox = (p: { label: string; value: string; onInput: (value: string) => void }) => (
  <label class="find"><Icon name="search" /><input type="search" placeholder={p.label} aria-label={p.label} autocapitalize="none" spellcheck={false} value={p.value}
    onInput={(e) => p.onInput(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Escape') p.onInput(''); }} /></label>
);

export function ChatList(p: { current: string | null }) {
  const [filter, setFilter] = createSignal<'all' | 'unread' | 'pinned'>('all');
  const [query, setQuery] = createSignal('');
  const all = createMemo(() => Object.values(state.chats).sort((a, b) => Number(b.pinned) - Number(a.pinned) || time(b) - time(a)));
  const unread = createMemo(() => all().filter((c) => c.unread > 0).length);
  const shown = createMemo(() => {
    const q = query().trim().toLowerCase().replace(/^@/, '');
    return all().filter((c) => (filter() === 'all' || (filter() === 'unread' ? c.unread > 0 : c.pinned)) && (!q || c.peer.displayName.toLowerCase().includes(q) || c.peer.username.includes(q)));
  });
  return (
    <section class="list-pane" aria-label="Chats">
      <header class="bar"><Logo /><Name /><IconButton icon="pencil" label="New chat" onClick={() => go('/contacts')} /></header>
      <h1 class="title">Chats</h1>
      <SearchBox label="Search conversations" value={query()} onInput={setQuery} />
      <Tabs class="filters" label="Filter chats" value={filter()} onChange={setFilter} options={[['all', 'All'], ['unread', <>Unread <Show when={unread()}><em>{unread()}</em></Show></>], ['pinned', 'Pinned']]} />
      <Show when={state.link === 'offline'}><p class="offline" role="status">Waiting for connection. New messages will be sent when you are back.</p></Show>
      <div class="rows">
        <For each={shown()} fallback={<Empty filtered={query() !== '' || filter() !== 'all'} onAdd={() => go('/contacts')} />}>{(c, i) => (
          <>
            <Show when={c.pinned && i() === 0}><h2 class="group"><Icon name="pin" />Pinned</h2></Show>
            <Show when={!c.pinned && i() > 0 && shown()[i() - 1]!.pinned}><h2 class="group">All chats</h2></Show>
            <Row chat={c} selected={p.current === c.id} />
          </>
        )}</For>
      </div>
    </section>
  );
}

function Row(p: { chat: Chat; selected: boolean }) {
  const c = () => p.chat;
  const mine = () => c().preview?.senderId === state.me?.id;
  return (
    <a class="row" href={'#/chat/' + c().id} aria-current={p.selected ? 'page' : undefined}>
      <Avatar id={c().peer.id} name={c().peer.displayName} photo={c().peer.photo} online={c().peer.online} />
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

type Found = Pick<Peer, 'id' | 'username' | 'displayName' | 'verified' | 'photo'>;
/** People you already talk to, and anyone else by username. */
export function Contacts() {
  const [query, setQuery] = createSignal('');
  const [found, setFound] = createSignal<Found[]>([]);
  const [note, setNote] = createSignal('');
  const clean = () => query().trim().toLowerCase().replace(/^@/, '');
  const known = createMemo(() => Object.values(state.chats).map((c) => c.peer)
    .filter((u) => u.displayName.toLowerCase().includes(clean()) || u.username.includes(clean())).sort((a, b) => a.displayName.localeCompare(b.displayName)));
  const others = () => found().filter((u) => !known().some((k) => k.id === u.id));
  let timer = 0;
  const search = (value: string) => {
    setQuery(value); setFound([]); clearTimeout(timer);
    const asked = clean();
    if (asked.length < 3) return void setNote(asked ? 'Type at least 3 letters to find new people.' : '');
    setNote('Looking');
    timer = window.setTimeout(async () => {
      try {
        const { users } = await api('GET', '/api/users/search?q=' + encodeURIComponent(asked.slice(0, 20)));
        if (asked !== clean()) return;
        setFound(users);
        setNote(others().length ? '' : 'Nobody else has that username.');
      } catch (e) { setNote(explain(e)); }
    }, 250);
  };
  const open = async (u: Found) => { try { go('/chat/' + (await startChat(u))); } catch (e) { setNote(explain(e)); } };
  const Person = (p: { user: Found & { online?: boolean } }) => (
    <button type="button" class="row" onClick={() => open(p.user)}><Avatar id={p.user.id} name={p.user.displayName} photo={p.user.photo} online={p.user.online} />
      <span class="row-main"><span class="row-line"><b>{p.user.displayName}</b><Show when={p.user.verified}><Verified /></Show></span><span class="row-line dim">@{p.user.username}</span></span></button>
  );
  return (
    <section class="list-pane" aria-label="Contacts">
      <header class="bar"><Logo /><Name /></header>
      <h1 class="title">Contacts</h1>
      <SearchBox label="Find people by username" value={query()} onInput={search} />
      <div class="rows">
        <Show when={known().length}><h2 class="group">Your people</h2><For each={known()}>{(u) => <Person user={u} />}</For></Show>
        <Show when={others().length}><h2 class="group">On JordChat</h2><For each={others()}>{(u) => <Person user={u} />}</For></Show>
        <p class="hint" role="status">{note() || (known().length || others().length ? '' : 'People you chat with appear here. Type a username above to find someone new. Real admins have a blue tick.')}</p>
      </div>
    </section>
  );
}
