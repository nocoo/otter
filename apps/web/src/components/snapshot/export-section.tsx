import { Button, LayerCard } from "@nocoo/basalt";
import { Clock, Download } from "@nocoo/basalt/icons";

import type { SnapshotData } from "./types";

interface ExportSectionProps {
  data: SnapshotData;
  snapshotId: string;
}

export function ExportSection({ data, snapshotId }: ExportSectionProps) {
  const handleDownload = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `snapshot-${snapshotId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <LayerCard>
      <LayerCard.Body>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-basalt-muted-foreground" strokeWidth={1.5} />
            <span className="text-sm text-basalt-muted-foreground">
              Download the full snapshot as JSON
            </span>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="gap-basalt-space-md"
            onClick={handleDownload}
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
            Export JSON
          </Button>
        </div>
      </LayerCard.Body>
    </LayerCard>
  );
}
