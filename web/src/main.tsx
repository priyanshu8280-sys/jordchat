import '@fontsource-variable/figtree/wght.css';
import './styles.css';
import { createEffect, createMemo, createSignal, For, lazy, Match, Show, Suspense, Switch } from 'solid-js';
import { render } from 'solid-js/web';
import { ChatList, Contacts, SpaceList } from './chat-list.tsx';
import { ChatView } from './chat-view.tsx';
import { Join } from './dialogs.tsx';
import { notify, openChat, start, state } from './engine.ts';
import { MenuLayer } from './menu.tsx';
import { SpaceView } from './space-view.tsx';
import { isAdmin, openSpace, spaceOf, spaces, type Space } from './spaces.ts';
import type { Chat } from './store.ts';
import { Settings } from './settings.tsx';
import { Icon, Logo } from './ui.tsx';
import { Welcome } from './welcome.tsx';

const Admin = lazy(() => import('./admin.tsx'));
const [route, setRoute] = createSignal(location.hash.slice(1));
addEventListener('hashchange', () => setRoute(location.hash.slice(1)));

const tabs = [['/', 'chat', 'Chats'], ['/groups', 'groups', 'Groups'], ['/channels', 'channel', 'Channels'], ['/settings', 'gear', 'Settings']] as const;

function App() {
  const chatId = createMemo(() => /^\/chat\/([0-9a-f-]{36})$/.exec(route())?.[1] ?? null);
  const spaceId = createMemo(() => /^\/space\/([0-9a-f-]{36})$/.exec(route())?.[1] ?? null);
  const joinCode = createMemo(() => /^\/join\/([0-9a-f]{32})$/.exec(route())?.[1] ?? null);
  const adminFind = createMemo(() => /^\/admin(?:\/(\d{8}))?$/.exec(route()));
  const admin = () => !!adminFind() && isAdmin();
  // Someone's personal code: admins get the person, everyone else a clear answer.
  createEffect(() => {
    const id = /^\/u\/(\d{8})$/.exec(route())?.[1];
    if (!id || state.phase !== 'ready' || !state.me) return;
    if (isAdmin()) return location.replace('#/admin/' + id);
    notify(id === state.me.memberId ? 'This is your own code.' : 'This is a personal code. Only admins can open it.');
    location.replace('#/');
  });
  // An open chat or group keeps the list it was opened from.
  const tab = createMemo<number>((before) => {
    const at = tabs.findIndex(([path]) => path === (route() || '/'));
    if (at >= 0 || route() === '/contacts') return Math.max(0, at);
    return before ?? 0;
  });
  createEffect(() => { if (state.phase === 'ready') openChat(chatId() && state.chats[chatId()!] ? chatId() : null); });
  createEffect(() => { if (state.phase === 'ready') openSpace(spaceId() && spaceOf(spaceId()) ? spaceId() : null); });
  const unread = createMemo(() => [
    Object.values(state.chats).filter((c) => c.unread && !c.muted).length,
    ...(['group', 'channel'] as const).map((k) => spaces.list.filter((s) => s.kind === k && s.unread && !s.muted).length), 0]);
  const total = () => unread().reduce((a, b) => a + b, 0);
  createEffect(() => { document.title = total() ? `(${total()}) JordChat` : 'JordChat'; });
  const back = () => location.replace('#' + tabs[tab()]![0]); // so the phone's own back button does not reopen the chat
  // The last one stays readable while its screen closes.
  const chat = createMemo<Chat | undefined>((before) => (state.openId ? state.chats[state.openId] : before));
  const space = createMemo<Space | undefined>((before) => spaceOf(spaces.openId) ?? before);
  const current = () => state.openId ?? spaces.openId;
  return (
    <>
      <Switch>
        <Match when={state.phase === 'starting'}><main class="splash"><Logo /></main></Match>
        <Match when={state.phase === 'signed-out' || state.phase === 'codes'}><Welcome joining={!!joinCode()} /></Match>
        <Match when={state.phase === 'other-tab'}><main class="splash"><Logo /><h1>JordChat is open in another tab</h1><p>Only one tab can use your encryption keys at a time.</p><button type="button" class="primary" onClick={start}>Use it here</button></main></Match>
        <Match when={state.phase === 'ready'}>
          <main class="app" classList={{ 'in-chat': !!current() || admin() }}>
            <nav class="tabs" aria-label="Main">
              <i class={'tab-glow at-' + tab()} />
              <For each={tabs}>{([path, icon, label], i) => <a href={'#' + path} aria-current={tab() === i() ? 'page' : undefined}><span class="tab-icon"><Icon name={icon} /><Show when={unread()[i()]}><em aria-label={`${unread()[i()]} unread`}>{unread()[i()]}</em></Show></span>{label}</a>}</For>
            </nav>
            <div class="side">
              {/* The list stays in the page, so its scroll position is never lost. */}
              <div class="side-view" hidden={tab() !== 0 || route() === '/contacts'}><ChatList current={current()} /></div>
              <Show when={route() === '/contacts'}><div class="side-view"><Contacts /></div></Show>
              <div class="side-view" hidden={tab() !== 1}><SpaceList kind="group" current={current()} /></div>
              <div class="side-view" hidden={tab() !== 2}><SpaceList kind="channel" current={current()} /></div>
              <Show when={tab() === 3}><div class="side-view"><Settings /></div></Show>
            </div>
            <Switch fallback={<section class="no-chat"><Logo /><p>Choose a chat or group to start reading.</p></section>}>
              <Match when={admin()}><Suspense fallback={<section class="chat-pane" />}><Admin find={adminFind()?.[1]} onBack={back} /></Suspense></Match>
              <Match when={!!state.openId && !!chat()}><ChatView chat={chat()!} onBack={back} /></Match>
              <Match when={!!spaces.openId && !!space()}><SpaceView space={space()!} onBack={back} /></Match>
            </Switch>
          </main>
        </Match>
      </Switch>
      <Show when={state.phase === 'ready' && joinCode()} keyed>{(code) => <Join code={code} />}</Show>
      <MenuLayer />
      <div class="notice" role="status" classList={{ on: !!state.notice }}>{state.notice}</div>
    </>
  );
}

render(() => <App />, document.getElementById('root')!);
start();

if ('serviceWorker' in navigator && import.meta.env.PROD)
  navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then((r) =>
    setTimeout(() => r.active?.postMessage({ keep: performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname) }), 20_000)).catch(() => {});
