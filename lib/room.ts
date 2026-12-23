/** Cryptographically random, unguessable room id (base64url, ~24 chars). */
export function randomRoomId(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let binary = "";
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const ROOM_TTL_MS = 2 * 60 * 60 * 1000; // call links live for 2 hours

export interface ParsedJoin {
  roomId: string;
  expiresAt: number | null;
}

/** Accept either a full call link or a bare room code pasted by the guest. */
export function parseJoinInput(input: string): ParsedJoin | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  try {
    const url = new URL(trimmed);
    const match = url.pathname.match(/\/room\/([A-Za-z0-9_-]+)/);
    if (match) {
      const exp = url.searchParams.get("exp");
      return {
        roomId: match[1],
        expiresAt: exp ? Number(exp) : null,
      };
    }
  } catch {
    // Not a URL — treat it as a room code below.
  }

  if (/^[A-Za-z0-9_-]{6,64}$/.test(trimmed)) {
    return { roomId: trimmed, expiresAt: null };
  }
  return null;
}

export function buildShareLink(roomId: string, expiresAt: number): string {
  return `${window.location.origin}/room/${roomId}?exp=${expiresAt}`;
}
