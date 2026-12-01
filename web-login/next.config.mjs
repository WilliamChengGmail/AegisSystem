/** @type {import('next').NextConfig} */
const nextConfig = {
  webpack: (config, { dev }) => {
    if (dev) {
      const usePolling =
        process.env.WATCHPACK_POLLING === 'true' ||
        process.env.CHOKIDAR_USEPOLLING === 'true';

      config.watchOptions = {
        ...config.watchOptions,
        ignored: ['**/node_modules/**', '**/.next/**', '**/.git/**', '**/.vercel/**'],
        ...(usePolling ? { poll: 3000, aggregateTimeout: 500 } : {}),
      };
    }
    return config;
  },
};

export default nextConfig;
