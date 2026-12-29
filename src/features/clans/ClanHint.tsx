import { Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { Clan } from "../../api/clans";
import classes from "./Clans.module.css";

/** What a tooltip says about a clan: its name, whom it comes from and its description. */
export function ClanHint({ clan, origin }: { clan: Clan; origin?: string }) {
  const { t } = useTranslation();
  return (
    <div>
      <Text size="sm" fw={600} className={classes.note}>
        {clan.name}
      </Text>
      {origin && <Text size="xs">{origin}</Text>}
      <Text size="sm" fs={clan.note ? undefined : "italic"} lineClamp={8} className={classes.note}>
        {clan.note || t("clans.noNote")}
      </Text>
    </div>
  );
}
