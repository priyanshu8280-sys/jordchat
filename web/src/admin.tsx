import { createEffect, createResource, createSignal, For, Match, on, Show, Switch } from 'solid-js';
import { api, ApiError } from './api.ts';
import { backup, countWaiting } from './backup.ts';
import { SpaceIcon } from './dialogs.tsx';
import { explain, notify, startChat, state } from './engine.ts';
import { longTime, shortTime } from './format.ts';
import { shrink } from './images.ts';
import { joinLink, QrCode, saveQr } from './qr.tsx';
import { RecoveryDesk } from './recovery.tsx';
import { spaces, type Space } from './spaces.ts';
import { Avatar, Dialog, Field, Form, Icon, IconButton, Badge } from './ui.tsx';

/** For admins only. The server checks every action again, whatever this page shows. */
export default function Admin(p: { find?: string; onBack: () => void }) {
  const [open, setOpen] = createSignal<boolean | null>(null);
  const [tab, setTab] = createSignal<'overview' | 'groups' | 'people' | 'recovery' | 'log'>(p.find ? 'people' : 'groups');
  createEffect(on(() => p.find, (id) => { if (id) setTab('people'); }));
  const [password, setPassword] = createSignal('');
  api('GET', '/api/admin/overview').then(() => setOpen(true), (e) => setOpen(e instanceof ApiError && e.code === 'locked' ? false : (notify(explain(e)), false)));
  return (
    <section class="chat-pane admin" aria-label="Admin panel">
      <header class="bar"><IconButton icon="back" label="Back" onClick={p.onBack} /><Icon name="shield" /><h1>Admin panel</h1></header>
      <div class="admin-body">
        <Show when={open() === false}>
          <div class="admin-lock"><p>Type your password to open the admin panel. It locks again after 30 minutes.</p>
            <Form action="Open" onSubmit={async () => { await api('POST', '/api/admin/unlock', { password: password() }); setPassword(''); setOpen(true); countWaiting(); }}>
              <Field label="Password" name="password" type="password" autocomplete="current-password" required autofocus value={password()} onInput={(e) => setPassword(e.currentTarget.value)} /></Form></div>
        </Show>
        <Show when={open()}>
          <div class="chips" role="group" aria-label="Admin sections"><For each={[['groups', 'Groups'], ['people', 'Members'], ['recovery', 'Recovery'], ['overview', 'Overview'], ['log', 'Log']] as const}>{([value, label]) => <button type="button" aria-pressed={tab() === value} onClick={() => setTab(value)}>{label}<Show when={value === 'recovery' && backup.waiting}><em>{backup.waiting}</em></Show></button>}</For></div>
          <Switch>
            <Match when={tab() === 'groups'}><Groups /></Match>
            <Match when={tab() === 'people'}><People find={p.find} /></Match>
            <Match when={tab() === 'recovery'}><RecoveryDesk /></Match>
            <Match when={tab() === 'overview'}><Overview /></Match>
            <Match when={tab() === 'log'}><Log /></Match>
          </Switch>
        </Show>
      </div>
    </section>
  );
}

function Groups() {
  const [edit, setEdit] = createSignal<Space | 'group' | 'channel' | null>(null);
  return (
    <>
      <p class="dim">Tap a group or channel to change its rules, or who receives "DM to admin".</p>
      <div class="card"><For each={spaces.list}>{(s) => (
        <button type="button" class="line" onClick={() => setEdit(s)}><SpaceIcon space={s} />
          <span>{s.name}<small>{s.kind === 'channel' ? 'Channel' : 'Group'}, {s.membersCanPost ? 'members can post' : 'only admins post'}, {s.contact ? `DMs go to @${s.contact.username}` : 'no DM button'}</small></span><Icon name="next" /></button>
      )}</For></div>
      <div class="pair"><button type="button" class="secondary" onClick={() => setEdit('group')}>New group</button><button type="button" class="secondary" onClick={() => setEdit('channel')}>New channel</button></div>
      <Show when={edit()} keyed>{(e) => <EditSpace space={typeof e === 'string' ? null : e} kind={typeof e === 'string' ? e : e.kind} onClose={() => setEdit(null)} />}</Show>
    </>
  );
}

function EditSpace(p: { space: Space | null; kind: 'group' | 'channel'; onClose: () => void }) {
  const s = p.space;
  const [name, setName] = createSignal(s?.name ?? ''), [about, setAbout] = createSignal(s?.description ?? ''), [contact, setContact] = createSignal(s?.contact?.username ?? ''), [dm, setDm] = createSignal(s?.dmText ?? 'Hi, I want to buy this ID. Is it available?');
  const [open, setOpen] = createSignal(s?.membersCanPost ?? false), [all, setAll] = createSignal(s?.everyoneJoins ?? true), [pinned, setPinned] = createSignal(s?.pinned ?? false), [position, setPosition] = createSignal(s?.position ?? 100);
  const [listed, setListed] = createSignal(s?.listed ?? false), [invite, setInvite] = createSignal(s?.invite ?? null);
  const [photo, setPhoto] = createSignal(s?.photo ?? null), [sure, setSure] = createSignal(false);
  let file!: HTMLInputElement;
  const [bans, { refetch }] = createResource(() => (s ? api('GET', `/api/admin/spaces/${s.id}/bans`).then((r) => r.bans as { id: string; username: string; displayName: string }[]) : []));
  const upload = async (f?: File) => { if (f) try { setPhoto((await api('POST', '/api/post-photos', await shrink(f, 320, 60_000))).id); } catch (e) { notify(e instanceof Error ? e.message : explain(e)); } };
  const Rule = (r: { label: string; note: string; on: boolean; set: (v: boolean) => void }) => <label class="line"><span>{r.label}<small>{r.note}</small></span><input type="checkbox" role="switch" checked={r.on} onChange={(e) => r.set(e.currentTarget.checked)} /></label>;
  const word = p.kind;
  return (
    <Dialog title={s ? s.name : `New ${word}`} onClose={p.onClose}>
      <Form action={s ? 'Save' : `Make ${word}`} onSubmit={async () => {
        const body = { name: name(), description: about(), contact: contact(), dmText: dm(), everyoneJoins: all(), pinned: pinned(), listed: listed(), position: position(), photo: photo(), ...(p.kind === 'group' && { membersCanPost: open() }) };
        await (s ? api('PATCH', '/api/admin/spaces/' + s.id, body) : api('POST', '/api/admin/spaces', { kind: p.kind, ...body }));
        notify('Saved.'); p.onClose();
      }}>
        <div class="photo"><SpaceIcon space={{ id: s?.id ?? 'new', name: name(), kind: p.kind, photo: photo() }} /><button type="button" class="secondary" onClick={() => file.click()}>{photo() ? 'Change picture' : 'Add picture'}</button><input ref={file} type="file" accept="image/*" hidden aria-label="Choose a picture" onChange={(e) => upload(e.currentTarget.files?.[0])} /></div>
        <Field label="Name" name="name" required maxlength={40} value={name()} onInput={(e) => setName(e.currentTarget.value)} />
        <Field label="About" name="about" maxlength={300} value={about()} onInput={(e) => setAbout(e.currentTarget.value)} />
        <Field label="DM to admin goes to" name="contact" autocapitalize="none" spellcheck={false} placeholder="username" maxlength={21} value={contact()} onInput={(e) => setContact(e.currentTarget.value)} hint="Leave empty for no DM button." />
        <Field label="Automatic message" name="dm" required maxlength={300} value={dm()} onInput={(e) => setDm(e.currentTarget.value)} hint="Sent to the admin together with the post." />
        <Show when={p.kind === 'group'}><Rule label="Members can post" note="Off means only admins post, like a channel" on={open()} set={setOpen} /></Show>
        <Rule label="Everyone is in it" note="New users join automatically and cannot leave" on={all()} set={setAll} />
        <Show when={!all()}><Rule label="Show in the list" note="Off means people can join only with the QR code" on={listed()} set={setListed} /></Show>
        <Rule label="Pin to the top" note="Shown above everyone's chats" on={pinned()} set={setPinned} />
        <Field label="Order" name="order" type="number" min="0" max="999" value={position()} onInput={(e) => setPosition(Math.round(Number(e.currentTarget.value)) || 0)} hint="Smaller numbers come first." />
      </Form>
      <Show when={invite()}>{(code) => (
        <><h4>QR code</h4><QrCode text={joinLink(code())} label={`QR code to join ${s!.name}`} /><p class="dim">Anyone who scans this can join. Share it only where you want people to see it.</p>
          <div class="pair"><button type="button" class="secondary" onClick={() => saveQr(joinLink(code()), s!.name, 'Scan to join on JordChat')}>Save picture</button><button type="button" class="secondary" onClick={() => api('POST', `/api/admin/spaces/${s!.id}/invite`).then((r) => { setInvite(r.invite); notify('New code made. The old one no longer works.'); }, (e) => notify(explain(e)))}>Make a new code</button></div></>
      )}</Show>
      <Show when={bans()?.length}><h4>Removed people</h4><For each={bans()}>{(b) => <div class="line"><span>{b.displayName}<small>@{b.username}</small></span><button type="button" class="text" onClick={() => api('DELETE', `/api/admin/spaces/${s!.id}/bans/${b.id}`).then(() => refetch(), (e) => notify(explain(e)))}>Let back in</button></div>}</For></Show>
      <Show when={s && state.me?.role === 'owner'}><Show when={sure()} fallback={<button type="button" class="line danger" onClick={() => setSure(true)}><Icon name="trash" />Remove this {word}</button>}>
        <p>Nobody will see {s!.name} or its posts anymore.</p><div class="pair"><button type="button" class="secondary" onClick={() => setSure(false)}>Cancel</button><button type="button" class="primary danger" onClick={() => api('DELETE', '/api/admin/spaces/' + s!.id).then(p.onClose, (e) => notify(explain(e)))}>Remove</button></div></Show></Show>
    </Dialog>
  );
}

type User = { id: string; username: string; memberId: string; bio: string; groups: string[]; chats: number; displayName: string; verified: boolean; status: string; role: string; photo: string | null; createdAt: string; lastSeenAt: string | null; online: boolean; devices: number };
function People(p: { find?: string }) {
  const [query, setQuery] = createSignal(p.find ?? '');
  const [picked, setPicked] = createSignal<User | null>(null);
  const [list, { refetch }] = createResource(query, (q) => api('GET', '/api/admin/users?q=' + encodeURIComponent(q)).then((r) => r.users as User[]));
  // A scanned personal code opens that person directly.
  createEffect(on(() => p.find, (id) => { if (id) setQuery(id); }));
  createEffect(on(() => list(), (all) => { if (p.find && query() === p.find && all?.length === 1) setPicked(all[0]!); }));
  let timer = 0;
  const change = async (u: User, body: object) => { try { await api('PATCH', '/api/admin/users/' + u.id, body); const all = await refetch(); setPicked((all ?? []).find((x) => x.id === u.id) ?? null); } catch (e) { notify(explain(e)); } };
  const owner = () => state.me?.role === 'owner';
  return (
    <>
      <label class="find"><Icon name="search" /><input type="search" placeholder="Name, username or member ID" aria-label="Find a member" value={query()} onInput={(e) => { const v = e.currentTarget.value; clearTimeout(timer); timer = window.setTimeout(() => setQuery(v), 250); }} /></label>
      <Show when={!list.error} fallback={<p class="bad">{explain(list.error)}</p>}>
        <div class="card"><For each={list.latest} fallback={<p class="hint">{list.loading ? 'Loading' : 'Nobody found.'}</p>}>{(u) => (
          <button type="button" class="line" onClick={() => setPicked(u)}><Avatar id={u.id} name={u.displayName} photo={u.photo} online={u.online} />
            <span><span class="row-line">{u.displayName}<Badge verified={u.verified} admin={u.role !== 'member'} /></span><small>@{u.username}{u.role !== 'member' ? `, ${u.role}` : ''}{u.status === 'suspended' ? ', suspended' : ''}</small></span><small>{shortTime(Date.parse(u.createdAt))}</small></button>
        )}</For></div>
      </Show>
      <Show when={picked()}>{(u) => (
        <Dialog title="Member" onClose={() => setPicked(null)}>
          <div class="profile"><Avatar id={u().id} name={u().displayName} photo={u().photo} /><h3>{u().displayName}<Badge verified={u().verified} admin={u().role !== 'member'} /></h3><p class="dim">@{u().username}</p><p class="member-id">ID {u().memberId.replace(/(.{4})/, '$1 ')}</p><Show when={u().bio}><p>{u().bio}</p></Show>
            <p class="dim">Joined {longTime(u().createdAt)}</p>
            <p class="dim">{u().online ? 'Online now' : u().lastSeenAt ? 'Last seen ' + longTime(u().lastSeenAt!) : 'Not seen yet'}, {u().devices} {u().devices === 1 ? 'device' : 'devices'}, {u().chats} {u().chats === 1 ? 'chat' : 'chats'}</p><p class="dim">In {u().groups.join(', ') || 'no groups'}</p></div>
          <Show when={u().id !== state.me?.id && u().status === 'active'}><button type="button" class="secondary" onClick={() => startChat(u()).then((id) => { location.hash = '/chat/' + id; }, (e) => notify(explain(e)))}>Message</button></Show>
          <Show when={u().role !== 'owner' && u().id !== state.me?.id} fallback={<p class="dim">This account cannot be changed here.</p>}>
            <Show when={owner()}>
              <button type="button" class="line" onClick={() => change(u(), { role: u().role === 'admin' ? 'member' : 'admin' })}><Icon name="shield" /><span>{u().role === 'admin' ? 'Take away admin' : 'Make admin'}<small>Admins can post, pin, delete and change groups</small></span></button>
              <Show when={u().role === 'member'}><button type="button" class="line" onClick={() => change(u(), { verified: !u().verified })}><Icon name="check" /><span>{u().verified ? 'Take away the blue tick' : 'Give the blue tick'}<small>Shows as "Trusted by JordChat". Members can message them.</small></span></button></Show>
            </Show>
            <button type="button" class="line" classList={{ danger: u().status === 'active' }} onClick={() => change(u(), { status: u().status === 'active' ? 'suspended' : 'active' })}><Icon name="stop" /><span>{u().status === 'active' ? 'Suspend account' : 'Restore account'}<small>{u().status === 'active' ? 'Logs them out everywhere at once' : 'They can log in again'}</small></span></button>
            <Show when={u().role === 'member'}><h4>Remove from a group</h4><For each={spaces.list}>{(s) => <button type="button" class="line danger" onClick={() => api('PUT', `/api/admin/spaces/${s.id}/bans/${u().id}`).then(() => notify(`Removed from ${s.name}. They cannot rejoin until you let them back in.`), (e) => notify(explain(e)))}><Icon name="out" />{s.name}</button>}</For></Show>
          </Show>
        </Dialog>
      )}</Show>
    </>
  );
}

function Overview() {
  const [data] = createResource(() => api('GET', '/api/admin/overview') as Promise<Record<string, number>>);
  const names: [string, string][] = [['users', 'People'], ['online', 'Online now'], ['newToday', 'New today'], ['newWeek', 'New this week'], ['activeWeek', 'Active this week'], ['posts', 'Posts'], ['suspended', 'Suspended'], ['failedLogins', 'Wrong passwords today'], ['storageMb', 'Storage used, MB']];
  const [rules, { refetch }] = createResource(() => api('GET', '/api/admin/settings').then((r) => r.settings as { memberChats: boolean }));
  return <><Show when={rules()}>{(r) => <div class="card"><label class="line"><span>Members can message each other<small>Off means they reach only admins and trusted people</small></span><input type="checkbox" role="switch" disabled={state.me?.role !== 'owner'} checked={r().memberChats} onChange={(e) => api('PATCH', '/api/admin/settings', { memberChats: e.currentTarget.checked }).then(refetch, (x) => { notify(explain(x)); refetch(); })} /></label></div>}</Show>
    <Show when={data()} fallback={<p class="dim">{data.error ? explain(data.error) : 'Loading'}</p>}>{(d) => <dl class="numbers"><For each={names}>{([key, label]) => <div><dd>{d()[key]}</dd><dt>{label}</dt></div>}</For></dl>}</Show></>;
}

function Log() {
  const [data] = createResource(() => api('GET', '/api/admin/log').then((r) => r.log as { id: number; action: string; target: string; admin: string; createdAt: string }[]));
  return <div class="card"><For each={data()} fallback={<p class="hint">{data.error ? explain(data.error) : data.loading ? 'Loading' : 'Nothing yet.'}</p>}>{(l) => <div class="line"><span>{l.admin ?? 'Someone'} {l.action} {l.target}<small>{longTime(l.createdAt)}</small></span></div>}</For></div>;
}
