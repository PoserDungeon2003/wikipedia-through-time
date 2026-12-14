import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The mariadb connector uses Node built-ins; keep it out of the bundle.
  serverExternalPackages: ["mariadb"],
};

export default nextConfig;
