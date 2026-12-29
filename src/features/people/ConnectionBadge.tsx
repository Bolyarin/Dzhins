import { Badge, Tooltip } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { ConnectionMark } from "../../api/people";

/** The mark "Несвързан" or "Отделен клон" (spec 6.3); outlined, unlike the labels. */
export function ConnectionBadge({
  mark,
  explained = false,
}: {
  mark: ConnectionMark | null;
  /** Says what the mark means when pointed at. */
  explained?: boolean;
}) {
  const { t } = useTranslation();
  if (mark === null) return null;
  const badge = (
    <Badge color={mark === "unconnected" ? "gray" : "orange"} variant="outline" size="sm" tt="none">
      {t(`connection.${mark}`)}
    </Badge>
  );
  if (!explained) return badge;
  return (
    <Tooltip label={t(`connection.${mark}Hint`)} multiline w={280}>
      {badge}
    </Tooltip>
  );
}
