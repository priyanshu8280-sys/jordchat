import { createResource, createSignal, For, Show } from 'solid-js';
import { api } from './api.ts';
import { explain, notify, send, setLists, star, state, time } from './engine.ts';
import { longTime } from './format.ts';
import { asImage, fromBase64, photoUrl, shrink, toBase64 } from './images.ts';
import { fetchPost, publish, spaces, type Post } from './spaces.ts';
import { Linked } from './timeline.tsx';
import { Avatar, Dialog, Field, Form, Icon, IconButton, Verified, Viewer } from './ui.tsx';

export const chatsByTime = () => Object.values(state.chats).sort((a, b) => time(b) - time(a));

/** Sends a message or post on to another chat, or to a group this person may post in. */
export function Forward(p: { text: string; photos: () => Promise<Blob[]>; onClose: () => void }) {
  const [busy, setBusy] = createSignal(false);
  const go = async (work: (photos: Blob[]) => Promise<unknown>) => {
    setBusy(true);
    try { await work(await p.photos()); notify('Forwarded.'); p.onClose(); } catch (e) { notify(e instanceof Error ? e.message : explain(e)); }
    setBusy(false);
  };
  const toChat = (id: string) => go(async (photos) => {
    if (!photos.length) return send(id, p.text, { forwarded: true });
    for (const [i, photo] of photos.entries()) await send(id, i ? '' : p.text, { forwarded: true, photo: await toBase64(await shrink(photo, 1280, 120_000)) });
  });
  return (
    <Dialog title="Forward to" onClose={p.onClose}>
      <Show when={busy()}><p class="dim" role="status">Sending</p></Show>
      <For each={spaces.list.filter((s) => s.canPost)}>{(s) => <button type="button" class="row" disabled={busy()} onClick={() => go((photos) => publish(s.id, p.text, photos, null))}><SpaceIcon space={s} /><span class="row-main"><b>{s.name}</b></span></button>}</For>
      <For each={chatsByTime()} fallback={<p class="dim">You have no chats yet.</p>}>{(c) => <button type="button" class="row" disabled={busy()} onClick={() => toChat(c.id)}><Avatar id={c.peer.id} name={c.peer.displayName} photo={c.peer.photo} /><span class="row-main"><span class="row-line"><b>{c.peer.displayName}</b><Show when={c.peer.verified}><Verified /></Show></span></span></button>}</For>
    </Dialog>
  );
}

export const SpaceIcon = (p: { space: { id: string; name: string; kind: string; photo: string | null } }) => (
  <span class="avatar space-icon" aria-hidden="true"><Icon name={p.space.kind === 'channel' ? 'channel' : 'groups'} /><Show when={p.space.photo}><img src={photoUrl(p.space.photo!)} alt="" loading="lazy" /></Show></span>
);

/** Ticks a chat into the person's own lists, such as "Buyers". */
export function Lists(p: { chatId: string | null; onClose: () => void }) {
  const [name, setName] = createSignal('');
  const act = async (method: string, path: string, body?: unknown) => { try { setLists((await api(method, path, body)).lists); } catch (e) { notify(explain(e)); } };
  const make = async () => {
    const { lists } = await api('POST', '/api/lists', { name: name() });
    setLists(lists);
    const made = lists.find((l: { name: string }) => l.name === name().trim());
    if (p.chatId && made) await act('PUT', `/api/lists/${made.id}/chats/${p.chatId}`);
    setName('');
  };
  return (
    <Dialog title={p.chatId ? 'Add to list' : 'Your lists'} onClose={p.onClose}>
      <p class="dim">Lists sort your chats, for example Buyers or Sellers. Only you can see them.</p>
      <For each={state.lists}>{(l) => (
        <div class="line">
          <Show when={p.chatId} fallback={<><Icon name="tag" /><span>{l.name}<small>{l.chats.length} {l.chats.length === 1 ? 'chat' : 'chats'}</small></span></>}>
            <label class="check"><input type="checkbox" checked={l.chats.includes(p.chatId!)} onChange={(e) => act(e.currentTarget.checked ? 'PUT' : 'DELETE', `/api/lists/${l.id}/chats/${p.chatId}`)} /> {l.name}</label><span />
          </Show>
          <IconButton icon="trash" label={`Delete the list ${l.name}`} onClick={() => act('DELETE', '/api/lists/' + l.id)} />
        </div>
      )}</For>
      <Form action="Make list" disabled={!name().trim()} onSubmit={make}><Field label="New list" name="list" maxlength={24} placeholder="Buyers" value={name()} onInput={(e) => setName(e.currentTarget.value)} /></Form>
    </Dialog>
  );
}

export function Starred(p: { onClose: () => void }) {
  const all = () => Object.values(state.stars).sort((a, b) => b.at - a.at);
  return (
    <Dialog title="Starred" onClose={p.onClose}>
      <For each={all()} fallback={<p class="dim">Hold a message or an ID and tap Star to keep it here. Stars stay on this device.</p>}>{(s) => (
        <div class="starred"><Show when={s.photo}><img src={s.photo!.length > 100 ? asImage(s.photo!) : photoUrl(s.photo!)} alt="" loading="lazy" /></Show>
          <a href={'#' + s.link} onClick={p.onClose}><small>{s.from} in {s.place}, {longTime(s.at)}</small><span>{s.text || 'Photo'}</span></a><IconButton icon="close" label="Remove star" onClick={() => star(s)} /></div>
      )}</For>
    </Dialog>
  );
}

export function PostDialog(p: { id: string; onClose: () => void }) {
  const [post] = createResource<Post | null>(() => fetchPost(p.id));
  const [view, setView] = createSignal<number | null>(null);
  return (
    <Dialog title="Post" onClose={p.onClose}>
      <Show when={!post.error} fallback={<p class="bad">{explain(post.error)}</p>}><Show when={!post.loading} fallback={<p class="dim">Loading</p>}>
        <Show when={post()} fallback={<p>This post was deleted.</p>}>{(x) => (
          <><Photos post={x()} onOpen={setView} /><p class="post-text"><Linked text={x().text} /></p><p class="dim">{x().author.displayName}, {longTime(x().at)}</p>
            <Show when={view() !== null}><Viewer photos={x().photos.map((f) => photoUrl(f.id))} start={view()!} onClose={() => setView(null)} /></Show></>
        )}</Show>
      </Show></Show>
    </Dialog>
  );
}
export const Photos = (p: { post: Post; onOpen: (at: number) => void }) => (
  <Show when={p.post.photos.length}>
    <div class="photos" classList={{ one: p.post.photos.length === 1 }}>
      <For each={p.post.photos.slice(0, 4)}>{(f, i) => (
        <button type="button" aria-label={`Open photo ${i() + 1} of ${p.post.photos.length}`} onClick={() => p.onOpen(i())}>
          <img src={photoUrl(f.id)} width={f.width} height={f.height} alt="" loading="lazy" decoding="async" draggable={false} />
          <Show when={i() === 3 && p.post.photos.length > 4}><b>+{p.post.photos.length - 4}</b></Show>
        </button>
      )}</For>
    </div>
  </Show>
);
export { fromBase64 };
