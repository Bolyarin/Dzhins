import {
  Alert,
  Anchor,
  Badge,
  Button,
  Center,
  Checkbox,
  Group,
  Loader,
  NumberInput,
  Paper,
  Popover,
  Select,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconAdjustmentsHorizontal } from "@tabler/icons-react";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router";
import {
  DEFAULT_CHECK_SETTINGS,
  ISSUE_KINDS,
  checksApi,
  type CheckSettings,
  type Issue,
  type IssueKind,
} from "../../api/checks";
import { errorMessage } from "../../api/errors";
import type { PersonBrief } from "../../api/families";
import { compareText } from "../../lib/collation";
import { useFormatDate } from "../dates/dateFormat";
import { formatName, useNameFormat } from "../people/names";
import { useStoredValue } from "../settings/preferences";
import { useOpenTree } from "../trees/treeContext";
import { CHECK_SETTING_FIELDS, MAX_THRESHOLD, checkSettings } from "./checkSettings";

/** The threshold a kind's heading shows. */
const KIND_THRESHOLD: Partial<Record<IssueKind, keyof CheckSettings>> = {
  tooOld: "maxAge",
  livingTooOld: "maxAge",
  parentTooYoung: "minParentAge",
  motherTooOld: "maxMotherAge",
  fatherTooOld: "maxFatherAge",
  marriedTooYoung: "minMarriageAge",
};

/** The three ages of a parent say the same thing; the heading tells which. */
type MessageKey =
  Exclude<IssueKind, "parentTooYoung" | "motherTooOld" | "fatherTooOld"> | "parentAge";

function messageKey(kind: IssueKind): MessageKey {
  return kind === "parentTooYoung" || kind === "motherTooOld" || kind === "fatherTooOld"
    ? "parentAge"
    : kind;
}

/** Marks where a link goes in a translated message. */
const MARK = "\u2063";

/** The data checks (spec 7.1). */
export function ChecksPage() {
  const { t } = useTranslation();
  const { tree, ready, revision, changed } = useOpenTree();
  const nameFormat = useNameFormat();
  const formatDate = useFormatDate();
  const settings = useStoredValue(checkSettings);
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [kind, setKind] = useState<IssueKind | null>(null);
  const [showDismissed, setShowDismissed] = useState(false);

  const path = tree?.path;
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    checksApi
      .check(settings)
      .then((list) => {
        if (cancelled) return;
        setIssues(list);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [path, revision, settings]);

  const name = (person: PersonBrief) => formatName(person.name, nameFormat) || t("people.unnamed");
  const heading = (of: IssueKind) => {
    const threshold = KIND_THRESHOLD[of];
    return t(`checks.kinds.${of}`, { years: threshold ? settings[threshold] : 0 });
  };

  // By kind, then by name.
  const sorted = useMemo(() => {
    if (!issues) return [];
    const order = (of: IssueKind) => ISSUE_KINDS.indexOf(of);
    const nameOf = (person: PersonBrief) => formatName(person.name, nameFormat);
    return [...issues].sort(
      (a, b) => order(a.kind) - order(b.kind) || compareText(nameOf(a.person), nameOf(b.person)),
    );
  }, [issues, nameFormat]);

  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree) return <Navigate to="/" replace />;

  const open = sorted.filter((issue) => !issue.dismissed);
  const hidden = sorted.length - open.length;
  const present = ISSUE_KINDS.filter((of) => sorted.some((issue) => issue.kind === of));
  const activeKind = kind !== null && present.includes(kind) ? kind : null;
  const shown = sorted.filter(
    (issue) =>
      (showDismissed || !issue.dismissed) && (activeKind === null || issue.kind === activeKind),
  );
  const groups = present
    .map((of) => [of, shown.filter((issue) => issue.kind === of)] as const)
    .filter(([, list]) => list.length > 0);

  const toggle = async (issue: Issue) => {
    try {
      changed(
        await (issue.dismissed ? checksApi.restore(issue.key) : checksApi.dismiss(issue.key)),
      );
    } catch (err) {
      notifications.show({ color: "red", message: errorMessage(t, err), autoClose: 8000 });
    }
  };

  const link = (person: PersonBrief) => (
    <Anchor component={Link} to={`/people/${person.id}`} size="sm">
      {name(person)}
    </Anchor>
  );
  const message = (issue: Issue): ReactNode => {
    const sex = issue.person.sex;
    const event = issue.event;
    const eventName = event
      ? event.kind === "other" && event.customKind
        ? event.customKind
        : t(`eventKinds.${event.kind}`)
      : "";
    const text = t(`checks.messages.${messageKey(issue.kind)}`, {
      event: eventName,
      date: event ? formatDate(event.date) : "",
      compared: formatDate(issue.compared),
      years: issue.years ?? 0,
      other: `${MARK}other${MARK}`,
      partner: issue.other ? `${MARK}partner${MARK}` : "",
      context: sex === "male" || sex === "female" ? sex : undefined,
    });
    const other = issue.other;
    // Bulgarian says "със" before с and з.
    const withWord = other && /^[сз]/i.test(name(other)) ? t("checks.withLong") : t("checks.with");
    return text.split(MARK).map((part, index) =>
      index % 2 === 0 || !other ? (
        part
      ) : (
        <Fragment key={index}>
          {part === "partner" && ` ${withWord} `}
          {link(other)}
        </Fragment>
      ),
    );
  };

  return (
    <Stack gap="md" maw={960}>
      <Group justify="space-between" wrap="nowrap">
        <Group gap="sm" wrap="nowrap">
          <Title order={2}>{t("checks.title")}</Title>
          {issues && (
            <Badge variant="light" size="lg" color={open.length > 0 ? "orange" : "green"}>
              {t("checks.count", { count: open.length })}
            </Badge>
          )}
          {hidden > 0 && (
            <Text size="sm" c="dimmed">
              {t("checks.hiddenCount", { count: hidden })}
            </Text>
          )}
        </Group>
        <Thresholds settings={settings} />
      </Group>

      {error !== null && (
        <Alert color="red" role="alert">
          {errorMessage(t, error)}
        </Alert>
      )}

      {issues === null ? (
        error === null && (
          <Center h={200}>
            <Loader />
          </Center>
        )
      ) : issues.length === 0 ? (
        <Paper withBorder p="xl">
          <Text c="dimmed" ta="center">
            {t("checks.none")}
          </Text>
        </Paper>
      ) : (
        <>
          <Group gap="md" align="center">
            <Select
              aria-label={t("checks.kind")}
              placeholder={t("checks.allKinds")}
              data={present.map((of) => ({
                value: of,
                label: `${heading(of)} (${sorted.filter((issue) => issue.kind === of).length})`,
              }))}
              value={activeKind}
              onChange={(value) => setKind(value as IssueKind | null)}
              clearable
              w={420}
            />
            {hidden > 0 && (
              <Checkbox
                label={t("checks.showDismissed")}
                checked={showDismissed}
                onChange={(event) => setShowDismissed(event.currentTarget.checked)}
              />
            )}
          </Group>
          {groups.length === 0 ? (
            <Paper withBorder p="xl">
              <Text c="dimmed" ta="center">
                {t("checks.noneShown")}
              </Text>
            </Paper>
          ) : (
            groups.map(([of, list]) => (
              <Paper key={of} withBorder p="md">
                <Stack gap="xs">
                  <Group gap="xs">
                    <Title order={4}>{heading(of)}</Title>
                    <Badge variant="light" color="gray">
                      {list.length}
                    </Badge>
                  </Group>
                  <Stack gap={4} role="list" aria-label={heading(of)}>
                    {list.map((issue) => (
                      <Group
                        key={issue.key}
                        justify="space-between"
                        wrap="nowrap"
                        role="listitem"
                        style={issue.dismissed ? { opacity: 0.6 } : undefined}
                      >
                        <Text size="sm">
                          <Anchor
                            component={Link}
                            to={`/people/${issue.person.id}`}
                            size="sm"
                            fw={600}
                          >
                            {name(issue.person)}
                          </Anchor>
                          {" — "}
                          {message(issue)}
                          {issue.dismissed && (
                            <Text span size="xs" c="dimmed">
                              {" "}
                              ({t("checks.dismissed")})
                            </Text>
                          )}
                        </Text>
                        <Button
                          variant="subtle"
                          color="gray"
                          size="compact-sm"
                          onClick={() => void toggle(issue)}
                        >
                          {issue.dismissed ? t("checks.restore") : t("checks.dismiss")}
                        </Button>
                      </Group>
                    ))}
                  </Stack>
                </Stack>
              </Paper>
            ))
          )}
        </>
      )}
    </Stack>
  );
}

/** The thresholds of the checks; remembered for all trees. */
function Thresholds({ settings }: { settings: CheckSettings }) {
  const { t } = useTranslation();
  // Grows with "Defaults", so the fields start again from the saved values.
  const [resets, setResets] = useState(0);
  return (
    <Popover position="bottom-end" shadow="md" withinPortal>
      <Popover.Target>
        <Button variant="default" leftSection={<IconAdjustmentsHorizontal size={16} />}>
          {t("checks.thresholds")}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="xs" w={260} role="group" aria-label={t("checks.thresholds")}>
          {CHECK_SETTING_FIELDS.map((field) => (
            <NumberInput
              key={`${field}:${resets}`}
              label={t(`checks.settings.${field}`)}
              defaultValue={settings[field]}
              min={0}
              max={MAX_THRESHOLD}
              allowDecimal={false}
              allowNegative={false}
              rightSection={
                <Text size="xs" c="dimmed">
                  {t("checks.years")}
                </Text>
              }
              rightSectionWidth={64}
              onChange={(value) => {
                if (typeof value === "number" && value >= 0 && value <= MAX_THRESHOLD) {
                  checkSettings.set({ ...checkSettings.get(), [field]: value });
                }
              }}
            />
          ))}
          <Button
            variant="subtle"
            size="xs"
            onClick={() => {
              checkSettings.set(DEFAULT_CHECK_SETTINGS);
              setResets((count) => count + 1);
            }}
          >
            {t("checks.defaults")}
          </Button>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
