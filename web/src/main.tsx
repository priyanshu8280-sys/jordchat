import '@fontsource-variable/roboto/wght.css';
import './styles.css';
import { createEffect, createMemo, createSignal, Match, Show, Switch } from 'solid-js';
import { render } from 'solid-js/web';
import { ChatList } from './chat-list.tsx';
import { ChatView } from './chat-view.tsx';
import { openChat, start, state } from './engine.ts';
import { Settings } from './settings.tsx';
import { Icon, Logo } from './ui.tsx';
import { Welcome } from './welcome.tsx';

const [route, setRoute] = createSignal(location.hash.slice(1));
addEventListener('hashchange', () => setRoute(location.hash.slice(1)));

function App() {
  const chatId = createMemo(() => /^\/chat\/([0-9a-f-]{36})$/.exec(route())?.[1] ?? null);
  const settings = () => route() === '/settings';
  createEffect(() => { if (state.phase === 'ready') openChat(chatId() && state.chats[chatId()!] ? chatId() : null); });
  const unread = createMemo(() => Object.values(state.chats).filter((c) => c.unread).length);
  createEffect(() => { document.title = unread() ? `(${unread()}) JordChat` : 'JordChat'; });
  let cameFromList = false;
  createEffect(() => { if (!chatId()) cameFromList = true; });
  const back = () => (cameFromList ? history.back() : location.replace('#/'));
  return (
    <>
      <Switch>
        <Match when={state.phase === 'starting'}><main class="splash"><Logo /></main></Match>
        <Match when={state.phase === 'signed-out' || state.phase === 'codes'}><Welcome /></Match>
        <Match when={state.phase === 'other-tab'}><main class="splash"><Logo /><h1>JordChat is open in another tab</h1><p>Only one tab can use your encryption keys at a time.</p><button type="button" class="primary" onClick={start}>Use it here</button></main></Match>
        <Match when={state.phase === 'ready'}>
          <main class="app" classList={{ 'in-chat': !!state.openId }}>
            <nav class="tabs" aria-label="Main">
              <a href="#/" aria-current={settings() ? undefined : 'page'}><Icon name="chat" />Chats</a>
              <a href="#/settings" aria-current={settings() ? 'page' : undefined}><Icon name="gear" />Settings</a>
            </nav>
            <div class="side">
              {/* The list stays in the page, so its scroll position is never lost. */}
              <div class="side-view" hidden={settings()}><ChatList current={state.openId} /></div>
              <Show when={settings()}><div class="side-view"><Settings /></div></Show>
            </div>
            <Show when={state.openId ? state.chats[state.openId] : undefined} fallback={<section class="no-chat"><Logo /><p>Choose a chat to start reading.</p></section>}>
              {(chat) => <ChatView chat={chat()} onBack={back} />}
            </Show>
          </main>
        </Match>
      </Switch>
      <div class="notice" role="status" classList={{ on: !!state.notice }}>{state.notice}</div>
    </>
  );
}

render(() => <App />, document.getElementById('root')!);
start();

if ('serviceWorker' in navigator && import.meta.env.PROD)
  navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then((r) =>
    setTimeout(() => r.active?.postMessage({ keep: performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname) }), 20_000)).catch(() => {});
