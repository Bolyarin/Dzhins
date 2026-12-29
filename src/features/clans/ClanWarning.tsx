import { Alert, Button, Group, Stack, Text, Title } from "@mantine/core";
import { IconAlertTriangle } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "../../api/errors";

/** How many people would lose a clan, and what happens instead (spec 5.13). */
export function ClanWarning({ text }: { text: string }) {
  return (
    <Alert color="yellow" icon={<IconAlertTriangle size={18} />}>
      {text}
    </Alert>
  );
}

interface ConfirmDeleteProps {
  title: string;
  text: string;
  confirmLabel: string;
  /** Counts the people who would lose a clan. */
  preview: () => Promise<number>;
  /** The warning for that many people. */
  warning: (count: number) => string;
  busy: boolean;
  error: unknown;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Asks before a person or a couple is deleted, and warns when that takes clans away. */
export function ConfirmDelete({
  title,
  text,
  confirmLabel,
  preview,
  warning,
  busy,
  error,
  onCancel,
  onConfirm,
}: ConfirmDeleteProps) {
  const { t } = useTranslation();
  // Null while counting.
  const [count, setCount] = useState<number | "failed" | null>(null);

  useEffect(() => {
    let cancelled = false;
    preview()
      .then((people) => {
        if (!cancelled) setCount(people);
      })
      .catch(() => {
        if (!cancelled) setCount("failed");
      });
    return () => {
      cancelled = true;
    };
    // Once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Stack>
      <Title order={4}>{title}</Title>
      <Text>{text}</Text>
      {count === "failed" && (
        <Alert color="red" role="alert">
          {t("clans.previewError")}
        </Alert>
      )}
      {typeof count === "number" && count > 0 && <ClanWarning text={warning(count)} />}
      {error !== null && (
        <Alert color="red" role="alert">
          {errorMessage(t, error)}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button variant="default" onClick={onCancel} disabled={busy}>
          {t("person.cancel")}
        </Button>
        <Button
          color="red"
          onClick={onConfirm}
          loading={busy || count === null}
          disabled={count === "failed"}
        >
          {confirmLabel}
        </Button>
      </Group>
    </Stack>
  );
}
