"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  createTransport,
  type PeerInfo,
  type SignalMessage,
  type SignalingTransport,
} from "@/lib/signaling";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";
import { buildShareLink, ROOM_TTL_MS } from "@/lib/room";

interface Props {
  roomId: string;
  expiresAt: number | null;
  isHost: boolean;
}

type Phase = "lobby" | "joining" | "in-call" | "full" | "expired" | "ended" | "error";

interface ChatMsg {
  id: string;
  name: string;
  text: string;
  ts: number;
  mine?: boolean;
}

const FALLBACK_ICE: RTCIceServer[] = [
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.l.google.com:19302" },
];

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export default function CallRoom({ roomId, expiresAt, isHost }: Props) {
  const [phase, setPhase] = useState<Phase>("lobby");
  const [name, setName] = useState("");
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [audioOnly, setAudioOnly] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [connState, setConnState] = useState<string>("new");
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [remoteName, setRemoteName] = useState("");
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [notice, setNotice] = useState("");
  const [errorText, setErrorText] = useState("");
  const [copied, setCopied] = useState(false);
  const [effectiveExpiry, setEffectiveExpiry] = useState<number | null>(expiresAt);
  const [now, setNow] = useState(Date.now());

  const myPeerIdRef = useRef<string>("");
  if (!myPeerIdRef.current) {
    myPeerIdRef.current =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
  const myNameRef = useRef("");
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const transportRef = useRef<SignalingTransport | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const remotePeerRef = useRef<PeerInfo | null>(null);
  const peersRef = useRef<PeerInfo[]>([]);
  const iceServersRef = useRef<RTCIceServer[]>(FALLBACK_ICE);
  const iceQueueRef = useRef<RTCIceCandidateInit[]>([]);
  const makingOfferRef = useRef(false);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chatIdsRef = useRef<Set<string>>(new Set());
  const phaseRef = useRef<Phase>("lobby");
  phaseRef.current = phase;
  const mediaPromiseRef = useRef<Promise<MediaStream | null> | null>(null);

  const lobbyVideoRef = useRef<HTMLVideoElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const chatBoxRef = useRef<HTMLDivElement | null>(null);

  const expired = effectiveExpiry !== null && effectiveExpiry < now && phase === "lobby";

  /* ---------------- expiry lookup (join by bare code) ---------------- */
  useEffect(() => {
    if (expiresAt !== null) return;
    const supabase = getSupabase();
    if (!supabase) return;
    supabase
      .from("rooms")
      .select("expires_at")
      .eq("id", roomId)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.expires_at) {
          setEffectiveExpiry(new Date(data.expires_at).getTime());
        }
      });
  }, [expiresAt, roomId]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  /* ---------------- local media ---------------- */
  const acquireMedia = useCallback(async (): Promise<MediaStream | null> => {
    if (localStreamRef.current) return localStreamRef.current;
    if (mediaPromiseRef.current) return mediaPromiseRef.current;

    const promise = (async (): Promise<MediaStream | null> => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setNotice(
          "এই browser-এ camera/mic ব্যবহার করা যাচ্ছে না। তুমি শুধু শুনতে/দেখতে পারবে (listen-only)।",
        );
        setMicOn(false);
        setCamOn(false);
        return null;
      }
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
      };
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } },
        });
        localStreamRef.current = stream;
        setLocalStream(stream);
        return stream;
      } catch {
        // Camera denied/unavailable: try audio-only.
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: audioConstraints,
            video: false,
          });
          localStreamRef.current = stream;
          setLocalStream(stream);
          setCamOn(false);
          setNotice(
            "Camera পাওয়া যায়নি বা permission দেওয়া হয়নি — অডিও দিয়েই কলে যোগ দিতে পারবে।",
          );
          return stream;
        } catch {
          setMicOn(false);
          setCamOn(false);
          setNotice(
            "Camera/mic-এর permission পাওয়া যায়নি — তুমি শুধু শুনতে/দেখতে পারবে (listen-only)। চাইলে browser settings থেকে permission দিয়ে page reload করো।",
          );
          return null;
        }
      }
    })();

    mediaPromiseRef.current = promise;
    return promise;
  }, []);

  useEffect(() => {
    void acquireMedia();
  }, [acquireMedia]);

  useEffect(() => {
    if (lobbyVideoRef.current) lobbyVideoRef.current.srcObject = localStream;
    if (localVideoRef.current) localVideoRef.current.srcObject = localStream;
  }, [localStream, phase]);

  useEffect(() => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
  }, [remoteStream, phase]);

  useEffect(() => {
    const box = chatBoxRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [chat]);

  /* ---------------- helpers ---------------- */
  const amInitiator = useCallback((remote: PeerInfo): boolean => {
    if (isHost !== remote.isHost) return isHost;
    return myPeerIdRef.current < remote.peerId;
  }, [isHost]);

  const sendSignal = useCallback((msg: Omit<SignalMessage, "from">) => {
    transportRef.current?.send(msg);
  }, []);

  const addChat = useCallback((msg: ChatMsg) => {
    if (chatIdsRef.current.has(msg.id)) return;
    chatIdsRef.current.add(msg.id);
    setChat((prev) => [...prev, msg]);
  }, []);

  const setupDataChannel = useCallback(
    (dc: RTCDataChannel) => {
      dcRef.current = dc;
      dc.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data));
          if (data.kind === "chat") {
            addChat({
              id: data.id,
              name: data.name,
              text: data.text,
              ts: data.ts,
              mine: false,
            });
          }
        } catch {
          // ignore malformed data-channel messages
        }
      };
    },
    [addChat],
  );

  const applyBitrates = useCallback(async (pc: RTCPeerConnection) => {
    for (const sender of pc.getSenders()) {
      if (!sender.track) continue;
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate =
          sender.track.kind === "video" ? 600_000 : 40_000;
        await sender.setParameters(params);
      } catch {
        // bitrate caps are best-effort
      }
    }
  }, []);

  const makeOffer = useCallback(
    async (iceRestart = false) => {
      const pc = pcRef.current;
      const remote = remotePeerRef.current;
      if (!pc || !remote) return;
      if (pc.signalingState !== "stable") return;
      try {
        makingOfferRef.current = true;
        if (amInitiator(remote) && (!dcRef.current || dcRef.current.readyState === "closed")) {
          setupDataChannel(pc.createDataChannel("chat"));
        }
        const offer = await pc.createOffer({ iceRestart });
        await pc.setLocalDescription(offer);
        sendSignal({
          type: "offer",
          to: remote.peerId,
          payload: pc.localDescription,
        });
      } catch (err) {
        console.error("makeOffer failed", err);
      } finally {
        makingOfferRef.current = false;
      }
    },
    [amInitiator, sendSignal, setupDataChannel],
  );

  const scheduleRestart = useCallback(() => {
    if (restartTimerRef.current) return;
    restartTimerRef.current = setTimeout(() => {
      restartTimerRef.current = null;
      const pc = pcRef.current;
      const remote = remotePeerRef.current;
      if (!pc || !remote || phaseRef.current !== "in-call") return;
      if (pc.connectionState === "connected") return;
      if (amInitiator(remote)) {
        void makeOffer(true);
      } else {
        sendSignal({ type: "restart-request", to: remote.peerId });
      }
    }, 3000);
  }, [amInitiator, makeOffer, sendSignal]);

  const createPeerConnection = useCallback(() => {
    if (pcRef.current) {
      pcRef.current.close();
    }
    dcRef.current = null;
    iceQueueRef.current = [];

    const pc = new RTCPeerConnection({
      iceServers: iceServersRef.current,
      iceCandidatePoolSize: 4,
    });
    pcRef.current = pc;

    const stream = localStreamRef.current;
    const hasAudio = stream?.getAudioTracks().length;
    const hasVideo = stream?.getVideoTracks().length;
    if (stream) {
      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }
    }
    if (!hasAudio) pc.addTransceiver("audio", { direction: "recvonly" });
    if (!hasVideo) pc.addTransceiver("video", { direction: "recvonly" });
    void applyBitrates(pc);

    pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        setRemoteStream(event.streams[0]);
      } else {
        setRemoteStream((prev) => {
          const next = prev ? new MediaStream(prev.getTracks()) : new MediaStream();
          next.addTrack(event.track);
          return next;
        });
      }
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && remotePeerRef.current) {
        sendSignal({
          type: "ice",
          to: remotePeerRef.current.peerId,
          payload: event.candidate.toJSON(),
        });
      }
    };

    pc.ondatachannel = (event) => setupDataChannel(event.channel);

    pc.onnegotiationneeded = () => {
      if (remotePeerRef.current && pc.signalingState === "stable") {
        void makeOffer();
      }
    };

    pc.onconnectionstatechange = () => {
      setConnState(pc.connectionState);
      if (pc.connectionState === "connected") {
        setNotice("");
        void applyBitrates(pc);
      }
      if (
        pc.connectionState === "disconnected" ||
        pc.connectionState === "failed"
      ) {
        setNotice("সংযোগে সমস্যা হচ্ছে — আবার সংযোগের চেষ্টা চলছে…");
        scheduleRestart();
      }
    };
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === "failed") scheduleRestart();
    };

    return pc;
  }, [applyBitrates, makeOffer, scheduleRestart, sendSignal, setupDataChannel]);

  const handlePeerLeft = useCallback(() => {
    remotePeerRef.current = null;
    setRemoteName("");
    setRemoteStream(null);
    setConnState("new");
    setNotice("অন্য জন কল থেকে বেরিয়ে গেছে। নতুন কেউ একই link দিয়ে যোগ দিতে পারবে।");
    if (phaseRef.current === "in-call") {
      createPeerConnection();
    }
  }, [createPeerConnection]);

  /* ---------------- signaling handlers ---------------- */
  const handlePresence = useCallback(
    (list: PeerInfo[]) => {
      peersRef.current = list;
      setPeers(list);
      const others = list
        .filter((p) => p.peerId !== myPeerIdRef.current)
        .sort((a, b) =>
          a.isHost === b.isHost
            ? a.joinedAt - b.joinedAt
            : a.isHost
              ? -1
              : 1,
        );

      if (remotePeerRef.current) {
        const stillHere = others.some(
          (p) => p.peerId === remotePeerRef.current?.peerId,
        );
        if (!stillHere && phaseRef.current === "in-call") {
          handlePeerLeft();
        }
        return;
      }

      if (others.length >= 1 && phaseRef.current !== "ended") {
        const remote = others[0];
        remotePeerRef.current = remote;
        setRemoteName(remote.name);
        // Initiator starts the offer once the peer connection exists.
        if (pcRef.current && amInitiator(remote)) {
          void makeOffer();
        }
      }
    },
    [amInitiator, handlePeerLeft, makeOffer],
  );

  const handleSignal = useCallback(
    async (msg: SignalMessage) => {
      const pc = pcRef.current;
      if (!pc) return;

      // Only talk to the established remote peer (ignores a third joiner).
      if (remotePeerRef.current && msg.from !== remotePeerRef.current.peerId) {
        return;
      }

      try {
        switch (msg.type) {
          case "offer": {
            if (!remotePeerRef.current) {
              remotePeerRef.current = {
                peerId: msg.from,
                name: "অতিথি",
                isHost: !isHost,
                joinedAt: Date.now(),
              };
            }
            const remote = remotePeerRef.current;
            const collision =
              makingOfferRef.current || pc.signalingState !== "stable";
            if (collision && amInitiator(remote)) {
              // Impolite peer: ignore the colliding offer (glare avoidance).
              return;
            }
            if (collision) {
              // Polite peer: roll back our own offer, accept theirs.
              await pc.setLocalDescription({
                type: "rollback",
              } as RTCSessionDescriptionInit);
            }
            await pc.setRemoteDescription(
              new RTCSessionDescription(msg.payload),
            );
            for (const candidate of iceQueueRef.current) {
              await pc.addIceCandidate(candidate).catch(() => undefined);
            }
            iceQueueRef.current = [];
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            sendSignal({
              type: "answer",
              to: remote.peerId,
              payload: pc.localDescription,
            });
            break;
          }
          case "answer": {
            if (pc.signalingState === "have-local-offer") {
              await pc.setRemoteDescription(
                new RTCSessionDescription(msg.payload),
              );
              for (const candidate of iceQueueRef.current) {
                await pc.addIceCandidate(candidate).catch(() => undefined);
              }
              iceQueueRef.current = [];
            }
            break;
          }
          case "ice": {
            const candidate = msg.payload as RTCIceCandidateInit;
            if (pc.remoteDescription) {
              await pc.addIceCandidate(candidate).catch(() => undefined);
            } else {
              iceQueueRef.current.push(candidate);
            }
            break;
          }
          case "chat": {
            const data = msg.payload as ChatMsg;
            addChat({ ...data, mine: false });
            break;
          }
          case "restart-request": {
            if (remotePeerRef.current && amInitiator(remotePeerRef.current)) {
              void makeOffer(true);
            }
            break;
          }
          case "bye": {
            handlePeerLeft();
            break;
          }
        }
      } catch (err) {
        console.error("signal handling failed", err);
      }
    },
    [addChat, amInitiator, handlePeerLeft, isHost, makeOffer, sendSignal],
  );

  /* ---------------- join / leave ---------------- */
  async function joinCall() {
    if (effectiveExpiry !== null && effectiveExpiry < Date.now()) {
      setPhase("expired");
      return;
    }
    setPhase("joining");
    setErrorText("");
    const displayName = name.trim() || (isHost ? "হোস্ট" : "অতিথি");
    myNameRef.current = displayName;

    try {
      await acquireMedia();

      // ICE servers (STUN always; TURN credentials if configured server-side)
      try {
        const res = await fetch("/api/turn-credentials", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as { iceServers?: RTCIceServer[] };
          if (data.iceServers?.length) iceServersRef.current = data.iceServers;
        }
      } catch {
        iceServersRef.current = FALLBACK_ICE;
      }

      createPeerConnection();

      const me: PeerInfo = {
        peerId: myPeerIdRef.current,
        name: displayName,
        isHost,
        joinedAt: Date.now(),
      };
      const transport = createTransport(roomId, me);
      transportRef.current = transport;
      await transport.join(
        (msg) => void handleSignal(msg),
        handlePresence,
      );

      // Let presence settle, then enforce the 2-person cap.
      await sleep(1000);
      const others = peersRef.current.filter(
        (p) => p.peerId !== myPeerIdRef.current,
      );
      if (others.length >= 2) {
        transport.leave();
        transportRef.current = null;
        pcRef.current?.close();
        pcRef.current = null;
        remotePeerRef.current = null;
        setPhase("full");
        return;
      }

      setPhase("in-call");
      const remote = remotePeerRef.current;
      if (remote && amInitiator(remote)) {
        void makeOffer();
      }
    } catch (err) {
      console.error(err);
      setErrorText(
        "কলে যোগ দেওয়া যায়নি। Internet connection ঠিক আছে কি না দেখে আবার চেষ্টা করো।",
      );
      setPhase("error");
    }
  }

  const cleanupAll = useCallback(() => {
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
    transportRef.current?.leave();
    transportRef.current = null;
    dcRef.current?.close();
    dcRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
    screenTrackRef.current?.stop();
    screenTrackRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    mediaPromiseRef.current = null;
  }, []);

  function endCall() {
    if (remotePeerRef.current) {
      sendSignal({ type: "bye", to: remotePeerRef.current.peerId });
    }
    cleanupAll();
    setRemoteStream(null);
    setLocalStream(null);
    setPhase("ended");
  }

  useEffect(() => {
    return () => cleanupAll();
  }, [cleanupAll]);

  /* ---------------- controls ---------------- */
  function findSender(kind: "audio" | "video"): RTCRtpSender | undefined {
    const pc = pcRef.current;
    if (!pc) return undefined;
    const byTrack = pc.getSenders().find((s) => s.track?.kind === kind);
    if (byTrack) return byTrack;
    // Recvonly transceiver sender (listen-only join) can be reused.
    const transceiver = pc
      .getTransceivers()
      .find((t) => t.receiver.track?.kind === kind && !t.sender.track);
    return transceiver?.sender;
  }

  async function toggleMic() {
    const stream = localStreamRef.current;
    const track = stream?.getAudioTracks()[0];
    if (track) {
      track.enabled = !track.enabled;
      setMicOn(track.enabled);
      return;
    }
    // No mic yet (permission was denied): try to acquire now.
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      const micTrack = micStream.getAudioTracks()[0];
      const next = new MediaStream([
        ...(localStreamRef.current?.getTracks() ?? []),
        micTrack,
      ]);
      localStreamRef.current = next;
      setLocalStream(next);
      setMicOn(true);
      const sender = findSender("audio");
      if (sender && pcRef.current) {
        await sender.replaceTrack(micTrack);
        pcRef.current
          .getTransceivers()
          .forEach((t) => {
            if (t.sender === sender) t.direction = "sendrecv";
          });
      } else if (pcRef.current) {
        pcRef.current.addTrack(micTrack, next);
      }
    } catch {
      setNotice("Mic চালু করা যায়নি — browser permission check করো।");
    }
  }

  async function toggleCam() {
    const stream = localStreamRef.current;
    const track = stream?.getVideoTracks()[0];
    if (track) {
      const nextOn = !track.enabled;
      track.enabled = nextOn;
      setCamOn(nextOn);
      if (nextOn && audioOnly) {
        setAudioOnly(false);
        const sender = findSender("video");
        if (sender && !sharing) await sender.replaceTrack(track);
      }
      return;
    }
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 } },
      });
      const camTrack = camStream.getVideoTracks()[0];
      const next = new MediaStream([
        ...(localStreamRef.current?.getTracks() ?? []),
        camTrack,
      ]);
      localStreamRef.current = next;
      setLocalStream(next);
      setCamOn(true);
      setAudioOnly(false);
      const sender = findSender("video");
      if (sender && pcRef.current && !sharing) {
        await sender.replaceTrack(camTrack);
        pcRef.current.getTransceivers().forEach((t) => {
          if (t.sender === sender) t.direction = "sendrecv";
        });
      } else if (pcRef.current && !sharing) {
        pcRef.current.addTrack(camTrack, next);
      }
    } catch {
      setNotice("Camera চালু করা যায়নি — browser permission check করো।");
    }
  }

  async function toggleAudioOnly() {
    const sender = findSender("video");
    const camTrack = localStreamRef.current?.getVideoTracks()[0];
    if (!audioOnly) {
      // Stop sending video entirely to save bandwidth.
      if (sender && !sharing) await sender.replaceTrack(null);
      if (camTrack) camTrack.enabled = false;
      setCamOn(false);
      setAudioOnly(true);
    } else {
      setAudioOnly(false);
      if (camTrack) {
        camTrack.enabled = true;
        setCamOn(true);
        if (sender && !sharing) await sender.replaceTrack(camTrack);
      }
    }
  }

  async function stopSharing() {
    const sender = findSender("video");
    screenTrackRef.current?.stop();
    screenTrackRef.current = null;
    setSharing(false);
    const camTrack = localStreamRef.current?.getVideoTracks()[0];
    if (sender) {
      await sender.replaceTrack(
        camTrack && camTrack.enabled && !audioOnly ? camTrack : null,
      );
    }
  }

  async function toggleShare() {
    if (sharing) {
      await stopSharing();
      return;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const screenTrack = display.getVideoTracks()[0];
      screenTrackRef.current = screenTrack;
      screenTrack.onended = () => void stopSharing();
      const sender = findSender("video");
      if (sender && pcRef.current) {
        await sender.replaceTrack(screenTrack);
        pcRef.current.getTransceivers().forEach((t) => {
          if (t.sender === sender) t.direction = "sendrecv";
        });
      } else if (pcRef.current) {
        pcRef.current.addTrack(screenTrack, display);
      }
      setSharing(true);
      setAudioOnly(false);
    } catch {
      setNotice("Screen share শুরু করা যায়নি।");
    }
  }

  function sendChat() {
    const text = chatInput.trim();
    if (!text) return;
    const msg: ChatMsg = {
      id: `${myPeerIdRef.current}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: myNameRef.current || name.trim() || (isHost ? "হোস্ট" : "অতিথি"),
      text,
      ts: Date.now(),
      mine: true,
    };
    addChat(msg);
    setChatInput("");
    const dc = dcRef.current;
    if (dc && dc.readyState === "open") {
      dc.send(JSON.stringify({ kind: "chat", ...msg, mine: undefined }));
    } else if (remotePeerRef.current) {
      sendSignal({
        type: "chat",
        to: remotePeerRef.current.peerId,
        payload: { ...msg, mine: undefined },
      });
    }
  }

  async function copyLink() {
    const link = buildShareLink(
      roomId,
      effectiveExpiry ?? Date.now() + ROOM_TTL_MS,
    );
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Call link কপি করো:", link);
    }
  }

  /* ---------------- render ---------------- */
  if (phase === "expired" || expired) {
    return (
      <main className="page">
        <div className="card center-box">
          <h2>⏰ এই call link-এর মেয়াদ শেষ</h2>
          <p>
            নিরাপত্তার জন্য প্রতিটি call link 2 ঘণ্টা পর মেয়াদোত্তীর্ণ হয়ে
            যায়। Host-কে নতুন link তৈরি করে পাঠাতে বলো।
          </p>
          <Link href="/">
            <button className="btn">হোমে ফিরে যাও</button>
          </Link>
        </div>
      </main>
    );
  }

  if (phase === "full") {
    return (
      <main className="page">
        <div className="card center-box">
          <h2>🚫 Room পূর্ণ হয়ে গেছে</h2>
          <p>
            এই কলে ইতিমধ্যে 2 জন আছে। এটি 1-to-1 কল, তাই তৃতীয় কেউ যোগ
            দিতে পারবে না। কেউ বেরিয়ে গেলে আবার চেষ্টা করো।
          </p>
          <Link href="/">
            <button className="btn">হোমে ফিরে যাও</button>
          </Link>
        </div>
      </main>
    );
  }

  if (phase === "ended") {
    return (
      <main className="page">
        <div className="card center-box">
          <h2>👋 কল শেষ হয়েছে</h2>
          <p>ধন্যবাদ! নতুন কল শুরু করতে হোমে যাও।</p>
          <Link href="/">
            <button className="btn">নতুন কল শুরু করো</button>
          </Link>
        </div>
      </main>
    );
  }

  if (phase === "lobby" || phase === "joining" || phase === "error") {
    return (
      <main className="page">
        <div className="center-box">
          <h1 style={{ textAlign: "center" }}>
            {isHost ? "কল শুরু করার আগে" : "কলে যোগ দেওয়ার আগে"}
          </h1>

          {!isSupabaseConfigured && (
            <div className="notice notice-warn">
              <strong>ডেমো মোড:</strong> এই link-টা একই browser-এর আরেকটি
              tab-এ খুলে পরীক্ষা করো। আলাদা device-এ চলবে না, কারণ Supabase
              configure করা হয়নি।
            </div>
          )}

          <div className="lobby-preview">
            {localStream && camOn ? (
              <video ref={lobbyVideoRef} autoPlay muted playsInline />
            ) : (
              <div className="waiting">
                {localStream
                  ? "Camera বন্ধ আছে — অডিও দিয়ে যোগ দেবে"
                  : "Camera/mic পাওয়া যায়নি — শুধু শুনতে/দেখতে পারবে"}
              </div>
            )}
          </div>

          {notice && <div className="notice notice-info">{notice}</div>}
          {errorText && <div className="notice notice-warn">{errorText}</div>}

          <input
            className="text-input"
            type="text"
            placeholder={isHost ? "তোমার নাম (হোস্ট)" : "তোমার নাম"}
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && phase !== "joining" && joinCall()}
          />

          <div className="row" style={{ marginBottom: 12 }}>
            <button
              className={`control-btn ${micOn ? "" : "off"}`}
              onClick={toggleMic}
              type="button"
            >
              {micOn ? "🎙️ Mic চালু" : "🔇 Mic বন্ধ"}
            </button>
            <button
              className={`control-btn ${camOn ? "" : "off"}`}
              onClick={toggleCam}
              type="button"
            >
              {camOn ? "🎥 Camera চালু" : "📷 Camera বন্ধ"}
            </button>
          </div>

          <button
            className="btn"
            onClick={joinCall}
            disabled={phase === "joining"}
          >
            {phase === "joining"
              ? "যোগ দেওয়া হচ্ছে…"
              : isHost
                ? "কল শুরু করো"
                : "কলে যোগ দাও"}
          </button>

          <button
            className="btn btn-secondary"
            onClick={copyLink}
            style={{ marginTop: 10 }}
          >
            {copied ? "✅ Link কপি হয়েছে" : "🔗 Call link কপি করো"}
          </button>
          <p className="small" style={{ textAlign: "center" }}>
            Room code: <code>{roomId}</code>
            {effectiveExpiry &&
              ` · মেয়াদ বাকি প্রায় ${Math.max(
                0,
                Math.round((effectiveExpiry - now) / 60000),
              )} মিনিট`}
          </p>
        </div>
      </main>
    );
  }

  const othersCount = peers.filter(
    (p) => p.peerId !== myPeerIdRef.current,
  ).length;
  const statusText =
    connState === "connected"
      ? "সংযুক্ত"
      : othersCount === 0
        ? "অন্য জনের জন্য অপেক্ষা…"
        : connState === "disconnected" || connState === "failed"
          ? "আবার সংযোগের চেষ্টা…"
          : "সংযোগ হচ্ছে…";
  const dotClass =
    connState === "connected" ? "dot on" : othersCount === 0 ? "dot wait" : "dot wait";

  return (
    <main className="call-page">
      <div className="call-topbar">
        <span className="badge">
          <span className={dotClass} /> {statusText}
        </span>
        <span className="badge">👥 {Math.min(peers.length, 2)}/2 জন</span>
        {!isSupabaseConfigured && <span className="badge">ডেমো মোড</span>}
        <button
          className="control-btn"
          onClick={copyLink}
          style={{ minWidth: 0, padding: "8px 14px" }}
        >
          {copied ? "✅ কপি হয়েছে" : "🔗 Link কপি"}
        </button>
      </div>

      {notice && <div className="notice notice-info">{notice}</div>}

      <div className="call-layout">
        <div>
          <div className="stage">
            {remoteStream ? (
              <video
                ref={remoteVideoRef}
                className="remote"
                autoPlay
                playsInline
              />
            ) : (
              <div className="waiting">
                <div style={{ fontSize: 42 }}>📞</div>
                <div>
                  {othersCount === 0
                    ? "অন্য জনের যোগ দেওয়ার অপেক্ষায় আছো। Call link-টা পাঠিয়ে দাও।"
                    : "সংযোগ তৈরি হচ্ছে…"}
                </div>
                <button
                  className="control-btn"
                  onClick={copyLink}
                  style={{ minWidth: 0 }}
                >
                  {copied ? "✅ Link কপি হয়েছে" : "🔗 Call link কপি করো"}
                </button>
              </div>
            )}
            {remoteName && remoteStream && (
              <span className="remote-label">{remoteName}</span>
            )}
            <div className="local-pip">
              {localStream && camOn && !audioOnly ? (
                <video ref={localVideoRef} autoPlay muted playsInline />
              ) : (
                <div
                  style={{
                    height: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 26,
                  }}
                >
                  {audioOnly ? "🎧" : "📷"}
                </div>
              )}
              <span className="pip-label">
                তুমি{audioOnly ? " · audio-only" : ""}
              </span>
            </div>
          </div>

          <div className="controls">
            <button
              className={`control-btn ${micOn ? "" : "off"}`}
              onClick={toggleMic}
            >
              {micOn ? "🎙️ Mic" : "🔇 Mic বন্ধ"}
            </button>
            <button
              className={`control-btn ${camOn ? "" : "off"}`}
              onClick={toggleCam}
            >
              {camOn ? "🎥 Camera" : "📷 Camera বন্ধ"}
            </button>
            <button
              className={`control-btn ${sharing ? "active" : ""}`}
              onClick={toggleShare}
            >
              🖥️ {sharing ? "Share বন্ধ" : "Screen share"}
            </button>
            <button
              className={`control-btn ${audioOnly ? "active" : ""}`}
              onClick={toggleAudioOnly}
              disabled={sharing}
            >
              🎧 Audio-only
            </button>
            <button className="control-btn end" onClick={endCall}>
              📴 কল শেষ
            </button>
          </div>
        </div>

        <aside className="chat-panel">
          <h3>💬 Chat</h3>
          <div className="chat-messages" ref={chatBoxRef}>
            {chat.length === 0 && (
              <p className="small">এখনো কোনো message নেই।</p>
            )}
            {chat.map((m) => (
              <div key={m.id} className={`chat-msg ${m.mine ? "mine" : ""}`}>
                <span className="who">{m.mine ? "তুমি" : m.name}</span>
                {m.text}
              </div>
            ))}
          </div>
          <form
            className="chat-form"
            onSubmit={(e) => {
              e.preventDefault();
              sendChat();
            }}
          >
            <input
              type="text"
              placeholder="Message লেখো…"
              value={chatInput}
              maxLength={500}
              onChange={(e) => setChatInput(e.target.value)}
            />
            <button type="submit" disabled={!chatInput.trim()}>
              পাঠাও
            </button>
          </form>
        </aside>
      </div>
    </main>
  );
}
