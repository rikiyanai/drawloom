import type { NextConfig } from "next";

const basePath = process.env.DRAWLOOM_BASE_PATH ?? "/drawloom";
if (!["/drawloom", "/drawloom/experimental"].includes(basePath)) throw new Error("Unsupported publication path");
const corpusOrigin = process.env.DRAWLOOM_LOCAL_CORPUS_ORIGIN;
if (corpusOrigin && !/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(corpusOrigin))
  throw new Error('The development corpus origin must be a loopback server.');

const nextConfig: NextConfig = {
  output: "export",
  basePath,
  trailingSlash: true,
  env: {
    NEXT_PUBLIC_BASE_PATH: basePath,
  },
  ...(corpusOrigin ? { async rewrites() { return [{
    source: '/ascii-corpus-gallery/collections/aahub-analyses/corpus-labelling/:path*',
    destination: `${corpusOrigin}/ascii-corpus-gallery/collections/aahub-analyses/corpus-labelling/:path*`,
    basePath: false as const,
  }]; } } : {}),
};

export default nextConfig;
