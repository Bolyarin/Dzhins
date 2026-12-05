import { ActionIcon, Group, Tooltip } from "@mantine/core";
import { useHotkeys } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { IconArrowBackUp, IconArrowForwardUp } from "@tabler/icons-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "../../api/errors";
import { historyApi, type ChangeLabel } from "../../api/history";
import { useOpenTree } from "./treeContext";

/** Text for a step of the history, e.g. "добавяне на Иван Петров". */
function useChangeText(): (label: ChangeLabel) => string {
  const { t } = useTranslation();
  return (label) =>
    t(`history.actions.${label.action}`, { subject: label.subject || t("people.unnamed") });
}

/**
 * Undo and redo buttons for the header, plus Ctrl+Z / Ctrl+Y (and Ctrl+Shift+Z).
 * The shortcuts leave text fields alone, so Ctrl+Z there undoes typing (spec 4.3).
 */
export function HistoryButtons() {
  const { t } = useTranslation();
  const { history, changed } = useOpenTree();
  const changeText = useChangeText();
  const busy = useRef(false);

  const run = async (direction: "undo" | "redo") => {
    const label = history[direction];
    // Not from inside a dialog (an open one keeps the focus): it may be editing what
    // would change underneath it.
    if (!label || busy.current || document.activeElement?.closest('[role="dialog"]')) return;
    busy.current = true;
    try {
      changed(await historyApi[direction]());
      notifications.show({
        message: t(direction === "undo" ? "history.undone" : "history.redone", {
          change: changeText(label),
        }),
        autoClose: 3000,
      });
    } catch (error) {
      notifications.show({ color: "red", message: errorMessage(t, error), autoClose: 8000 });
    } finally {
      busy.current = false;
    }
  };

  // By the place of the key, so they work with a Cyrillic keyboard layout too.
  const physical = { usePhysicalKeys: true };
  useHotkeys([
    ["mod+Z", () => void run("undo"), physical],
    ["mod+Y", () => void run("redo"), physical],
    ["mod+shift+Z", () => void run("redo"), physical],
  ]);

  const undoLabel = history.undo
    ? t("history.undo", { change: changeText(history.undo) })
    : t("history.nothingToUndo");
  const redoLabel = history.redo
    ? t("history.redo", { change: changeText(history.redo) })
    : t("history.nothingToRedo");

  return (
    <Group gap={4} wrap="nowrap">
      <Tooltip label={`${undoLabel} (Ctrl+Z)`}>
        <ActionIcon
          variant="default"
          size="lg"
          aria-label={undoLabel}
          disabled={!history.undo}
          onClick={() => void run("undo")}
        >
          <IconArrowBackUp size={18} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={`${redoLabel} (Ctrl+Y)`}>
        <ActionIcon
          variant="default"
          size="lg"
          aria-label={redoLabel}
          disabled={!history.redo}
          onClick={() => void run("redo")}
        >
          <IconArrowForwardUp size={18} />
        </ActionIcon>
      </Tooltip>
    </Group>
  );
}
