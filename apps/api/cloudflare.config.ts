import { bindings, defineConfig } from "cf/config";

export default defineConfig((ctx) => {
  const isTest = ctx.mode === "test";

  return {
    worker: {
      name: isTest ? (process.env.OTTER_LOCAL_WORKER_NAME ?? "otter-local-test") : "otter",
      compatibilityDate: "2024-12-01",
      compatibilityFlags: ["nodejs_compat"],
      entrypoint: "src/index.ts",
      workersDev: false,
      previewUrls: false,
      assets: {
        notFoundHandling: "single-page-application",
        runWorkerFirst: ["/api/*", "/v1/*", "/health", "/ingest/*"],
      },
      ...(isTest
        ? {}
        : {
            domains: ["otter.hexly.ai", "otter.worker.hexly.ai"],
          }),
      env: {
        ENVIRONMENT: bindings.text(isTest ? "test" : "production"),
        D1_DATABASE_NAME: bindings.text(isTest ? "otter-local-test" : "otter-db"),
        R2_BUCKET_NAME: bindings.text(isTest ? "otter-local-test" : "otter-snapshots"),
        ICON_PREFIX: bindings.text("apps/otter"),
        CF_ACCESS_TEAM_DOMAIN: bindings.text("nocoo.cloudflareaccess.com"),
        CF_ACCESS_AUD: bindings.text(
          "1b4e139af84ad55bc8cfe8b6045f69bcf452fef999f019ec3c543d8d170aa3ff",
        ),
        DB: bindings.d1(
          isTest
            ? {
                name: "otter-local-test",
                id: process.env.OTTER_LOCAL_D1_ID ?? "otter-local-test",
                dev: { remote: false },
              }
            : {
                name: "otter-db",
                id: "4004e775-8d54-4528-b3f2-3dd198ceeb51",
              },
        ),
        SNAPSHOTS: bindings.r2(
          isTest
            ? {
                name: "otter-local-test",
                dev: { remote: false },
              }
            : {
                name: "otter-snapshots",
              },
        ),
        ICONS: bindings.r2(
          isTest
            ? {
                name: "otter-icons-test",
                dev: { remote: false },
              }
            : {
                name: "zhe",
              },
        ),
      },
    },
  };
});
