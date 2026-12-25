import { createResource, createSignal, For, Match, Show, Switch, type JSX } from 'solid-js';
import { api } from './api.ts';
import { explain, logOut, notify, setMe, state, updateMe } from './engine.ts';
import { backup } from './backup.ts';
import { MyCode, SetUp, Starred } from './dialogs.tsx';
import { longTime } from './format.ts';
import { PhotoPicker } from './photo.tsx';
import { RecoverChats } from './recovery.tsx';
import { isAdmin } from './spaces.ts';
import { applyTheme, theme, type Theme } from './theme.ts';
import { Avatar, Dialog, Field, Form, Icon, Logo, Name, RecoveryCodes, Badge, type IconName } from './ui.tsx';

type Panel = 'profile' | 'theme' | 'devices' | 'password' | 'codes' | 'activity' | 'logout' | 'starred' | 'code' | 'recover' | 'setup';
export function Settings() {
  const [panel, setPanel] = createSignal<Panel | null>(null);
  const close = () => setPanel(null);
  const [setup] = createResource(() => api('GET', '/api/setup').then((r) => r.available as boolean, () => false));
  const Line = (p: { icon: IconName; to: Panel; children: JSX.Element; note?: string; danger?: boolean }) => (
    <button type="button" class="line" classList={{ danger: p.danger }} onClick={() => setPanel(p.to)}><Icon name={p.icon} /><span>{p.children}<Show when={p.note}><small>{p.note}</small></Show></span><Icon name="next" /></button>
  );
  const presence = async (on: boolean) => { try { await updateMe({ showPresence: on }); } catch (e) { notify(explain(e)); } };
  return (
    <section class="list-pane" aria-label="Settings">
      <header class="bar"><Logo /><Name /></header>
      <Show when={state.me}>{(me) => (
        <div class="rows settings">
          <div class="profile">
            <button type="button" class="edit" aria-label="Edit your photo and profile" onClick={() => setPanel('profile')}><Avatar id={me().id} name={me().displayName} photo={me().photo} /><i><Icon name="pencil" /></i></button>
            <h1>{me().displayName}<Badge verified={me().verified} admin={me().role !== 'member'} /></h1><p class="dim">@{me().username}</p><Show when={me().bio}><p>{me().bio}</p></Show>
          </div>
          <Show when={setup.latest}><div class="card"><Line icon="key" to="setup" note="Become the owner, or erase old data">Set up JordChat</Line></div></Show>
          <Show when={isAdmin()}><div class="card"><a class="line" href="#/admin"><Icon name="shield" /><span>Admin panel<small>Groups, rules, people and activity</small></span><Icon name="next" /></a></div></Show>
 <div class="card"><Line icon="qr" to="code" note={'ID ' + me().memberId.replace(/(.{4})/, '$1 ')}>My QR code</Line><Line icon="restore" to="recover" note="After clearing a chat or resetting your phone">Recover chats</Line></div>
          <div class="card"><Line icon="star" to="starred" note="Messages and IDs you saved">Starred</Line></div>
          <h2 class="group">Appearance and privacy</h2>
          <div class="card">
            <Line icon="sun" to="theme" note={{ system: 'Same as this device', light: 'Light', dark: 'Dark' }[theme()]}>Theme</Line>
            <label class="line"><Icon name="eye" /><span>Show when I am online<small>Includes last seen</small></span><input type="checkbox" role="switch" checked={me().showPresence} onChange={(e) => presence(e.currentTarget.checked)} /></label>
          </div>
          <h2 class="group">Security</h2>
          <div class="card">
            <Line icon="device" to="devices" note="See and log out your devices">Devices</Line>
            <Line icon="lock" to="password">Change password</Line>
            <Line icon="key" to="codes" note={`${me().recoveryCodesLeft} of 10 left`}>Recovery codes</Line>
            <Line icon="list" to="activity" note="Logins and changes">Account activity</Line>
          </div>
          <div class="card"><Line icon="out" to="logout" danger>Log out</Line></div>
        </div>
      )}</Show>
      <Switch>
        <Match when={panel() === 'profile'}><Profile onClose={close} /></Match>
        <Match when={panel() === 'theme'}><Dialog title="Theme" onClose={close}><For each={[['system', 'Same as this device'], ['light', 'Light'], ['dark', 'Dark']] as [Theme, string][]}>{([value, label]) => <label class="line"><span>{label}</span><input type="radio" name="theme" checked={theme() === value} onChange={() => applyTheme(value)} /></label>}</For></Dialog></Match>
        <Match when={panel() === 'devices'}><Devices onClose={close} /></Match>
        <Match when={panel() === 'password'}><Password onClose={close} /></Match>
        <Match when={panel() === 'codes'}><Codes onClose={close} /></Match>
        <Match when={panel() === 'activity'}><Activity onClose={close} /></Match>
        <Match when={panel() === 'setup'}><SetUp onClose={close} /></Match>
        <Match when={panel() === 'code'}><MyCode onClose={close} /></Match>
        <Match when={panel() === 'recover'}><RecoverChats onClose={close} /></Match>
        <Match when={panel() === 'starred'}><Starred onClose={close} /></Match>
        <Match when={panel() === 'logout'}><LogOut onClose={close} /></Match>
      </Switch>
    </section>
  );
}

function Profile(p: { onClose: () => void }) {
  const [name, setName] = createSignal(state.me!.displayName), [bio, setBio] = createSignal(state.me!.bio);
  return (
    <Dialog title="Your profile" onClose={p.onClose}>
      <PhotoPicker />
      <Form action="Save" onSubmit={async () => { await updateMe({ displayName: name(), bio: bio() }); p.onClose(); }}>
        <Field label="Name" name="name" required maxlength={40} value={name()} onInput={(e) => setName(e.currentTarget.value)} />
        <Field label="About" name="bio" maxlength={160} value={bio()} onInput={(e) => setBio(e.currentTarget.value)} hint={`${160 - bio().length} characters left`} />
      </Form>
    </Dialog>
  );
}

function deviceName(agent: string) {
  const system = /iPhone|iPad/.test(agent) ? 'iPhone or iPad' : /Android/.test(agent) ? 'Android' : /Windows/.test(agent) ? 'Windows' : /Mac OS/.test(agent) ? 'Mac' : /Linux/.test(agent) ? 'Linux' : 'Unknown device';
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' : /SamsungBrowser/.test(agent) ? 'Samsung Internet' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : 'Browser';
  return `${browser} on ${system}`;
}
type Session = { id: string; userAgent: string; ip: string; lastUsedAt: string; current: boolean };
function Devices(p: { onClose: () => void }) {
  const [list, { refetch }] = createResource(() => api('GET', '/api/sessions').then((r) => r.sessions as Session[]));
  const act = async (work: Promise<unknown>) => { try { await work; } catch (e) { notify(explain(e)); } refetch(); };
  return (
    <Dialog title="Devices" onClose={p.onClose}>
      <Show when={!list.error} fallback={<p class="bad">{explain(list.error)}</p>}>
        <For each={list.latest}>{(s) => (
          <div class="line"><Icon name="device" /><span>{deviceName(s.userAgent)}<small>{s.current ? 'This device' : `Last used ${longTime(s.lastUsedAt)}`} · {s.ip}</small></span>
            <Show when={!s.current}><button type="button" class="text danger" onClick={() => act(api('DELETE', '/api/sessions/' + s.id))}>Log out</button></Show></div>
        )}</For>
        <Show when={(list.latest?.length ?? 0) > 1}><button type="button" class="secondary danger" onClick={() => act(api('POST', '/api/auth/logout', { scope: 'others' }))}>Log out all other devices</button></Show>
      </Show>
    </Dialog>
  );
}

function Password(p: { onClose: () => void }) {
  const [old, setOld] = createSignal(''), [next, setNext] = createSignal('');
  return (
    <Dialog title="Change password" onClose={p.onClose}>
      <p class="dim">Your other devices will be logged out.</p>
      <Form action="Change password" onSubmit={async () => { await api('POST', '/api/me/password', { password: old(), newPassword: next() }); notify('Password changed.'); p.onClose(); }}>
        <Field label="Current password" name="password" type="password" autocomplete="current-password" required value={old()} onInput={(e) => setOld(e.currentTarget.value)} />
        <Field label="New password" name="new-password" type="password" autocomplete="new-password" required minlength={10} value={next()} onInput={(e) => setNext(e.currentTarget.value)} hint="At least 10 characters." />
      </Form>
    </Dialog>
  );
}

function Codes(p: { onClose: () => void }) {
  const [password, setPassword] = createSignal(''), [codes, setCodes] = createSignal<string[] | null>(null);
  return (
    <Dialog title="Recovery codes" onClose={p.onClose}>
      <Show when={!codes()} fallback={<RecoveryCodes codes={codes()!} username={state.me!.username} onDone={p.onClose} />}>
        <p class="dim">You have {state.me!.recoveryCodesLeft} unused codes. Making new ones cancels all the old ones.</p>
        <Form action="Make new codes" onSubmit={async () => { setCodes((await api('POST', '/api/me/recovery-codes', { password: password() })).recoveryCodes); setMe({ recoveryCodesLeft: 10 }); }}>
          <Field label="Password" name="password" type="password" autocomplete="current-password" required value={password()} onInput={(e) => setPassword(e.currentTarget.value)} />
        </Form>
      </Show>
    </Dialog>
  );
}

const eventNames: Record<string, string> = {
  registered: 'Account created', login: 'Logged in', login_failed: 'Wrong password entered', recovered: 'Password reset with a recovery code', password_changed: 'Password changed', recovery_codes_replaced: 'New recovery codes made',
  device_logged_out: 'A device was logged out', logout_this: 'Logged out', logout_others: 'Other devices logged out', logout_all: 'Logged out everywhere', refresh_token_reused: 'A copied login was blocked', recovery_asked: 'You asked to recover your chats', backup_opened: 'An admin opened your chat backup to check your request', chats_recovered: 'Chats recovered', admin_unlock_failed: 'Wrong password for the admin panel', admin_owner: 'Made the owner', admin_verify: 'Given the blue tick', admin_unverify: 'Verification removed', admin_restore: 'Account restored', admin_suspend: 'Account suspended', admin_name: 'Name changed by the owner', login_refused_suspended: 'Login refused while suspended',
};
function Activity(p: { onClose: () => void }) {
  const [list] = createResource(() => api('GET', '/api/me/security-events').then((r) => r.events as { id: number; type: string; ip: string; userAgent: string; createdAt: string }[]));
  return (
    <Dialog title="Account activity" onClose={p.onClose}>
      <p class="dim">If you do not recognise something, change your password.</p>
      <Show when={!list.error} fallback={<p class="bad">{explain(list.error)}</p>}>
        <For each={list()}>{(e) => <div class="line"><span>{eventNames[e.type] ?? e.type}<small>{longTime(e.createdAt)}{e.userAgent && ` · ${deviceName(e.userAgent)}`}{e.ip && ` · ${e.ip}`}</small></span></div>}</For>
      </Show>
    </Dialog>
  );
}

function LogOut(p: { onClose: () => void }) {
  const [everywhere, setEverywhere] = createSignal(false);
  return (
    <Dialog title="Log out" onClose={p.onClose}>
      <p><b>Your messages will be erased from this device.</b> {backup.vault ? 'To get them back later, ask under Recover chats.' : 'They are encrypted for this device only, so logging in again will not bring them back.'}</p>
      <Form action="Log out" danger onSubmit={() => logOut(everywhere() ? 'all' : 'this')}>
        <label class="check"><input type="checkbox" checked={everywhere()} onChange={(e) => setEverywhere(e.currentTarget.checked)} /> Log out of all my devices</label>
      </Form>
    </Dialog>
  );
}
