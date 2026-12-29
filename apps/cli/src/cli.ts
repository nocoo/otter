import { homedir } from "node:os";
import { join } from "node:path";

import { defineCommand, yoctoSpinner } from "@nocoo/base-cli";

import { resolveBackupTargets } from "./commands/backup.js";
import { executeConfig } from "./commands/config.js";
import { executeLogin } from "./commands/login.js";
import { executeScan } from "./commands/scan.js";
import {
  diffSnapshots,
  formatSnapshotDetail,
  formatSnapshotDiff,
  formatSnapshotList,
} from "./commands/snapshot.js";
import updateCommand from "./commands/update.js";
import {
  runWorkspaceCommand,
  selectCollectors,
  workspaceConfigDirectory,
} from "./commands/workspace.js";
import { ConfigManager } from "./config/manager.js";
import { SnapshotStore } from "./storage/local.js";
import { RemoteStore } from "./storage/remote.js";
import * as ui from "./ui.js";
import { uploadIconsToServer } from "./uploader/icons-server.js";
import { exportIcons } from "./utils/icons.js";

export const CLI_VERSION = "3.1.10";

const workspaceArgs = {
  json: { type: "boolean", description: "Emit one JSON value (config output is always redacted)" },
  format: { type: "string", description: "Structured output: json or versioned ndjson events" },
  "config-dir": {
    type: "string",
    description: "Explicit CLI config directory (or OTTER_CONFIG_DIR)",
  },
  "output-dir": { type: "string", description: "Absolute local snapshot directory" },
  "api-url": { type: "string", description: "Explicit API origin; HTTPS or loopback HTTP" },
  "job-id": { type: "string", description: "Caller-supplied ID for structured task events" },
} as const;

const otterConfigDir = workspaceConfigDirectory();
const snapshotStore = new SnapshotStore(join(otterConfigDir, "snapshots"));

/**
 * Detect whether --dev is set from process.argv.
 * citty doesn't provide a global args mechanism, so we parse manually.
 */
function isDevMode(): boolean {
  return process.argv.includes("--dev");
}

/** Lazily create ConfigManager based on dev flag. */
function getConfigManager(): ConfigManager {
  return new ConfigManager(otterConfigDir, isDevMode());
}

// ── scan ────────────────────────────────────────────────────────────

const scanCommand = defineCommand({
  meta: {
    name: "scan",
    description: "Scan and collect configuration files and environment data",
  },
  args: {
    ...workspaceArgs,
    json: {
      type: "boolean",
      description: "Output snapshot as JSON to stdout",
      default: false,
    },
    slim: {
      type: "boolean",
      description:
        "Exclude behavior data (history.jsonl, session summaries) for a smaller snapshot",
      default: false,
    },
    save: {
      type: "boolean",
      description: "Save the snapshot locally after scanning",
      default: false,
    },
    "scan-root": {
      type: "string",
      description: "Explicit home fixture; requires file-only --collectors",
    },
    collectors: { type: "string", description: "Comma-separated collector IDs" },
  },
  async run({ args }) {
    // When --json is set, redirect all progress output to stderr
    // so that stdout contains only valid JSON
    if (args.json) {
      ui.consola.options.stdout = process.stderr;
    }

    ui.banner(CLI_VERSION);
    if (args.json) {
      console.error("Scanning environment...\n");
    } else {
      console.log("Scanning environment...\n");
    }

    const collectors = selectCollectors(homedir(), args.collectors, args.slim, otterConfigDir);
    let scanSpinner: ReturnType<typeof yoctoSpinner> | null = null;
    const useSpinner = !args.json;
    const snapshot = await executeScan(collectors, {
      onStart: (_id, label) => {
        if (useSpinner) {
          scanSpinner = yoctoSpinner({
            text: ` Scanning ${label}...`,
            stream: process.stdout,
          }).start();
        }
      },
      onProgress: (_id, result) => {
        scanSpinner?.stop();
        scanSpinner = null;
        ui.item({
          label: result.label,
          fileCount: result.files.length,
          listCount: result.lists.length,
          errorCount: result.errors.length,
          skippedCount: result.skipped?.length ?? 0,
          durationMs: result.durationMs,
        });
      },
    });

    if (args.save) {
      const filename = await snapshotStore.save(snapshot);
      ui.statusLine(ui.S.success, `Saved locally: ${ui.pc.dim(filename)}`);
    }

    if (args.json) {
      process.stdout.write(`${JSON.stringify(snapshot, null, 2)}\n`);
    } else {
      const totalFiles = snapshot.collectors.reduce((sum, c) => sum + c.files.length, 0);
      const totalLists = snapshot.collectors.reduce((sum, c) => sum + c.lists.length, 0);

      ui.blank();
      ui.box({
        title: "Scan complete",
        lines: [
          `${totalFiles} files \u00b7 ${totalLists} items \u00b7 ${snapshot.collectors.length} collectors`,
          ui.pc.dim(`Snapshot: ${snapshot.id.slice(0, 8)}`),
        ],
      });
    }
  },
});

// ── backup ──────────────────────────────────────────────────────────

const backupCommand = defineCommand({
  meta: {
    name: "backup",
    description: "Scan, build snapshot, and upload to webhook",
  },
  args: {
    ...workspaceArgs,
    collectors: {
      type: "string",
      description: "Comma-separated collector IDs; defaults to the full snapshot",
    },
    snapshot: {
      type: "string",
      description: "Upload this saved snapshot without rescanning or uploading icons",
    },
    "snapshot-sha256": {
      type: "string",
      description: "Refuse upload if the reviewed snapshot digest changed",
    },
    dev: {
      type: "boolean",
      description: "Use config.dev.json; API address remains explicitly configured",
      default: false,
    },
    slim: {
      type: "boolean",
      description:
        "Exclude behavior data (history.jsonl, session summaries) for a smaller snapshot",
      default: false,
    },
  },
  async run({ args }) {
    ui.banner(CLI_VERSION);

    // ── Step 1: Scan ──
    ui.step("Scanning environment", 1, 3);
    ui.blank();

    const collectors = selectCollectors(homedir(), args.collectors, args.slim, otterConfigDir);
    let backupSpinner: ReturnType<typeof yoctoSpinner> | null = null;
    const snapshot = await executeScan(collectors, {
      onStart: (_id, label) => {
        backupSpinner = yoctoSpinner({
          text: ` Scanning ${label}...`,
          stream: process.stdout,
        }).start();
      },
      onProgress: (_id, result) => {
        backupSpinner?.stop();
        backupSpinner = null;
        ui.item({
          label: result.label,
          fileCount: result.files.length,
          listCount: result.lists.length,
          errorCount: result.errors.length,
          skippedCount: result.skipped?.length ?? 0,
          durationMs: result.durationMs,
        });
      },
    });

    ui.blank();

    // ── Step 2: Upload snapshot ──
    ui.step("Uploading snapshot", 2, 3);

    const filename = await snapshotStore.save(snapshot);
    ui.statusLine(ui.S.success, `Saved locally: ${filename}`);
    const config = await getConfigManager().load();
    if (!config.token) {
      ui.warn(`Snapshot saved. Run otter login, then otter backup --snapshot ${snapshot.id}`);
      process.exitCode = 1;
      return;
    }
    const { snapshotUrl, iconsUrl, token } = resolveBackupTargets({ token: config.token });
    const spinner = yoctoSpinner({ text: " Uploading..." }).start();
    const uploadResult = await new RemoteStore(
      otterConfigDir,
      new URL(snapshotUrl).origin,
      token,
    ).upload(snapshot);

    if (!uploadResult.success) {
      spinner.error(` Upload failed: ${uploadResult.error}`);
      process.exitCode = 1;
      return;
    }

    spinner.success(" Uploaded");

    ui.blank();

    // ── Step 3: Icons ──
    ui.step("Uploading icons", 3, 3);

    const iconDir = join(otterConfigDir, "icons");
    const iconResults = await exportIcons({ outputDir: iconDir, size: 128 });
    const exported = iconResults.filter(
      (r): r is typeof r & { outputPath: string } => r.success && r.outputPath != null,
    );

    if (exported.length > 0) {
      ui.statusLine(ui.S.success, `${exported.length} icons exported`);

      const icons = exported.map((r) => ({
        appName: r.appName,
        pngPath: r.outputPath,
      }));

      const iconSpinner = yoctoSpinner({ text: " Uploading icons..." }).start();
      const iconUpload = await uploadIconsToServer(icons, {
        url: iconsUrl,
        token,
      });

      if (iconUpload.success) {
        iconSpinner.success(` ${iconUpload.stored} icons uploaded`);
      } else {
        iconSpinner.warning(
          ` Icon upload issue: ${iconUpload.error ?? "partial failure"}` +
            (iconUpload.stored > 0 ? ` (${iconUpload.stored}/${iconUpload.total} stored)` : ""),
        );
      }
    } else {
      ui.statusLine(ui.S.info, "No app icons found to upload");
    }

    // ── Summary ──
    const totalFiles = snapshot.collectors.reduce((sum, c) => sum + c.files.length, 0);
    const totalLists = snapshot.collectors.reduce((sum, c) => sum + c.lists.length, 0);

    ui.blank();
    ui.box({
      title: "Backup complete",
      lines: [
        `${totalFiles} files \u00b7 ${totalLists} items \u00b7 ${snapshot.collectors.length} collectors`,
        ...(exported.length > 0 ? [`${exported.length} icons uploaded`] : []),
        "",
        ui.pc.dim(`Snapshot: ${snapshot.id.slice(0, 8)}`),
      ],
    });
  },
});

// ── config ──────────────────────────────────────────────────────────

const configCommand = defineCommand({
  meta: {
    name: "config",
    description: "Manage CLI configuration",
  },
  args: {
    ...workspaceArgs,
    action: {
      type: "positional",
      description: "Action: get, set, show; use status --json for redacted native status",
      required: false,
    },
    key: {
      type: "positional",
      description: "Config key (e.g., token)",
      required: false,
    },
    value: {
      type: "positional",
      description: "Value to set",
      required: false,
    },
  },
  async run({ args }) {
    const configManager = getConfigManager();
    const action = (args.action as string) || "show";

    if (action === "show") {
      const result = await executeConfig(configManager, { action: "show" });
      const entries = Object.entries(result as Record<string, unknown>);
      const lines = entries.map(([k, v]) => `${ui.pc.bold(k)}: ${ui.pc.dim(String(v))}`);
      lines.push("", ui.pc.dim(`Config file: ${configManager.configPath}`));
      console.log("Configuration");
      ui.consola.box({
        title: "Configuration",
        message: lines.join("\n"),
        style: { marginLeft: 0 },
      });
      return;
    }

    if (action === "get") {
      if (!args.key) {
        ui.error("Usage: otter config get <key>");
        process.exitCode = 1;
        return;
      }
      const result = await executeConfig(configManager, {
        action: "get",
        key: args.key as "token",
      });
      if (result !== undefined) {
        console.log(result as string);
      } else {
        ui.warn(`Key '${args.key}' is not set`);
      }
      return;
    }

    if (action === "set") {
      if (!args.key || !args.value) {
        ui.error("Usage: otter config set <key> <value>");
        process.exitCode = 1;
        return;
      }
      await executeConfig(configManager, {
        action: "set",
        key: args.key as "token",
        value: args.value as string,
      });
      ui.success(`Set ${ui.pc.bold(args.key as string)} = ${args.value}`);
      return;
    }

    ui.error(`Unknown action: ${action}. Use get, set, or show.`);
    process.exitCode = 1;
  },
});

// ── snapshot ────────────────────────────────────────────────────────

const snapshotListCommand = defineCommand({
  meta: {
    name: "list",
    description: "List locally-saved snapshots",
  },
  args: workspaceArgs,
  async run() {
    const metas = await snapshotStore.list();
    console.log(formatSnapshotList(metas));
  },
});

const snapshotShowCommand = defineCommand({
  meta: {
    name: "show",
    description: "Show details of a saved snapshot",
  },
  args: {
    ...workspaceArgs,
    id: {
      type: "positional",
      description: "Short ID (first 8 chars) or full UUID of the snapshot",
      required: true,
    },
  },
  async run({ args }) {
    const snapshot = await snapshotStore.load(args.id as string);
    if (!snapshot) {
      ui.error(`Snapshot not found: ${ui.pc.bold(args.id as string)}`);
      process.exitCode = 1;
      return;
    }
    console.log(formatSnapshotDetail(snapshot));
  },
});

const snapshotDiffCommand = defineCommand({
  meta: {
    name: "diff",
    description: "Compare two snapshots (file + list level)",
  },
  args: {
    ...workspaceArgs,
    id1: {
      type: "positional",
      description: "Short ID of the older snapshot",
      required: true,
    },
    id2: {
      type: "positional",
      description: "Short ID of the newer snapshot",
      required: true,
    },
  },
  async run({ args }) {
    const oldSnap = await snapshotStore.load(args.id1 as string);
    if (!oldSnap) {
      ui.error(`Snapshot not found: ${ui.pc.bold(args.id1 as string)}`);
      process.exitCode = 1;
      return;
    }
    const newSnap = await snapshotStore.load(args.id2 as string);
    if (!newSnap) {
      ui.error(`Snapshot not found: ${ui.pc.bold(args.id2 as string)}`);
      process.exitCode = 1;
      return;
    }

    const diff = diffSnapshots(oldSnap, newSnap);
    console.log(formatSnapshotDiff(diff));
  },
});

const recoveryIdArgument = {
  type: "positional",
  description: "Snapshot ID (use the full ID when downloading)",
  required: true,
} as const;
const snapshotCommand = defineCommand({
  meta: {
    name: "snapshot",
    description: "Inspect, compare and recover local and remote snapshots",
  },
  subCommands: {
    list: snapshotListCommand,
    show: snapshotShowCommand,
    diff: snapshotDiffCommand,
    timeline: defineCommand({
      meta: {
        name: "timeline",
        description: "Combine local versions, remote history and verified receipts",
      },
      args: workspaceArgs,
    }),
    verify: defineCommand({
      meta: {
        name: "verify",
        description: "Verify the remote bytes and receipt against a saved local snapshot",
      },
      args: { ...workspaceArgs, id: recoveryIdArgument },
    }),
    download: defineCommand({
      meta: {
        name: "download",
        description: "Download and verify a remote snapshot into the local store",
      },
      args: { ...workspaceArgs, id: recoveryIdArgument },
    }),
    export: defineCommand({
      meta: {
        name: "export",
        description: "Export recoverable files, link topology and reinstall inventories",
      },
      args: {
        ...workspaceArgs,
        id: recoveryIdArgument,
        destination: {
          type: "string",
          description: "New absolute directory; existing destinations are refused",
          required: true,
        },
      },
    }),
  },
});

// ── export-icons ────────────────────────────────────────────────────

const exportIconsCommand = defineCommand({
  meta: {
    name: "export-icons",
    description: "Export application icons as PNG files",
  },
  args: {
    output: {
      type: "string",
      description: "Output directory for PNG icons",
      alias: "o",
      required: false,
    },
    size: {
      type: "string",
      description: "Icon size in pixels (default: 128)",
      alias: "s",
      required: false,
    },
  },
  async run({ args }) {
    const outputDir = (args.output as string) || join(homedir(), ".otter", "icons");
    const size = Number.parseInt((args.size as string) || "128", 10);

    ui.banner(CLI_VERSION);
    console.log(`Exporting app icons to ${ui.pc.bold(outputDir)}...\n`);

    const results = await exportIcons({
      outputDir,
      size,
      onProgress: (result) => {
        if (result.success) {
          console.log(`${ui.S.success}  ${result.appName}`);
        } else {
          console.log(
            `${ui.S.warning}  ${result.appName}: ${ui.pc.dim(result.error ?? "unknown error")}`,
          );
        }
      },
    });

    const succeeded = results.filter((r) => r.success).length;
    const failed = results.filter((r) => !r.success).length;

    ui.blank();
    ui.box({
      title: "Export complete",
      lines: [
        `${succeeded} icons exported` +
          (failed > 0 ? `  ${ui.pc.yellow(`${failed} skipped`)}` : ""),
        ui.pc.dim(`Output: ${outputDir}`),
      ],
    });
  },
});

// ── login ───────────────────────────────────────────────────────────

const loginCommand = defineCommand({
  meta: {
    name: "login",
    description: "Connect your CLI to the Otter dashboard via browser-based OAuth",
  },
  args: {
    ...workspaceArgs,
    dev: {
      type: "boolean",
      description: "Use the dev host (otter.dev.hexly.ai)",
      default: false,
    },
  },
  async run({ args }) {
    const configManager = getConfigManager();

    ui.banner(CLI_VERSION);

    const spinner = yoctoSpinner({ text: " Starting login flow..." }).start();

    const result = await executeLogin(
      configManager,
      { dev: args.dev },
      {
        onPortReady: (port) => {
          spinner.text = ` Local server listening on port ${ui.pc.bold(String(port))}`;
        },
        onBrowserOpen: (url) => {
          spinner.text = ` Waiting for browser connection...`;
          ui.info(`Opening browser: ${ui.pc.dim(url)}`);
          console.log(`${ui.pc.dim("Waiting for you to connect in the browser (30s timeout)...")}`);
        },
        onSuccess: (token) => {
          spinner.success(" Connected! Token saved.");
          ui.blank();
          ui.info(`Token: ${ui.pc.dim(token.slice(0, 8))}...`);
          ui.info(`Run ${ui.pc.bold("otter backup")} to create your first backup.`);
        },
        onError: (err) => {
          spinner.error(` Login failed: ${err}`);
        },
        onTimeout: () => {
          spinner.warning(" Login timed out (30s). Please try again.");
        },
      },
    );

    if (!result.success) {
      process.exitCode = 1;
    }
  },
});

// ── main ────────────────────────────────────────────────────────────

export const main = defineCommand({
  meta: {
    name: "otter",
    version: CLI_VERSION,
    description: "Backup and restore your Mac development environment configuration",
  },
  subCommands: {
    capabilities: defineCommand({
      meta: {
        name: "capabilities",
        description: "Versioned native workspace protocol and resolved paths (JSON)",
      },
      args: { json: { type: "boolean", default: true } },
      async run() {
        await runWorkspaceCommand(["capabilities", "--json"], CLI_VERSION);
      },
    }),
    login: loginCommand,
    scan: scanCommand,
    backup: backupCommand,
    config: configCommand,
    snapshot: snapshotCommand,
    update: updateCommand,
    "export-icons": exportIconsCommand,
    source: defineCommand({
      meta: {
        name: "source",
        description:
          "Manage shared configuration folders: list, add <path>, remove <id>, fetch <id>, import --workspace-file <path>",
      },
    }),
    workspace: defineCommand({
      meta: {
        name: "workspace",
        description:
          "Inspect agents, sources, links, coverage and backup status: workspace inspect --json",
      },
    }),
  },
});
