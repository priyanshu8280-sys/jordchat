import { createMemo, createSignal, For, lazy, Show, Suspense, type JSX } from 'solid-js';
import { api } from './api.ts';
import { chatsByTime, ClearChat, Lists, SpaceIcon } from './dialogs.tsx';
import { agree, backup } from './backup.ts';
import { clearUnread, explain, mute, notify, refresh, startChat, state } from './engine.ts';
import { shortTime } from './format.ts';
import { hold, openMenu, Swipe, type Item } from './menu.tsx';
import { clearSpace, isAdmin, muteSpace, spaces, type Space } from './spaces.ts';
import type { Chat, Peer } from './store.ts';
import { Ticks } from './ticks.tsx';
import { Avatar, Icon, IconButton, Logo, Name, Badge } from './ui.tsx';

export const go = (path: string) => { location.hash = path; };

const Scanner = lazy(() => import('./scanner.tsx'));
/** Logo, refresh and the QR scanner. The same on every list. */
function TopBar() {
  const [scan, setScan] = createSignal(false);
  let turning = false;
  const again = async (e: MouseEvent) => {
    if (turning) return;
    turning = true;
    const spin = (e.currentTarget as Element).querySelector('svg')!.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], { duration: 700, iterations: Infinity });
    try { await refresh(); notify('Up to date.'); } catch (err) { notify(explain(err)); }
    spin.cancel();
    turning = false;
  };
  return (
    <header class="bar"><Logo /><Name /><IconButton icon="refresh" label="Refresh" onClick={again} /><IconButton icon="scan" label="Scan a QR code" onClick={() => setScan(true)} />
      <Show when={scan()}><Suspense><Scanner onClose={() => setScan(false)} onFound={(path) => { setScan(false); go(path); }} /></Suspense></Show></header>
  );
}

const SearchBox = (p: { label: string; value: string; onInput: (value: string) => void }) => (
  <label class="find"><Icon name="search" /><input type="search" placeholder={p.label} aria-label={p.label} autocapitalize="none" spellcheck={false} value={p.value}
    onInput={(e) => p.onInput(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Escape') p.onInput(''); }} /></label>
);

export function ChatList(p: { current: string | null }) {
  const [filter, setFilter] = createSignal('all');
  const [query, setQuery] = createSignal('');
  const [clearing, setClearing] = createSignal<Chat | null>(null);
  const [listsFor, setListsFor] = createSignal<string | null | false>(false);
  const words = () => query().trim().toLowerCase().replace(/^@/, '');
  const list = () => state.lists.find((l) => l.id === filter());
  const top = createMemo(() => (list() ? [] : spaces.list.filter((s) => s.pinned && s.joined && (filter() === 'all' || s.unread > 0) && s.name.toLowerCase().includes(words()))));
  const shown = createMemo(() => chatsByTime().filter((c) => (list() ? list()!.chats.includes(c.id) : filter() === 'all' || c.unread > 0) && (c.peer.displayName.toLowerCase().includes(words()) || c.peer.username.includes(words()))));
  const unread = createMemo(() => Object.values(state.chats).filter((c) => c.unread > 0).length + spaces.list.filter((s) => s.pinned && s.joined && s.unread > 0).length);
  const Chip = (c: { value: string; children: JSX.Element }) => <button type="button" aria-pressed={filter() === c.value || (c.value === 'all' && filter() !== 'unread' && !list())} onClick={() => setFilter(c.value)}>{c.children}</button>;
  return (
    <section class="list-pane" aria-label="Chats">
      <TopBar />
      <h1 class="title">Chats</h1>
      <SearchBox label="Search conversations" value={query()} onInput={setQuery} />
      <div class="chips" role="group" aria-label="Filter chats">
        <Chip value="all">All</Chip><Chip value="unread">Unread <Show when={unread()}><em>{unread()}</em></Show></Chip>
        <For each={state.lists}>{(l) => <Chip value={l.id}>{l.name}</Chip>}</For>
        <button type="button" class="add" aria-label="Your lists" title="Your lists" onClick={() => setListsFor(null)}><Icon name="plus" /></button>
      </div>
      <Show when={state.link === 'offline'}><p class="offline" role="status">Waiting for connection. New messages will be sent when you are back.</p></Show>
      <Show when={backup.vault && !backup.told}><div class="tell"><p>JordChat now keeps a <b>locked copy</b> of private chats, so you can get them back if you clear them or lose your phone. It includes messages you delete later. An admin can open it when you ask for recovery.</p><button type="button" class="secondary" onClick={agree}>OK</button></div></Show>
      <div class="rows">
        <For each={top()}>{(s) => <SpaceRow space={s} current={p.current === s.id} pin />}</For>
        <For each={shown()} fallback={<Show when={!top().length || filter() === 'all'}><Empty filtered={query() !== '' || filter() !== 'all'} onAdd={() => go('/contacts')} /></Show>}>{(c) => <ChatRow chat={c} selected={p.current === c.id} onLists={() => setListsFor(c.id)} onClear={() => setClearing(c)} />}</For>
      </div>
      <Show when={listsFor() !== false}><Lists chatId={listsFor() as string | null} onClose={() => setListsFor(false)} /></Show>
      <Show when={clearing()}>{(c) => <ClearChat chat={c()} onClose={() => setClearing(null)} />}</Show>
    </section>
  );
}

function ChatRow(p: { chat: Chat; selected: boolean; onLists: () => void; onClear: () => void }) {
  const c = () => p.chat;
  const mine = () => c().preview?.senderId === state.me?.id;
  const read = (): Item | null => (c().unread ? { icon: 'check', label: 'Mark as read', act: () => clearUnread(c().id) } : null);
  const quiet = (): Item => ({ icon: c().muted ? 'bell' : 'mute', label: c().muted ? 'Unmute' : 'Mute', act: () => mute(c().id, !c().muted) });
  const menu = (x: number, y: number) => openMenu({ x, y, items: [read(), quiet(), { icon: 'tag' as const, label: 'Add to list', act: p.onLists }, { icon: 'broom' as const, label: 'Clear chat', danger: true, act: p.onClear }].filter((i): i is Item => !!i) });
  return (
    <Swipe right={read()} left={quiet()}>
      <a class="row" href={'#/chat/' + c().id} aria-current={p.selected ? 'page' : undefined} draggable={false} {...hold(menu)}>
        <Avatar id={c().peer.id} name={c().peer.displayName} photo={c().peer.photo} online={c().peer.online} />
        <span class="row-main">
          <span class="row-line"><b>{c().peer.displayName}</b><Badge verified={c().peer.verified} admin={c().peer.admin} /><Show when={c().muted}><Icon name="mute" /></Show><time classList={{ hot: c().unread > 0 }}>{c().preview ? shortTime(c().preview!.at) : ''}</time></span>
          <span class="row-line dim">
            <Show when={!state.typing[c().id]} fallback={<span class="typing">typing</span>}>
              <Show when={mine() && c().preview}><Ticks status={c().preview!.status} seq={c().preview!.seq} chat={c()} /></Show>
              <span class="preview">{c().preview ? c().preview!.text ?? 'Message could not be opened' : c().gap ? 'Earlier messages are on your other device' : 'Say hello'}</span>
            </Show>
            <Show when={c().unread}><span class="count" classList={{ quiet: c().muted }} aria-label={`${c().unread} unread`}>{c().unread > 99 ? '99+' : c().unread}</span></Show>
          </span>
        </span>
      </a>
    </Swipe>
  );
}

export function SpaceRow(p: { space: Space; current: boolean; pin?: boolean }) {
  const s = () => p.space;
  const attempt = (work: Promise<unknown>) => work.catch((e) => notify(explain(e)));
  const read = (): Item | null => (s().unread ? { icon: 'check', label: 'Mark as read', act: () => clearSpace(s()) } : null);
  const quiet = (): Item | null => (s().joined ? { icon: s().muted ? 'bell' : 'mute', label: s().muted ? 'Unmute' : 'Mute', act: () => attempt(muteSpace(s(), !s().muted)) } : null);
  return (
    <Swipe right={read()} left={quiet()}>
      <a class="row" href={'#/space/' + s().id} aria-current={p.current ? 'page' : undefined} draggable={false} {...hold((x, y) => { const items = [read(), quiet()].filter((i): i is Item => !!i); if (items.length) openMenu({ x, y, items }); })}>
        <SpaceIcon space={s()} />
        <span class="row-main">
          <span class="row-line"><b>{s().name}</b><Show when={p.pin}><Icon name="pin" /></Show><Show when={s().muted}><Icon name="mute" /></Show><time classList={{ hot: s().unread > 0 }}>{s().last ? shortTime(Date.parse(s().last!.at)) : ''}</time></span>
          <span class="row-line dim"><span class="preview">{s().last ? (s().last!.photos ? '📷 ' : '') + (s().last!.text || 'Photo') : s().description || 'Nothing posted yet'}</span>
            <Show when={s().joined} fallback={<span class="join">Join</span>}><Show when={s().unread}><span class="count" classList={{ quiet: s().muted }} aria-label={`${s().unread} unread`}>{s().unread > 99 ? '99+' : s().unread}</span></Show></Show></span>
        </span>
      </a>
    </Swipe>
  );
}

export function SpaceList(p: { kind: 'group' | 'channel'; current: string | null }) {
  const [query, setQuery] = createSignal('');
  const all = createMemo(() => spaces.list.filter((s) => s.kind === p.kind && s.name.toLowerCase().includes(query().trim().toLowerCase())));
  const title = () => (p.kind === 'group' ? 'Groups' : 'Channels');
  return (
    <section class="list-pane" aria-label={title()}>
      <TopBar />
      <h1 class="title">{title()}</h1>
      <SearchBox label={`Search ${title().toLowerCase()}`} value={query()} onInput={setQuery} />
      <div class="rows"><For each={all()} fallback={<p class="hint">{query() ? 'Nothing matches.' : `No ${title().toLowerCase()} yet.`}</p>}>{(s) => <SpaceRow space={s} current={p.current === s.id} pin={s.pinned} />}</For></div>
    </section>
  );
}

const Empty = (p: { filtered: boolean; onAdd: () => void }) => (
  <Show when={state.loaded} fallback={<div class="empty"><p>Loading your chats</p></div>}>
    <div class="empty">
      <Show when={!p.filtered} fallback={<p>No chats match.</p>}>
        <h2>No private chats yet</h2><p>Hold an ID in Main Group and tap DM to admin. Real admins have a blue tick and the word Admin.</p>
        <button type="button" class="primary" onClick={() => (state.me?.canMessageAnyone ? p.onAdd() : go('/groups'))}>{state.me?.canMessageAnyone ? 'Start a chat' : 'See the groups'}</button>
      </Show>
    </div>
  </Show>
);

type Found = Pick<Peer, 'id' | 'username' | 'displayName' | 'verified' | 'admin' | 'photo'>;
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
      <span class="row-main"><span class="row-line"><b>{p.user.displayName}</b><Badge verified={p.user.verified} admin={p.user.admin} /></span><span class="row-line dim">@{p.user.username}</span></span></button>
  );
  return (
    <section class="list-pane" aria-label="Contacts">
      <header class="bar"><IconButton icon="back" label="Back to chats" onClick={() => go('/')} /><Logo /><Name /></header>
      <h1 class="title">New chat</h1>
      <SearchBox label="Find people by username" value={query()} onInput={search} />
      <div class="rows">
        <Show when={known().length}><h2 class="group">Your people</h2><For each={known()}>{(u) => <Person user={u} />}</For></Show>
        <Show when={others().length}><h2 class="group">On JordChat</h2><For each={others()}>{(u) => <Person user={u} />}</For></Show>
        <p class="hint" role="status">{note() || (known().length || others().length ? '' : 'People you chat with appear here. Type a username above to find someone new. Real admins have a blue tick and the word Admin.')}</p>
      </div>
    </section>
  );
}
