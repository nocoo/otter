import { Badge, LayerCard } from "@nocoo/basalt";
import { AppWindow, CircleCheck } from "@nocoo/basalt/icons";
import { useState } from "react";

import { badgeTone, formatMetaLabel, metaEntries } from "./helpers";
import type { ListItem } from "./types";

interface ListItemRowProps {
  item: ListItem;
  iconUrl?: string | undefined;
  isSshKey?: boolean | undefined;
}

export function ListItemRow({ item, iconUrl, isSshKey }: ListItemRowProps) {
  const entries = metaEntries(item.meta);
  const [iconError, setIconError] = useState(false);

  return (
    <LayerCard.Well className="flex items-center gap-3">
      {isSshKey ? (
        <CircleCheck
          className="h-4 w-4 text-basalt-success shrink-0"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      ) : iconUrl && !iconError ? (
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: onError is for image load fallback, not user interaction
        <img
          src={iconUrl}
          alt=""
          width={20}
          height={20}
          className="shrink-0 rounded-basalt-sm"
          loading="lazy"
          onError={() => setIconError(true)}
        />
      ) : iconUrl ? (
        <AppWindow
          className="h-5 w-5 text-basalt-muted-foreground shrink-0"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      ) : null}
      <div className="min-w-0 flex-1">
        <span className="text-sm truncate block">{item.name}</span>
        {entries.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {entries.map(([key, value]) => (
              <Badge key={`${item.name}-${key}`} tone={badgeTone(key)} variant="outline">
                {key === "type" ? value : `${formatMetaLabel(key)}: ${value}`}
              </Badge>
            ))}
          </div>
        )}
      </div>
      {item.version && (
        <code className="text-xs text-basalt-muted-foreground font-mono shrink-0">
          {item.version}
        </code>
      )}
    </LayerCard.Well>
  );
}
