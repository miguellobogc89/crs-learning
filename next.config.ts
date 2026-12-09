import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      bodySizeLimit: "25mb",
    },
    // Al volver a una pantalla ya visitada (en los últimos 5 min) se reutiliza al instante en vez de esperar al
    // servidor. En Trading las páginas solo montan la pantalla; los datos los lee cada una en el navegador.
    staleTimes: {
      dynamic: 300,
    },
  },

  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
      },
    ],
  },
};

export default nextConfig;