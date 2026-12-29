import { Badge } from "@mantine/core";
import type { Clan } from "../../api/clans";

/** A clan with a dot in its colour; the dot tells it from a label. */
export function ClanBadge({
  clan,
  title = clan.name,
  size = "sm",
  maw = "100%",
}: {
  clan: Clan;
  title?: string;
  size?: "sm" | "md";
  maw?: string;
}) {
  return (
    <Badge variant="dot" color={clan.color} size={size} tt="none" title={title} maw={maw}>
      {clan.name}
    </Badge>
  );
}
