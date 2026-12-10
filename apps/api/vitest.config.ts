import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      main: "./src/index.ts",
      miniflare: {
        compatibilityDate: "2024-12-01",
        compatibilityFlags: ["nodejs_compat"],
        d1Databases: {
          DB: "otter-db-test",
        },
        r2Buckets: {
          SNAPSHOTS: "otter-snapshots-test",
          ICONS: "otter-icons-test",
        },
        bindings: {
          ENVIRONMENT: "test",
          D1_DATABASE_NAME: "otter-db-test",
          R2_BUCKET_NAME: "otter-snapshots-test",
          ICON_PREFIX: "apps/otter",
          CF_ACCESS_TEAM_DOMAIN: "nocoo.cloudflareaccess.com",
          CF_ACCESS_AUD: "1b4e139af84ad55bc8cfe8b6045f69bcf452fef999f019ec3c543d8d170aa3ff",
          TEST_MIGRATIONS: await readD1Migrations("./migrations"),
        },
      },
    }),
  ],
  test: {
    globals: true,
  },
}));
