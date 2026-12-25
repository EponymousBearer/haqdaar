/** @type {import('next').NextConfig} */
const nextConfig = {
  // Not used here, and Next 14 has unpatched critical bugs in /_next/image. This turns the endpoint off.
  images: { unoptimized: true },
  async rewrites() {
    const api = process.env.API_INTERNAL_URL ?? "http://localhost:4000";
    const witness = process.env.WITNESS_INTERNAL_URL ?? "http://localhost:7000";
    return [
      { source: "/api/:path*", destination: `${api}/:path*` },
      { source: "/witness-svc/:path*", destination: `${witness}/:path*` },
    ];
  },
};

export default nextConfig;
