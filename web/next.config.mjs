/** @type {import('next').NextConfig} */
const nextConfig = {
  // The server serves this export as static files, so one Node process hosts the
  // app, the REST API and the websocket endpoint on a single URL.
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
};

export default nextConfig;
