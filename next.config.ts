import type {NextConfig} from 'next';

const nextConfig: NextConfig = {
  eslint: {
    ignoreDuringBuilds: true,
  },
  experimental: {
    // ID-card images are sent to the server for extraction. They are resized in the
    // browser first, but allow some headroom over the 1 MB default.
    serverActions: {
      bodySizeLimit: '5mb',
    },
  },
  // Renamed pages; keep old bookmarks working.
  async redirects() {
    return [
      { source: '/medications', destination: '/pharmacy', permanent: true },
      { source: '/medications/:path*', destination: '/pharmacy/:path*', permanent: true },
      // Old addresses.
      { source: '/reset-password', destination: '/set-password', permanent: true },
      { source: '/signup', destination: '/login', permanent: true },
    ];
  },
};

export default nextConfig;
