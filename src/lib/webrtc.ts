import { supabase, env } from './supabase';

export async function iceServers(sessionId: string): Promise<RTCIceServer[]> {
  const stun = (env.stun || 'stun:stun.l.google.com:19302').split(',');
  const base: RTCIceServer[] = [{ urls: stun }];
  try {
    const { data } = await supabase.functions.invoke('turn-credentials', { body: { session_id: sessionId } });
    return base.concat(data?.iceServers ?? []);
  } catch { return base; } // STUN only: some networks will fail to connect
}

export type Signal = { kind: 'ready' } | { kind: 'sdp'; sdp: RTCSessionDescriptionInit } | { kind: 'ice'; ice: RTCIceCandidateInit };

/** Slot "a" makes the offer; slot "b" announces "ready" until the offer arrives. */
export function createPeer(o: {
  slot: 'a' | 'b'; stream: MediaStream; ice: RTCIceServer[];
  send: (s: Signal) => void; onRemote: (m: MediaStream) => void; onState: (s: RTCPeerConnectionState) => void;
}) {
  const pc = new RTCPeerConnection({ iceServers: o.ice });
  const pending: RTCIceCandidateInit[] = [];
  let timer: number | undefined;
  o.stream.getTracks().forEach((t) => pc.addTrack(t, o.stream));
  pc.ontrack = (e) => o.onRemote(e.streams[0]);
  pc.onicecandidate = (e) => e.candidate && o.send({ kind: 'ice', ice: e.candidate.toJSON() });
  pc.onconnectionstatechange = () => o.onState(pc.connectionState);
  const flush = async () => { for (const c of pending.splice(0)) await pc.addIceCandidate(c).catch(() => {}); };
  let queue = Promise.resolve();

  async function handle(s: Signal) {
    if (s.kind === 'ice') { pc.remoteDescription ? await pc.addIceCandidate(s.ice).catch(() => {}) : pending.push(s.ice); }
    else if (s.kind === 'ready' && o.slot === 'a') {
      if (!pc.localDescription) await pc.setLocalDescription(await pc.createOffer());
      if (!pc.remoteDescription) o.send({ kind: 'sdp', sdp: pc.localDescription!.toJSON() });
    } else if (s.kind === 'sdp') {
      if (s.sdp.type === 'offer' && o.slot === 'b') {
        clearInterval(timer);
        if (!pc.remoteDescription) { await pc.setRemoteDescription(s.sdp); await pc.setLocalDescription(await pc.createAnswer()); await flush(); }
        o.send({ kind: 'sdp', sdp: pc.localDescription!.toJSON() });
      } else if (s.sdp.type === 'answer' && pc.signalingState === 'have-local-offer') {
        await pc.setRemoteDescription(s.sdp); await flush();
      }
    }
  }
  return {
    start() { if (o.slot === 'b') { o.send({ kind: 'ready' }); timer = window.setInterval(() => o.send({ kind: 'ready' }), 1000); } },
    signal(s: Signal) { queue = queue.then(() => handle(s)).catch((e) => console.warn('signal', e)); },
    close() { clearInterval(timer); pc.onconnectionstatechange = null; pc.close(); },
  };
}
