import { defineConfig } from "vitepress";

export default defineConfig({
  title: "QuickTix",
  description: "A headless ticket and support library for web applications",
  cleanUrls: true,
  themeConfig: {
    search: { provider: "local" },
    outline: [2, 3],
    nav: [
      { text: "Quick start", link: "/quick-start" },
      { text: "Client SDK", link: "/client-sdk" },
      { text: "Server core", link: "/server-core" },
    ],
    sidebar: [
      {
        text: "Start",
        items: [
          { text: "Overview", link: "/" },
          { text: "Quick start", link: "/quick-start" },
        ],
      },
      {
        text: "Guides",
        items: [
          { text: "Client SDK", link: "/client-sdk" },
          { text: "Server core", link: "/server-core" },
          { text: "Privacy and retention", link: "/privacy-and-retention" },
          { text: "GitHub sync", link: "/github-sync" },
          { text: "Upgrading", link: "/upgrading" },
        ],
      },
      {
        text: "Storage",
        items: [
          { text: "Choose an adapter", link: "/storage-adapters" },
          { text: "Memory", link: "/adapters/memory" },
          { text: "PostgreSQL", link: "/adapters/postgres" },
          { text: "MySQL", link: "/adapters/mysql" },
          { text: "Supabase", link: "/adapters/supabase" },
          { text: "Prisma", link: "/adapters/prisma" },
          { text: "Drizzle", link: "/adapters/drizzle" },
          { text: "MongoDB", link: "/adapters/mongodb" },
          { text: "Write your own", link: "/writing-a-storage-adapter" },
        ],
      },
      {
        text: "Reference",
        items: [
          { text: "HTTP API", link: "/http-api" },
          { text: "Events", link: "/event-reference" },
          { text: "Data schema", link: "/data-schema" },
        ],
      },
    ],
    footer: {
      message: "Released under the MIT License.",
      copyright: "Copyright © 2026 Aidan Villacampa",
    },
  },
});
