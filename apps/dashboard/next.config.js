/** @type {import('next').NextConfig} */
const nextConfig = {
  // Allow the dashboard to show GitHub avatar images
  // Next.js blocks external images by default for security — we have to opt-in per domain
  images: {
    domains: ['avatars.githubusercontent.com'],
  },
};

module.exports = nextConfig;
