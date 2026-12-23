/** @type {import('next').NextConfig} */
const nextConfig = {
  // WebRTC peer connections and media streams are imperative, long-lived
  // browser resources. Strict Mode's double-effect invocation in dev would
  // tear them down and recreate them, which makes local call testing flaky.
  reactStrictMode: false,
};

export default nextConfig;
