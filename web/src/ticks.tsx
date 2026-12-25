import type { Chat, Status } from './store.ts';

/** Clock: not sent. One tick: sent. Two: delivered. Two in colour: read. */
export function Ticks(p: { status: Status; seq: number; chat: Chat }) {
  const stage = () => p.status === 'failed' ? 'Not sent' : p.status !== 'sent' ? 'Sending' : p.seq <= p.chat.peerReadSeq ? 'Read' : p.seq <= p.chat.peerDeliveredSeq ? 'Delivered' : 'Sent';
  const shape = () => ({ 'Not sent': 'M9 1.5v5M9 9.5v.1', Sending: 'M9 1a5 5 0 1 0 0 10A5 5 0 0 0 9 1M9 3.5V6l2 1', Sent: 'M3 6.5l3 3 7-8', Delivered: 'M1 6.5l3 3 7-8M7.5 8.5l1 1 7-8', Read: 'M1 6.5l3 3 7-8M7.5 8.5l1 1 7-8' })[stage()];
  return <svg classList={{ ticks: true, read: stage() === 'Read', bad: stage() === 'Not sent' }} viewBox="0 0 17 12" role="img" aria-label={stage()}><path d={shape()} /></svg>;
}
