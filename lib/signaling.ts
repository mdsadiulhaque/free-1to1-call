import type { RealtimeChannel } from "@supabase/supabase-js";
import { getSupabase, isSupabaseConfigured } from "./supabase";

export interface PeerInfo {
  peerId: string;
  name: string;
  isHost: boolean;
  joinedAt: number;
}

export type SignalType =
  | "offer"
  | "answer"
  | "ice"
  | "chat"
  | "bye"
  | "restart-request";

export interface SignalMessage {
  type: SignalType;
  from: string;
  to?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload?: any;
}

export interface SignalingTransport {
  readonly mode: "supabase" | "demo";
  join(
    onMessage: (msg: SignalMessage) => void,
    onPresence: (peers: PeerInfo[]) => void,
  ): Promise<void>;
  send(msg: Omit<SignalMessage, "from">): void;
  leave(): void;
}

/**
 * Pick the transport:
 * - Supabase Realtime Broadcast + Presence when Supabase env vars are set
 *   (real calls between two devices/networks).
 * - Local demo transport over BroadcastChannel otherwise, so two tabs in the
 *   same browser can complete a real WebRTC call with zero setup.
 */
export function createTransport(
  roomId: string,
  me: PeerInfo,
): SignalingTransport {
  if (isSupabaseConfigured) return new SupabaseTransport(roomId, me);
  return new DemoTransport(roomId, me);
}

/* ------------------------------------------------------------------ */
/* Supabase Realtime transport                                         */
/* ------------------------------------------------------------------ */

class SupabaseTransport implements SignalingTransport {
  readonly mode = "supabase" as const;
  private channel: RealtimeChannel | null = null;

  constructor(
    private roomId: string,
    private me: PeerInfo,
  ) {}

  async join(
    onMessage: (msg: SignalMessage) => void,
    onPresence: (peers: PeerInfo[]) => void,
  ): Promise<void> {
    const supabase = getSupabase();
    if (!supabase) throw new Error("Supabase is not configured");

    const channel = supabase.channel(`room:${this.roomId}`, {
      config: {
        broadcast: { self: false },
        presence: { key: this.me.peerId },
      },
    });
    this.channel = channel;

    channel.on("broadcast", { event: "signal" }, ({ payload }) => {
      const msg = payload as SignalMessage;
      if (msg.from === this.me.peerId) return;
      if (msg.to && msg.to !== this.me.peerId) return;
      onMessage(msg);
    });

    const emitPresence = () => {
      const state = channel.presenceState<PeerInfo>();
      const peers: PeerInfo[] = [];
      for (const key of Object.keys(state)) {
        const metas = state[key];
        if (metas && metas.length > 0) {
          const m = metas[0] as unknown as PeerInfo;
          peers.push({
            peerId: m.peerId ?? key,
            name: m.name ?? "অতিথি",
            isHost: Boolean(m.isHost),
            joinedAt: m.joinedAt ?? 0,
          });
        }
      }
      onPresence(peers);
    };

    channel.on("presence", { event: "sync" }, emitPresence);
    channel.on("presence", { event: "join" }, emitPresence);
    channel.on("presence", { event: "leave" }, emitPresence);

    await new Promise<void>((resolve, reject) => {
      channel.subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await channel.track({ ...this.me });
          emitPresence();
          resolve();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          reject(new Error(`Supabase Realtime: ${status}`));
        }
      });
    });
  }

  send(msg: Omit<SignalMessage, "from">): void {
    if (!this.channel) return;
    void this.channel.send({
      type: "broadcast",
      event: "signal",
      payload: { ...msg, from: this.me.peerId },
    });
  }

  leave(): void {
    if (this.channel) {
      void this.channel.untrack();
      void this.channel.unsubscribe();
      this.channel = null;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Local demo transport (BroadcastChannel, same browser only)          */
/* ------------------------------------------------------------------ */

type DemoEnvelope =
  | { kind: "signal"; msg: SignalMessage }
  | { kind: "ping"; from: string }
  | { kind: "presence"; peer: PeerInfo }
  | { kind: "leave"; peerId: string };

class DemoTransport implements SignalingTransport {
  readonly mode = "demo" as const;
  private bc: BroadcastChannel | null = null;
  private peers = new Map<string, { info: PeerInfo; lastSeen: number }>();
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;
  private onPresence: ((peers: PeerInfo[]) => void) | null = null;

  constructor(
    private roomId: string,
    private me: PeerInfo,
  ) {}

  private emitPresence() {
    if (!this.onPresence) return;
    const others = [...this.peers.values()].map((p) => p.info);
    this.onPresence([this.me, ...others]);
  }

  private post(env: DemoEnvelope) {
    this.bc?.postMessage(env);
  }

  async join(
    onMessage: (msg: SignalMessage) => void,
    onPresence: (peers: PeerInfo[]) => void,
  ): Promise<void> {
    this.onPresence = onPresence;
    const bc = new BroadcastChannel(`free-1to1-call:${this.roomId}`);
    this.bc = bc;

    bc.onmessage = (event: MessageEvent<DemoEnvelope>) => {
      const env = event.data;
      if (!env || typeof env !== "object") return;
      switch (env.kind) {
        case "signal": {
          const msg = env.msg;
          if (msg.from === this.me.peerId) return;
          if (msg.to && msg.to !== this.me.peerId) return;
          onMessage(msg);
          break;
        }
        case "ping": {
          if (env.from !== this.me.peerId) {
            this.post({ kind: "presence", peer: this.me });
          }
          break;
        }
        case "presence": {
          if (env.peer.peerId === this.me.peerId) return;
          const isNew = !this.peers.has(env.peer.peerId);
          this.peers.set(env.peer.peerId, {
            info: env.peer,
            lastSeen: Date.now(),
          });
          if (isNew) {
            // Answer so the newcomer learns about us immediately.
            this.post({ kind: "presence", peer: this.me });
          }
          this.emitPresence();
          break;
        }
        case "leave": {
          if (this.peers.delete(env.peerId)) this.emitPresence();
          break;
        }
      }
    };

    this.post({ kind: "ping", from: this.me.peerId });
    this.post({ kind: "presence", peer: this.me });
    this.emitPresence();

    this.heartbeat = setInterval(() => {
      this.post({ kind: "presence", peer: this.me });
    }, 2000);

    this.pruneTimer = setInterval(() => {
      const cutoff = Date.now() - 6000;
      let changed = false;
      for (const [id, p] of this.peers) {
        if (p.lastSeen < cutoff) {
          this.peers.delete(id);
          changed = true;
        }
      }
      if (changed) this.emitPresence();
    }, 2000);
  }

  send(msg: Omit<SignalMessage, "from">): void {
    this.post({
      kind: "signal",
      msg: { ...msg, from: this.me.peerId },
    });
  }

  leave(): void {
    this.post({ kind: "leave", peerId: this.me.peerId });
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.pruneTimer) clearInterval(this.pruneTimer);
    this.bc?.close();
    this.bc = null;
  }
}
