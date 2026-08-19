/** @type {import('next').NextConfig} */
export default {
  transpilePackages: ["@rezar/core", "@rezar/db", "@rezar/voice"],
  serverExternalPackages: ["@prisma/client", "@prisma/adapter-pg"],
};
