import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  LayerCard,
} from "@nocoo/basalt";
import { Check, Copy, FileText, Hash, Type } from "@nocoo/basalt/icons";
import { useTheme } from "@nocoo/basalt/providers/theme";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { type BundledLanguage, codeToTokens, type ThemedToken } from "shiki";

import { formatSize } from "@/lib/utils";

const WHITESPACE_SPLIT = /\s+/;

function subscribeSystemTheme(callback: () => void) {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

function getSystemIsDark() {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function getServerIsDark() {
  return false;
}

function useIsDark() {
  const { theme } = useTheme();
  const systemIsDark = useSyncExternalStore(subscribeSystemTheme, getSystemIsDark, getServerIsDark);
  return theme === "dark" || (theme === "system" && systemIsDark);
}

// ---------------------------------------------------------------------------
// Language detection
// ---------------------------------------------------------------------------

const EXT_LANG_MAP: Record<string, string> = {
  // Shell / dotfiles
  ".zshrc": "shellscript",
  ".bashrc": "shellscript",
  ".bash_profile": "shellscript",
  ".profile": "shellscript",
  ".zprofile": "shellscript",
  ".zshenv": "shellscript",
  ".sh": "shellscript",

  // Config
  ".json": "json",
  ".jsonl": "json",
  ".toml": "toml",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".xml": "xml",
  ".plist": "xml",
  ".ini": "ini",
  ".conf": "ini",

  // Markup / docs
  ".md": "markdown",
  ".mdx": "markdown",
  ".txt": "plaintext",

  // Code
  ".ts": "typescript",
  ".tsx": "tsx",
  ".js": "javascript",
  ".jsx": "jsx",
  ".py": "python",
  ".rb": "ruby",
  ".rs": "rust",
  ".go": "go",
  ".lua": "lua",
  ".vim": "viml",

  // Git
  ".gitconfig": "ini",
  ".gitignore": "gitignore",

  // SSH
  ".pub": "plaintext",
  config: "ssh-config",
};

/** Known full filenames that map to a language */
const FILENAME_LANG_MAP: Record<string, string> = {
  Brewfile: "ruby",
  Gemfile: "ruby",
  Makefile: "makefile",
  Dockerfile: "dockerfile",
  CLAUDE: "markdown",
  "CLAUDE.md": "markdown",
  ".gitconfig": "ini",
  ".gitignore": "gitignore",
  "settings.json": "json",
  config: "ssh-config",
};

function detectLanguage(filePath: string): string {
  const filename = filePath.split("/").pop() ?? "";
  if (FILENAME_LANG_MAP[filename]) return FILENAME_LANG_MAP[filename];
  const dotIndex = filename.lastIndexOf(".");
  if (dotIndex !== -1) {
    const ext = filename.slice(dotIndex).toLowerCase();
    if (EXT_LANG_MAP[ext]) return EXT_LANG_MAP[ext];
  }
  if (filename.startsWith(".")) return "shellscript";
  return "plaintext";
}

// ---------------------------------------------------------------------------
// File stats
// ---------------------------------------------------------------------------

interface FileStats {
  size: number;
  lines: number;
  words: number;
}

function computeFileStats(content: string, sizeBytes: number): FileStats {
  const lines = content.split("\n").length;
  const words = content.trim() === "" ? 0 : content.trim().split(WHITESPACE_SPLIT).length;
  return { size: sizeBytes, lines, words };
}

// ---------------------------------------------------------------------------
// Code editor renderer
// ---------------------------------------------------------------------------

function CodeEditor({ tokens, lineCount }: { tokens: ThemedToken[][] | null; lineCount: number }) {
  const gutterWidth = `${Math.max(String(lineCount).length, 2)}ch`;

  if (!tokens) return null;

  return (
    <div className="font-mono text-xs leading-5">
      {tokens.map((lineTokens, lineIdx) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional, index is the natural key
          key={lineIdx}
          className="flex hover:bg-basalt-accent"
        >
          {/* Line number gutter */}
          <span
            className="shrink-0 select-none text-right pr-4 text-basalt-muted-foreground"
            style={{ minWidth: `calc(${gutterWidth} + 1rem)` }}
          >
            {lineIdx + 1}
          </span>
          {/* Code content — wraps */}
          <span className="flex-1 whitespace-pre-wrap break-all py-0">
            {lineTokens.length === 0
              ? "\n"
              : lineTokens.map((token, tokenIdx) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: tokens within a line are positional
                  <span key={tokenIdx} style={{ color: token.color }}>
                    {token.content}
                  </span>
                ))}
          </span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Fallback plain text editor (no syntax highlighting)
// ---------------------------------------------------------------------------

function PlainEditor({ content, lineCount }: { content: string; lineCount: number }) {
  const gutterWidth = `${Math.max(String(lineCount).length, 2)}ch`;
  const lines = content.split("\n");

  return (
    <div className="font-mono text-xs leading-5">
      {lines.map((line, lineIdx) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional, index is the natural key
          key={lineIdx}
          className="flex hover:bg-basalt-accent"
        >
          <span
            className="shrink-0 select-none text-right pr-4 text-basalt-muted-foreground"
            style={{ minWidth: `calc(${gutterWidth} + 1rem)` }}
          >
            {lineIdx + 1}
          </span>
          <span className="flex-1 whitespace-pre-wrap break-all py-0 text-basalt-foreground">
            {line || "\n"}
          </span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface FileViewerDialogProps {
  file: { path: string; sizeBytes: number; content?: string } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function FileViewerDialog({ file, open, onOpenChange }: FileViewerDialogProps) {
  const isDark = useIsDark();
  const [tokens, setTokens] = useState<ThemedToken[][] | null>(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);

  const content = file?.content ?? "";
  const stats = file ? computeFileStats(content, file.sizeBytes) : null;
  const lineCount = content ? content.split("\n").length : 0;

  // Re-tokenize when file or theme changes
  useEffect(() => {
    if (!open || !file?.content) {
      setTokens(null);
      return;
    }

    let cancelled = false;
    setLoading(true);

    const lang = detectLanguage(file.path);
    const theme = isDark ? "github-dark-default" : "github-light-default";

    codeToTokens(file.content, {
      lang: lang as BundledLanguage,
      theme,
    })
      .then((result) => {
        if (!cancelled) setTokens(result.tokens);
      })
      .catch(() => {
        if (!cancelled) {
          codeToTokens(file.content ?? "", { lang: "plaintext", theme })
            .then((result) => {
              if (!cancelled) setTokens(result.tokens);
            })
            .catch(() => {
              if (!cancelled) setTokens(null);
            });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, file?.path, file?.content, isDark]);

  const handleCopy = useCallback(async () => {
    if (!content) return;
    await navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [content]);

  const filename = file?.path.split("/").pop() ?? "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl" closeLabel="Close file viewer">
        {/* Header */}
        <DialogHeader className="shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <DialogTitle className="truncate text-base leading-6">{filename}</DialogTitle>
              <DialogDescription className="break-all text-xs leading-5">
                {file?.path}
              </DialogDescription>
            </div>
            <Button variant="outline" size="sm" onClick={handleCopy} className="shrink-0">
              {copied ? (
                <Check className="text-basalt-success" strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <Copy strokeWidth={1.5} aria-hidden="true" />
              )}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </DialogHeader>

        {/* Code editor area */}
        <LayerCard className="min-h-0 flex-1">
          {!loading && !tokens && !content ? (
            <LayerCard.Empty title="No content available" />
          ) : (
            <LayerCard.Well className="min-h-0 flex-1 overflow-auto">
              {loading ? (
                <LayerCard.Loading label="Loading file content" />
              ) : tokens ? (
                <CodeEditor tokens={tokens} lineCount={lineCount} />
              ) : (
                <PlainEditor content={content} lineCount={lineCount} />
              )}
            </LayerCard.Well>
          )}

          {/* Footer stats */}
          {stats && (
            <LayerCard.Footer className="shrink-0 justify-start gap-x-4 gap-y-2 text-xs text-basalt-muted-foreground">
              <span className="flex items-center gap-1">
                <FileText className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                {formatSize(stats.size)}
              </span>
              <span className="flex items-center gap-1">
                <Hash className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                {stats.lines.toLocaleString()} line{stats.lines !== 1 ? "s" : ""}
              </span>
              <span className="flex items-center gap-1">
                <Type className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                {stats.words.toLocaleString()} word{stats.words !== 1 ? "s" : ""}
              </span>
            </LayerCard.Footer>
          )}
        </LayerCard>
      </DialogContent>
    </Dialog>
  );
}
