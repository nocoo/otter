import { startApiE2eServer } from "./run-api-e2e";

const server = await startApiE2eServer();
try {
  const proc = Bun.spawn(
    ["bun", "test", "--timeout", "60000", "packages/api/e2e", "apps/cli/e2e"],
    {
      stdout: "inherit",
      stderr: "inherit",
      env: {
        ...process.env,
        OTTER_L2_BASE_URL: server.baseUrl,
        ...(server.email ? { OTTER_L2_EMAIL: server.email } : {}),
      },
    },
  );
  process.exitCode = await proc.exited;
} finally {
  await server.stop();
}
