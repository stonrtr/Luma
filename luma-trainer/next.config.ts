import type { NextConfig } from "next";

// The course is a single static page (public/course.html) talking to the API
// routes under /api. "/" serves it directly.
const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: "/", destination: "/course.html" }];
  },
};

export default nextConfig;
