import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  allowedDevOrigins: ["172.20.10.4", "192.168.1.101", "100.94.1.38"],
};

export default nextConfig;
