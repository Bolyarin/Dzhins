import { Tooltip } from "@mantine/core";
import type { ReactNode } from "react";
import classes from "./Explained.module.css";

/** A kinship word that shows what it means on hover and on keyboard focus (spec 7.3). */
export function Explained({ explanation, children }: { explanation: string; children: ReactNode }) {
  return (
    <Tooltip
      multiline
      maw={360}
      classNames={{ tooltip: classes.tooltip }}
      label={explanation}
      events={{ hover: true, focus: true, touch: true }}
    >
      <span className={`mantine-focus-auto ${classes.word}`} tabIndex={0}>
        {children}
      </span>
    </Tooltip>
  );
}
