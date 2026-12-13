import type { NextConfig } from 'next';

// En `next dev`, la web llama a /api/... y Next lo reenvía al API Gateway (API_URL, la escribe
// scripts/web-dev.sh). Así web y API son el mismo origen y las cookies SameSite=Strict funcionan.
// Al compilar, la web es estática (output: 'export') y los rewrites no existen: no conviven.
const isDev = process.env.NODE_ENV === 'development';

function apiUrl(): string {
  const url = process.env.API_URL;
  if (!url) throw new Error('Falta API_URL: arranca la web con bash scripts/web-dev.sh');
  return url;
}

// Los paquetes del monorepo exportan TypeScript sin compilar: Next lo compila.
const shared: NextConfig = { transpilePackages: ['@answertrail/contracts'] };

const nextConfig: NextConfig = isDev
  ? {
      ...shared,
      async rewrites() {
        return [{ source: '/api/:path*', destination: `${apiUrl()}/:path*` }];
      },
    }
  : { ...shared, output: 'export', images: { unoptimized: true } };

export default nextConfig;
