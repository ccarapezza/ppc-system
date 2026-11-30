import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // La imagen de producción (Dockerfile) usa el servidor autónomo de Next
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
};

export default nextConfig;
