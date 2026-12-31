import type { NextConfig } from "next";

// Proxied API origin. Dev default is the local API; production sets API_INTERNAL_URL
// to the compose service name (both containers share the compose network).
const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? "http://localhost:3000";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${API_INTERNAL_URL}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;
