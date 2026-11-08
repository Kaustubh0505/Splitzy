import type { NextConfig } from "next";
const config: NextConfig = {
  devIndicators: false,
  logging: {
    incomingRequests: { ignore: [/\/api\/v1\/auth\/google\/callback/] },
  },
  transpilePackages: ["@splitzy/contracts", "@splitzy/expense-core"],
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${process.env.API_URL ?? "http://127.0.0.1:4100"}/api/:path*`,
      },
    ];
  },
};
export default config;
