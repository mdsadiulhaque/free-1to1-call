import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Returns ICE server config for the browser.
 *
 * - Always includes free public STUN servers (Cloudflare + Google).
 * - If CLOUDFLARE_TURN_KEY_ID and CLOUDFLARE_TURN_API_TOKEN are set
 *   (server-side env vars only, never NEXT_PUBLIC_), also returns
 *   short-lived Cloudflare TURN credentials so calls can relay through
 *   TURN when a direct peer-to-peer path is blocked by NAT/firewall.
 *
 * The TURN API token never leaves the server; the browser only receives
 * temporary TURN username/credential pairs.
 */
const STUN_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.l.google.com:19302" },
];

export async function GET() {
  const keyId = process.env.CLOUDFLARE_TURN_KEY_ID;
  const apiToken = process.env.CLOUDFLARE_TURN_API_TOKEN;

  if (!keyId || !apiToken) {
    return NextResponse.json(
      { iceServers: STUN_SERVERS, turn: false },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const res = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ttl: 3600 }),
        cache: "no-store",
      },
    );

    if (!res.ok) {
      // Fall back to STUN-only rather than breaking the call.
      return NextResponse.json(
        { iceServers: STUN_SERVERS, turn: false },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const data = (await res.json()) as { iceServers?: RTCIceServer[] };
    const turnServers = Array.isArray(data.iceServers) ? data.iceServers : [];

    return NextResponse.json(
      { iceServers: [...STUN_SERVERS, ...turnServers], turn: turnServers.length > 0 },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { iceServers: STUN_SERVERS, turn: false },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}
