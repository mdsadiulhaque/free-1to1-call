"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";
import { parseJoinInput, randomRoomId, ROOM_TTL_MS } from "@/lib/room";

export default function HomePage() {
  const router = useRouter();
  const [joinInput, setJoinInput] = useState("");
  const [joinError, setJoinError] = useState("");
  const [creating, setCreating] = useState(false);

  // Host auth (only when Supabase is configured)
  const [user, setUser] = useState<User | null>(null);
  const [email, setEmail] = useState("");
  const [authMessage, setAuthMessage] = useState("");
  const [authError, setAuthError] = useState("");
  const [sendingLink, setSendingLink] = useState(false);

  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null);
    });
    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setUser(session?.user ?? null);
      },
    );
    return () => listener.subscription.unsubscribe();
  }, []);

  async function sendMagicLink() {
    const supabase = getSupabase();
    if (!supabase || !email.trim()) return;
    setSendingLink(true);
    setAuthError("");
    setAuthMessage("");
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: window.location.origin },
    });
    setSendingLink(false);
    if (error) {
      setAuthError(`Login link পাঠানো যায়নি: ${error.message}`);
    } else {
      setAuthMessage(
        "তোমার email-এ login link পাঠানো হয়েছে। Link-এ ক্লিক করলেই এখানে ফিরে আসবে।",
      );
    }
  }

  async function createCall() {
    setCreating(true);
    const roomId = randomRoomId();
    const expiresAt = Date.now() + ROOM_TTL_MS;

    // Record the room in Supabase when configured (best effort: the call
    // itself works over Realtime presence even if this insert fails).
    const supabase = getSupabase();
    if (supabase && user) {
      await supabase.from("rooms").insert({
        id: roomId,
        host_id: user.id,
        expires_at: new Date(expiresAt).toISOString(),
        max_participants: 2,
      });
    }

    router.push(`/room/${roomId}?exp=${expiresAt}&host=1`);
  }

  function joinCall() {
    const parsed = parseJoinInput(joinInput);
    if (!parsed) {
      setJoinError("সঠিক call link বা room code দাও।");
      return;
    }
    if (parsed.expiresAt && parsed.expiresAt < Date.now()) {
      setJoinError("এই call link-এর মেয়াদ শেষ হয়ে গেছে। নতুন link চাও।");
      return;
    }
    const exp = parsed.expiresAt ? `?exp=${parsed.expiresAt}` : "";
    router.push(`/room/${parsed.roomId}${exp}`);
  }

  const canCreate = !isSupabaseConfigured || Boolean(user);

  return (
    <main className="page">
      <div className="hero">
        <h1>📹 ফ্রি 1-to-1 অডিও/ভিডিও কল</h1>
        <p>
          একটা call link তৈরি করে শেয়ার করো — অন্য জন কোনো account ছাড়াই
          browser থেকে যোগ দিতে পারবে। Room-এ সর্বোচ্চ 2 জন।
        </p>
      </div>

      {!isSupabaseConfigured && (
        <div className="notice notice-warn" role="status">
          <strong>ডেমো মোড:</strong> Supabase এখনো configure করা হয়নি, তাই
          কল শুধু একই browser-এর দুটি tab-এর মধ্যে পরীক্ষা করা যাবে। আসল
          দুটি device-এ কল চালাতে README অনুযায়ী ফ্রি Supabase project তৈরি
          করে environment variable বসাতে হবে।
        </div>
      )}

      <div className="cards">
        <section className="card">
          <h2>নতুন কল শুরু করো</h2>
          <p>
            Random link তৈরি হবে, মেয়াদ 2 ঘণ্টা। Link-টা যাকে পাঠাবে, শুধু
            সেই যোগ দিতে পারবে।
          </p>

          {isSupabaseConfigured && !user && (
            <>
              <p>
                কল তৈরি করতে host-কে email দিয়ে login করতে হবে (password
                লাগবে না, magic link যাবে)।
              </p>
              <input
                className="text-input"
                type="email"
                placeholder="তোমার email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && sendMagicLink()}
              />
              <button
                className="btn btn-secondary"
                onClick={sendMagicLink}
                disabled={sendingLink || !email.trim()}
                style={{ marginBottom: 12 }}
              >
                {sendingLink ? "পাঠানো হচ্ছে…" : "Login link পাঠাও"}
              </button>
              {authMessage && <p className="success-text">{authMessage}</p>}
              {authError && <p className="error-text">{authError}</p>}
            </>
          )}

          {isSupabaseConfigured && user && (
            <p className="small" style={{ marginBottom: 12 }}>
              Login করা আছে: {user.email}
            </p>
          )}

          <button
            className="btn"
            onClick={createCall}
            disabled={!canCreate || creating}
          >
            {creating ? "তৈরি হচ্ছে…" : "কল তৈরি করো"}
          </button>
        </section>

        <section className="card">
          <h2>কলে যোগ দাও</h2>
          <p>
            কেউ call link পাঠালে সেটা এখানে paste করো, অথবা শুধু room
            code-টাও দিতে পারো। Guest হিসেবে login লাগবে না।
          </p>
          <input
            className="text-input"
            type="text"
            placeholder="Call link বা room code"
            value={joinInput}
            onChange={(e) => setJoinInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && joinCall()}
          />
          <button
            className="btn btn-secondary"
            onClick={joinCall}
            disabled={!joinInput.trim()}
          >
            যোগ দাও
          </button>
          {joinError && <p className="error-text">{joinError}</p>}
        </section>
      </div>

      <ul className="features">
        <li>🎥 ভিডিও কল, 🎙️ অডিও কল, 🖥️ screen share আর 💬 text chat</li>
        <li>📶 দুর্বল নেটওয়ার্কে audio-only mode চালু করে bandwidth বাঁচানো যায়</li>
        <li>🔒 কল সরাসরি দুই browser-এর মধ্যে (peer-to-peer WebRTC) — মাঝখানে কোনো media server নেই</li>
        <li>👥 Room-এ সর্বোচ্চ 2 জন; তৃতীয় কেউ ঢুকতে পারবে না</li>
      </ul>
    </main>
  );
}
