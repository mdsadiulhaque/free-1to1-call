import CallRoom from "@/components/CallRoom";

export default async function RoomPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ exp?: string; host?: string }>;
}) {
  const { id } = await params;
  const { exp, host } = await searchParams;
  const expiresAt = exp ? Number(exp) : null;

  return (
    <CallRoom
      roomId={id}
      expiresAt={expiresAt && Number.isFinite(expiresAt) ? expiresAt : null}
      isHost={host === "1"}
    />
  );
}
