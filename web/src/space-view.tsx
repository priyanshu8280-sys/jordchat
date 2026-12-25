import { createEffect, createSignal, on, Show } from 'solid-js';
import { api } from './api.ts';
import { copy, PickBar } from './chat-view.tsx';
import { Composer } from './composer.tsx';
import { Forward, Photos, SpaceIcon } from './dialogs.tsx';
import { explain, fresh, notify, star, state } from './engine.ts';
import { clockTime, longTime } from './format.ts';
import { loadPhoto, photoUrl } from './images.ts';
import { hold, openMenu, type Item } from './menu.tsx';
import { dmAdmin, hidePosts, isAdmin, join, loadOlder, muteSpace, publish, reactTo, setBottom, spaces, vote, type Post, type Space } from './spaces.ts';
import { Linked, Reactions, Timeline } from './timeline.tsx';
import { Avatar, Dialog, Icon, IconButton, Badge, Viewer } from './ui.tsx';

const attempt = async (work: () => Promise<unknown>) => { try { await work(); } catch (e) { notify(explain(e)); } };

export function SpaceView(p: { space: Space; onBack: () => void }) {
  const [reply, setReply] = createSignal<Post | null>(null), [forward, setForward] = createSignal<Post | null>(null), [about, setAbout] = createSignal<Post | null>(null);
  const [view, setView] = createSignal<{ post: Post; at: number } | null>(null);
  const [info, setInfo] = createSignal(false);
  const [picked, setPicked] = createSignal<Set<string> | null>(null);
  createEffect(on(() => p.space.id, () => { setReply(null); setPicked(null); }, { defer: true }));
  const shown = () => spaces.posts.filter((x) => !spaces.hidden[x.id]);
  const canDm = () => p.space.contact && p.space.contact.id !== state.me?.id;
  const toggle = (x: Post) => setPicked((s) => { const next = new Set(s); if (!next.delete(x.id)) next.add(x.id); return next; });

  const menu = (x: Post) => (left: number, top: number) => {
    if (picked() || x.pending) return;
    const mine = x.senderId === state.me?.id;
    const items: Item[] = [];
    if (p.space.canPost) items.push({ icon: 'reply', label: 'Reply', act: () => setReply(x) });
    if (x.text) items.push({ icon: 'copy', label: 'Copy', act: () => copy(x.text) });
    items.push({ icon: 'forward', label: 'Forward', act: () => setForward(x) });
    items.push({ icon: 'star', label: state.stars[x.id] ? 'Unstar' : 'Star', act: () => star({ key: x.id, from: x.author.displayName, place: p.space.name, link: '/space/' + p.space.id, text: x.text, photo: x.photos[0]?.id, at: x.at }) });
    items.push({ icon: 'select', label: 'Select', act: () => toggle(x) }, { icon: 'info', label: 'Message info', act: () => setAbout(x) });
    if (isAdmin()) items.push(
      { icon: 'pin', label: x.pinned ? 'Unpin' : 'Pin', act: () => attempt(() => api('PATCH', '/api/posts/' + x.id, { pinned: !x.pinned })) },
      { icon: 'list', label: x.vote ? 'End the vote' : 'Put to a vote', act: () => attempt(() => api('PATCH', '/api/posts/' + x.id, { vote: !x.vote })) });
    items.push({ icon: 'trash', label: 'Delete for me', act: () => hidePosts([x.id]) });
    if (mine || isAdmin()) items.push({ icon: 'trash', label: 'Delete for everyone', danger: true, act: () => attempt(() => api('DELETE', '/api/posts/' + x.id)) });
    openMenu({ x: left, y: top, items, reactions: { mine: x.mine, pick: (e) => attempt(() => reactTo(x, e)) }, main: canDm() ? { icon: 'dm', label: 'DM to admin', act: () => attempt(() => dmAdmin(x)) } : undefined });
  };

  return (
    <section class="chat-pane space-pane" aria-label={p.space.name}>
      <Show when={!picked()} fallback={<PickBar count={picked()!.size} onClose={() => setPicked(null)} onCopy={() => { copy(shown().filter((x) => picked()!.has(x.id)).map((x) => x.text).filter(Boolean).join('\n\n')); setPicked(null); }} onDelete={() => { hidePosts([...picked()!]); setPicked(null); }} />}>
        <header class="bar">
          <IconButton icon="back" label="Back" class="icon-button back" onClick={p.onBack} />
          <button type="button" class="who" onClick={() => setInfo(true)} aria-label={`About ${p.space.name}`}><SpaceIcon space={p.space} /><span><b>{p.space.name}</b><small>{p.space.members} {p.space.members === 1 ? 'member' : 'members'}</small></span></button>
        </header>
      </Show>
      <Show when={spaces.pinned[0]}>{(x) => <button type="button" class="pinned" onClick={() => (x().photos.length ? setView({ post: x(), at: 0 }) : setAbout(x()))}><Icon name="pin" /><span><b>Pinned</b>{x().text || 'Photo'}</span></button>}</Show>
      <Timeline id={p.space.id} items={shown()} me={state.me?.id ?? ''} hasOlder={spaces.hasOlder} loadOlder={loadOlder} newFrom={spaces.newFrom} unread={p.space.unread} onBottom={setBottom}
        top={<><Show when={p.space.description}><p>{p.space.description}</p></Show><Show when={!shown().length}><p>Nothing posted yet.</p></Show></>}>
        {(x, place) => <PostBubble post={x} first={place.first} last={place.last} menu={menu(x)} picked={picked() ? picked()!.has(x.id) : null} onPick={() => toggle(x)} onPhoto={(at) => setView({ post: x, at })} />}
      </Timeline>
      <Show when={p.space.canPost} fallback={
        <div class="space-foot"><Show when={p.space.joined} fallback={<button type="button" class="primary" onClick={() => attempt(() => join(p.space, true))}>Join {p.space.name}</button>}>
          <p>{canDm() ? 'Hold any post to message the admin about it' : 'Only admins can post here'}</p></Show></div>}>
        <Composer id={p.space.id} placeholder={`Post in ${p.space.name}`} photos={{ most: 6, side: 1600, bytes: 240_000 }} reply={reply() && { name: reply()!.author.displayName, text: reply()!.text || 'Photo' }} onCancelReply={() => setReply(null)}
          onSend={(text, photos) => publish(p.space.id, text, photos, reply())} />
      </Show>
      <Show when={forward()}>{(x) => <Forward text={x().text} photos={() => Promise.all(x().photos.map((f) => loadPhoto(f.id)))} onClose={() => setForward(null)} />}</Show>
      <Show when={about()}>{(x) => <About post={x()} onClose={() => setAbout(null)} />}</Show>
      <Show when={view()}>{(v) => <Viewer photos={v().post.photos.map((f) => photoUrl(f.id))} start={v().at} onClose={() => setView(null)} />}</Show>
      <Show when={info()}>
        <Dialog title={p.space.kind === 'channel' ? 'Channel' : 'Group'} onClose={() => setInfo(false)}>
          <div class="profile"><SpaceIcon space={p.space} /><h3>{p.space.name}</h3><p class="dim">{p.space.members} members</p><Show when={p.space.description}><p>{p.space.description}</p></Show></div>
          <p class="dim">{p.space.membersCanPost ? 'Members can post here.' : 'Only admins can post here.'} Groups and channels are not end-to-end encrypted. Private chats are.</p>
          <Show when={p.space.contact}>{(c) => <p>Questions about posts go to <b>{c().displayName}</b> (@{c().username}).</p>}</Show>
          <Show when={p.space.joined}><button type="button" class="line" onClick={() => attempt(() => muteSpace(p.space, !p.space.muted))}><Icon name={p.space.muted ? 'bell' : 'mute'} />{p.space.muted ? 'Unmute' : 'Mute'}</button></Show>
          <Show when={p.space.joined && !p.space.everyoneJoins}><button type="button" class="line danger" onClick={() => attempt(() => join(p.space, false)).then(() => setInfo(false))}><Icon name="out" />Leave</button></Show>
          <Show when={isAdmin()}><a class="line" href="#/admin" onClick={() => setInfo(false)}><Icon name="shield" />Change rules in the admin panel</a></Show>
        </Dialog>
      </Show>
    </section>
  );
}

function PostBubble(p: { post: Post; first: boolean; last: boolean; menu: (x: number, y: number) => void; picked: boolean | null; onPick: () => void; onPhoto: (at: number) => void }) {
  const mine = () => p.post.senderId === state.me?.id;
  const isNew = fresh.delete(p.post.key);
  const total = () => (p.post.vote ? p.post.vote.yes + p.post.vote.no : 0);
  const Choice = (c: { yes: boolean; n: number }) => (
    <button type="button" aria-pressed={p.post.vote!.mine === c.yes} onClick={() => attempt(() => vote(p.post, c.yes))}><i ref={(el) => createEffect(() => { el.style.transform = `scaleX(${total() ? c.n / total() : 0})`; })} /><span>{c.yes ? 'Yes' : 'No'}</span><b>{c.n}</b></button>
  );
  return (
    <div class="message post" classList={{ mine: mine(), first: p.first, last: p.last, fresh: isNew, picked: p.picked === true, choosing: p.picked !== null }} onClick={() => p.picked !== null && p.onPick()} {...hold(p.menu)}>
      <Show when={p.first && !mine()}><span class="by"><Avatar id={p.post.author.id} name={p.post.author.displayName} photo={p.post.author.photo} /><b>{p.post.author.displayName}</b><Badge verified={p.post.author.verified} admin={p.post.author.admin} /></span></Show>
      <div class="bubble" classList={{ wide: p.post.photos.length > 0 || !!p.post.vote }}>
        <Show when={p.post.reply}>{(r) => <span class="quote"><b>{r().name}</b><span>{r().text || 'Photo'}</span></span>}</Show>
        <Photos post={p.post} onOpen={p.onPhoto} />
        <Linked text={p.post.text} />
        <Show when={p.post.vote}>{(v) => <span class="vote"><Choice yes n={v().yes} /><Choice yes={false} n={v().no} /></span>}</Show>
        <span class="meta"><Show when={p.post.pinned}><Icon name="pin" /></Show><Show when={state.stars[p.post.id]}><Icon name="star" /></Show><time>{p.post.pending ? 'Sending' : clockTime(p.post.at)}</time></span>
      </div>
      <button type="button" class="more" aria-label="Message options" onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); p.menu(r.left, r.bottom); }}><Icon name="more" /></button>
      <Reactions counts={p.post.reactions} mine={p.post.mine} onPick={(e) => attempt(() => reactTo(p.post, e))} />
    </div>
  );
}

function About(p: { post: Post; onClose: () => void }) {
  const [seen, setSeen] = createSignal<number | null>(null);
  if (isAdmin()) api('GET', `/api/posts/${p.post.id}/seen`).then((r) => setSeen(r.seen), () => {});
  return (
    <Dialog title="Message info" onClose={p.onClose}>
      <p>Posted by {p.post.author.displayName}, {longTime(p.post.at)}</p>
      <Show when={p.post.text}><p class="post-text"><Linked text={p.post.text} /></p></Show>
      <Show when={seen() !== null}><p>Seen by {seen()} {seen() === 1 ? 'person' : 'people'}.</p></Show>
    </Dialog>
  );
}
