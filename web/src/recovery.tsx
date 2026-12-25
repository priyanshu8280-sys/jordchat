import { createResource, createSignal, For, Match, Show, Switch } from 'solid-js';
import { api } from './api.ts';
import { askRecovery, backup, countWaiting, recover, refreshBackup } from './backup.ts';
import { copy } from './chat-view.tsx';
import { explain, notify, state } from './engine.ts';
import { longTime } from './format.ts';
import { Avatar, Badge, Dialog, Field, Form, Icon } from './ui.tsx';
import type { Entry, Packet } from './vault.ts';


/** What a member sees under Settings, Recover chats. */
export function RecoverChats(p: { onClose: () => void }) {
  const [reason, setReason] = createSignal(''), [code, setCode] = createSignal(''), [error, setError] = createSignal('');
  refreshBackup().catch(() => {});
  const status = () => backup.request?.status;
  return (
    <Dialog title="Recover chats" onClose={p.onClose}>
      <Show when={backup.vault} fallback={<p>Chat backup is not switched on yet, so there is nothing to recover.</p>}>
        <p class="dim">JordChat keeps a locked copy of your chats for {backup.keepDays} days, without photos. To get it back, ask here. An admin opens the copy to check it, then gives you a code.</p>
        <Switch>
          <Match when={status() === 'pending'}><p><b>Your request was sent {longTime(backup.request!.createdAt)}.</b> You will see a message here when an admin has decided.</p></Match>
          <Match when={status() === 'approved'}>
            <p><b>Approved.</b> Type the code the admin gave you.</p>
            <Form action="Recover my chats" disabled={code().replace(/[^a-zA-Z0-9]/g, '').length < 20} onSubmit={async () => {
              setError('');
              try { const n = await recover(code()); notify(n ? `${n} messages are back.` : 'Everything was already here.'); p.onClose(); } catch (e) { setError(e instanceof Error ? e.message : explain(e)); }
            }}><Field label="Code" name="recovery-code" autocomplete="off" autocapitalize="characters" spellcheck={false} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" value={code()} onInput={(e) => setCode(e.currentTarget.value)} error={error() || undefined} /></Form>
          </Match>
          <Match when={true}>
            <Show when={status() === 'refused'}><p class="bad">Your last request was refused. {backup.request!.note}</p></Show>
            <Show when={status() === 'done'}><p class="good">Your chats were recovered.</p></Show>
            <Form action="Ask for my chats" disabled={reason().trim().length < 3} onSubmit={() => askRecovery(reason())}><Field label="What happened?" name="reason" maxlength={300} placeholder="I reset my phone" value={reason()} onInput={(e) => setReason(e.currentTarget.value)} /></Form>
          </Match>
        </Switch>
      </Show>
    </Dialog>
  );
}

type Person = { id: string; username: string; displayName: string; memberId: string; createdAt: string; photo: string | null };
type Request = { id: string; reason: string; status: string; note: string; createdAt: string; decidedAt: string | null; decidedBy: string | null; user: Person; packets: number; messages: number };
let unlocked: CryptoKey | null = null; // only in memory, gone when the page closes

/** The Recovery section of the admin panel. */
export function RecoveryDesk() {
  const [vault, { refetch: again }] = createResource(() => api('GET', '/api/admin/vault').then((r) => r.vault as { id: string; lockedKey: any; createdAt: string } | null));
  const [list, { refetch }] = createResource(() => api('GET', '/api/admin/recoveries').then((r) => r.requests as Request[]));
  const [open, setOpen] = createSignal<Request | null>(null), [setup, setSetup] = createSignal(false);
  const owner = () => state.me?.role === 'owner';
  return (
    <>
      <Show when={!vault.loading && !vault()}>
        <div class="card pad"><h3>Set up chat backup</h3><p>Every private chat then gets a locked copy, so it can be recovered if someone clears it or loses their phone. The copies open only with one code that you keep. Users are told that this copy exists.</p>
          <Show when={owner()} fallback={<p class="dim">Only the owner can set this up.</p>}><button type="button" class="primary" onClick={() => setSetup(true)}>Make the backup code</button></Show></div>
      </Show>
      <Show when={vault()}>
        <p class="dim">Copies can be opened only while someone is asking for theirs. They see in their account activity that an admin opened it.</p>
        <div class="card"><For each={list()} fallback={<p class="hint">{list.loading ? 'Loading' : 'Nobody is asking for their chats.'}</p>}>{(r) => (
          <button type="button" class="line" disabled={r.status !== 'pending'} onClick={() => setOpen(r)}><Avatar id={r.user.id} name={r.user.displayName} photo={r.user.photo} />
            <span>{r.user.displayName}<small>{r.status === 'pending' ? r.reason : `${{ approved: 'Approved, code not used yet', refused: 'Refused', done: 'Recovered' }[r.status]}${r.decidedBy ? ` by ${r.decidedBy}` : ''}`}</small></span><small>{longTime(r.createdAt)}</small></button>
        )}</For></div>
        <Show when={owner()}><button type="button" class="line danger" onClick={() => setSetup(true)}><Icon name="key" /><span>I lost the backup code<small>Makes a new code. All copies made so far are erased.</small></span></button></Show>
      </Show>
      <Show when={setup()}><SetUp replace={!!vault()} onClose={() => { setSetup(false); again(); }} /></Show>
      <Show when={open()} keyed>{(r) => <Review request={r} lockedKey={vault()!.lockedKey} onClose={() => { setOpen(null); refetch(); countWaiting(); }} />}</Show>
    </>
  );
}

function SetUp(p: { replace: boolean; onClose: () => void }) {
  const [saved, setSaved] = createSignal(false);
  const [made] = createResource(async () => (await import('./vault.ts')).makeVault());
  return (
    <Dialog title="Your backup code" onClose={p.onClose}>
      <Show when={made()} fallback={<p class="dim">Making it</p>}>{(m) => (
        <>
          <p>This code opens chat copies. <b>JordChat does not keep it</b>, so write it on paper or in a password manager. Without it, no copy can ever be opened.</p>
          <Show when={p.replace}><p class="bad">All copies made with the old code will be erased.</p></Show>
          <p class="safety">{m().code}</p><button type="button" class="secondary" onClick={() => copy(m().code)}>Copy</button>
          <label class="check"><input type="checkbox" checked={saved()} onChange={(e) => setSaved(e.currentTarget.checked)} /> I saved this code somewhere safe</label>
          <Form action="Switch on chat backup" disabled={!saved()} onSubmit={async () => { await api('POST', '/api/admin/vault', { publicKey: m().publicKey, lockedKey: m().lockedKey, replace: p.replace }); unlocked = null; notify('Chat backup is on.'); p.onClose(); }} />
        </>
      )}</Show>
    </Dialog>
  );
}

const trade = /\b(uid|ids?|login|password|otp|twitter|facebook|gmail|sell(ing)?|buy(ing)?|price|deal|upi|paytm|gpay|phonepe|rs|inr)\b|₹/i;
type Chat = { id: string; name: string; username: string; role: string; verified: boolean; entries: Entry[] };
function Review(p: { request: Request; lockedKey: any; onClose: () => void }) {
  const [code, setCode] = createSignal(''), [error, setError] = createSignal('');
  const [chats, setChats] = createSignal<Chat[] | null>(null), [note, setNote] = createSignal(''), [given, setGiven] = createSignal('');
  let keys: Record<string, any> = {};
  const outside = (c: Chat) => c.role === 'member' && !c.verified;
  const open = async () => {
    const v = await import('./vault.ts');
    setError('');
    try { unlocked ??= await v.openVault(p.lockedKey, code()); } catch (e) { return void setError((e as Error).message); }
    const r = (await api('POST', `/api/admin/recoveries/${p.request.id}/open`)) as { userId: string; packets: Packet[]; chats: Omit<Chat, 'entries'>[] };
    const byChat = new Map<string, Map<string, Entry>>();
    keys = {};
    for (const packet of r.packets) {
      const raw = await v.packetKey(unlocked, packet);
      keys[packet.id] = raw;
      const all = byChat.get(packet.conversationId) ?? new Map<string, Entry>();
      byChat.set(packet.conversationId, all);
      for (const e of await v.openPacket(raw, r.userId, packet)) { const key = e.from + e.cid, old = all.get(key); all.set(key, e.deleted && old ? { ...old, deleted: true } : e); }
    }
    setChats(r.chats.map((c) => ({ ...c, entries: [...(byChat.get(c.id)?.values() ?? [])].sort((a, b) => a.seq - b.seq) })).sort((a, b) => Number(outside(b)) - Number(outside(a))));
  };
  const approve = async () => {
    const locked = await (await import('./vault.ts')).lockForPerson(keys);
    await api('POST', `/api/admin/recoveries/${p.request.id}/approve`, { salt: locked.salt, keys: locked.keys });
    setGiven(locked.code);
  };
  const u = p.request.user;
  return (
    <Dialog title="Chat recovery" onClose={p.onClose}>
      <div class="line"><Avatar id={u.id} name={u.displayName} photo={u.photo} /><span>{u.displayName}<small>@{u.username}, ID {u.memberId}, joined {longTime(u.createdAt)}</small></span></div>
      <p>"{p.request.reason}"</p>
      <Switch>
        <Match when={given()}><p><b>Approved.</b> Give this one-time code to {u.displayName}. It is shown only now.</p><p class="safety">{given()}</p><button type="button" class="secondary" onClick={() => copy(given())}>Copy</button></Match>
        <Match when={!chats()}>
          <Show when={p.request.packets} fallback={<p>There is no copy of this person's chats.</p>}>
            <Form action="Open and check" onSubmit={open}><Show when={!unlocked}><Field label="Your backup code" name="vault-code" autocomplete="off" autocapitalize="characters" spellcheck={false} required value={code()} onInput={(e) => setCode(e.currentTarget.value)} error={error() || undefined} /></Show></Form></Show>
        </Match>
        <Match when={chats()}>
          <For each={chats()}>{(c) => (
            <details class="review" open={outside(c)}><summary><b>{c.name}</b><Badge verified={c.verified} admin={c.role !== 'member'} /><small>{c.entries.length} messages</small></summary>
              <Show when={outside(c)}><p class="warn">Not an admin or trusted person. Messages that mention a deal are marked.</p></Show>
              <For each={c.entries}>{(e) => <p classList={{ mine: e.from === u.id, flag: outside(c) && trade.test(e.text) }}><small>{e.from === u.id ? u.displayName : c.name}, {longTime(e.at)}{e.deleted ? ', deleted' : ''}</small>{e.post ? `[Asked about: ${e.post.text || 'a photo'}] ` : ''}{e.text || (e.photo ? '[Photo]' : '')}</p>}</For></details>
          )}</For>
          <Form action="Approve and make the code" onSubmit={approve} />
          <Form action="Refuse" danger onSubmit={async () => { await api('POST', `/api/admin/recoveries/${p.request.id}/refuse`, { note: note() }); p.onClose(); }}><Field label="Reason, shown to them" name="note" maxlength={300} value={note()} onInput={(e) => setNote(e.currentTarget.value)} /></Form>
        </Match>
      </Switch>
    </Dialog>
  );
}
