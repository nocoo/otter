import { Button, LayerCard } from "@nocoo/basalt";
import { Check, Copy, Eye, FileText } from "@nocoo/basalt/icons";
import { useCallback, useState } from "react";

import { FileViewerDialog } from "@/components/file-viewer-dialog";
import { formatSize } from "@/lib/utils";

import type { FileData } from "./types";

export function FileRow({ file }: { file: FileData }) {
  const [viewerOpen, setViewerOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const filename = file.path.split("/").pop() ?? file.path;

  const handleCopy = useCallback(async () => {
    if (!file.content) return;
    await navigator.clipboard.writeText(file.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [file.content]);

  return (
    <>
      <LayerCard.Well className="flex items-center gap-3">
        <FileText
          className="size-basalt-icon text-basalt-muted-foreground shrink-0"
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <code
          className="min-w-0 flex-1 truncate font-mono text-xs text-basalt-foreground"
          title={file.path}
        >
          {filename}
        </code>
        <span className="text-xs text-basalt-muted-foreground tabular-nums shrink-0">
          {formatSize(file.sizeBytes)}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          {file.content && (
            <Button
              variant="ghost"
              size="icon"
              onClick={handleCopy}
              title={copied ? "Copied!" : "Copy content"}
              aria-label={copied ? "Copied!" : "Copy content"}
            >
              {copied ? (
                <Check className="text-basalt-success" strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <Copy strokeWidth={1.5} aria-hidden="true" />
              )}
            </Button>
          )}
          {file.content && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setViewerOpen(true)}
              title="View file"
              aria-label="View file"
            >
              <Eye strokeWidth={1.5} aria-hidden="true" />
            </Button>
          )}
        </div>
      </LayerCard.Well>
      <FileViewerDialog file={file} open={viewerOpen} onOpenChange={setViewerOpen} />
    </>
  );
}
