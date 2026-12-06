import {
  Alert,
  Button,
  Center,
  Checkbox,
  Group,
  Loader,
  NumberInput,
  Paper,
  SegmentedControl,
  Select,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { IconCircleCheck, IconFileTypePdf } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router";
import { pickSaveFile } from "../../api/dialogs";
import { errorMessage } from "../../api/errors";
import { familiesApi, type FamilyBrief, type PersonBrief } from "../../api/families";
import { mediaUrls } from "../../api/media";
import { peopleApi } from "../../api/people";
import { REPORT_KINDS, reportsApi, type ReportKind } from "../../api/reports";
import type { OpenTree } from "../../api/trees";
import { useFormatDate } from "../dates/dateFormat";
import { formatName, useNameFormat } from "../people/names";
import { PersonPicker } from "../people/PersonPicker";
import { usePeopleIndex } from "../people/usePeopleIndex";
import { useOpenTree } from "../trees/treeContext";
import { fileNamePart, joinPath } from "../trees/paths";
import { pdfBase64 } from "./pdf";
import {
  ancestorsDoc,
  descendantsDoc,
  familyDoc,
  profileDoc,
  type ReportContext,
  withText,
} from "./reportDocs";

const DEFAULT_GENERATIONS: Record<"ancestors" | "descendants", number> = {
  ancestors: 4,
  descendants: 3,
};

const isKind = (value: string | null): value is ReportKind =>
  (REPORT_KINDS as readonly string[]).includes(value ?? "");

/** The profile photo as a data URL, or null if it cannot be read. */
async function photoData(person: PersonBrief): Promise<string | null> {
  if (!person.photo) return null;
  try {
    const response = await fetch(mediaUrls.avatar(person.photo.key, person.photo.crop));
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/** PDF reports: profile, family group sheet, ancestors, descendants (spec 7.4). */
export function ReportsPage() {
  const { tree, ready } = useOpenTree();
  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree) return <Navigate to="/" replace />;
  return <ReportsForm key={tree.path} tree={tree} />;
}

function ReportsForm({ tree }: { tree: OpenTree }) {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const formatDate = useFormatDate();
  const nameFormat = useNameFormat();
  const people = usePeopleIndex();
  const initialKind = params.get("kind");
  const initialPerson = Number(params.get("person")) || undefined;
  const [kind, setKind] = useState<ReportKind>(isKind(initialKind) ? initialKind : "profile");
  const [person, setPerson] = useState<number | null | undefined>(initialPerson);
  const [couples, setCouples] = useState<FamilyBrief[] | null>(null);
  const [couple, setCouple] = useState<number | null>(null);
  const [generations, setGenerations] = useState(DEFAULT_GENERATIONS);
  const [hideLiving, setHideLiving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  // Without a person in the link, the report starts from the main person.
  useEffect(() => {
    if (person !== undefined) return;
    let cancelled = false;
    peopleApi
      .mainPerson()
      .then((id) => {
        if (!cancelled) setPerson((current) => (current === undefined ? id : current));
      })
      .catch(() => {
        if (!cancelled) setPerson((current) => (current === undefined ? null : current));
      });
    return () => {
      cancelled = true;
    };
  }, [person]);

  // The couples of the person, for the family group sheet.
  useEffect(() => {
    if (kind !== "family" || person == null) return;
    let cancelled = false;
    familiesApi
      .ofPerson(person)
      .then((family) => {
        if (cancelled) return;
        setCouples(family.couples);
        setCouple((current) =>
          family.couples.some((c) => c.id === current) ? current : (family.couples[0]?.id ?? null),
        );
      })
      .catch(() => {
        if (!cancelled) setCouples([]);
      });
    return () => {
      cancelled = true;
    };
  }, [kind, person]);

  const chosen = person ?? null;
  const personName = (brief: PersonBrief) =>
    formatName(brief.name, nameFormat) || t("people.unnamed");
  const coupleLabel = (family: FamilyBrief) => {
    const partner = [family.partner1, family.partner2].find((p) => p && p.id !== chosen);
    const date = formatDate(family.date);
    const label = partner ? withText(personName(partner), t) : t("reports.coupleAlone");
    return date ? `${label} (${date})` : label;
  };

  const save = async () => {
    setError(null);
    setSaved(null);
    if (chosen === null) {
      setError(t("reports.noPerson"));
      return;
    }
    if (kind === "family" && couple === null) {
      setError(t("reports.noCouples"));
      return;
    }
    const name = people?.byId.get(chosen)?.name ?? "";
    const file = `${tree.name} - ${fileNamePart(t(`reports.file.${kind}`, { name }))}.pdf`;
    const path = await pickSaveFile(joinPath(tree.folder, file), t("reports.filter"), "pdf");
    if (!path) return;
    setBusy(true);
    try {
      const now = new Date();
      const ctx: ReportContext = {
        t,
        formatDate,
        formatName: (fields) => formatName(fields, nameFormat),
        hideLiving,
        treeName: tree.name,
        created: formatDate({
          kind: "plain",
          start: { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() },
        }),
      };
      let doc;
      switch (kind) {
        case "profile": {
          const report = await reportsApi.profile(chosen);
          const subject = report.person.person;
          const photo = hideLiving && !subject.deceased ? null : await photoData(subject);
          doc = profileDoc(report, { ...ctx, photo });
          break;
        }
        case "family":
          doc = familyDoc(await reportsApi.family(couple as number), ctx);
          break;
        case "ancestors":
          doc = ancestorsDoc(await reportsApi.ancestors(chosen, generations.ancestors), ctx);
          break;
        case "descendants":
          doc = descendantsDoc(await reportsApi.descendants(chosen, generations.descendants), ctx);
          break;
      }
      await reportsApi.save(path, await pdfBase64(doc));
      setSaved(path);
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="md" maw={640}>
      <Title order={2}>{t("nav.reports")}</Title>
      <Paper withBorder p="md">
        <Stack gap="sm">
          <SegmentedControl
            aria-label={t("reports.kind")}
            value={kind}
            onChange={(value) => {
              setKind(value as ReportKind);
              setSaved(null);
              setError(null);
            }}
            data={REPORT_KINDS.map((value) => ({ value, label: t(`reports.kinds.${value}`) }))}
            disabled={busy}
          />
          {people ? (
            <PersonPicker
              label={t("reports.person")}
              value={chosen}
              onChange={(id) => {
                setPerson(id);
                setSaved(null);
              }}
              people={people}
            />
          ) : (
            <Loader size="sm" />
          )}
          {kind === "family" &&
            chosen !== null &&
            (couples === null ? (
              <Loader size="sm" />
            ) : couples.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t("reports.noCouples")}
              </Text>
            ) : (
              <Select
                label={t("reports.couple")}
                value={couple === null ? null : String(couple)}
                onChange={(value) => setCouple(value === null ? null : Number(value))}
                data={couples.map((family) => ({
                  value: String(family.id),
                  label: coupleLabel(family),
                }))}
                allowDeselect={false}
                disabled={busy}
              />
            ))}
          {(kind === "ancestors" || kind === "descendants") && (
            <NumberInput
              label={t("reports.generations")}
              value={generations[kind]}
              onChange={(value) =>
                setGenerations((current) => ({
                  ...current,
                  [kind]: typeof value === "number" ? value : DEFAULT_GENERATIONS[kind],
                }))
              }
              min={2}
              max={10}
              clampBehavior="strict"
              allowDecimal={false}
              w={160}
              disabled={busy}
            />
          )}
          <Checkbox
            label={t("reports.hideLiving")}
            description={t("reports.hideLivingHint")}
            checked={hideLiving}
            onChange={(e) => setHideLiving(e.currentTarget.checked)}
            disabled={busy}
          />
          {error && <Alert color="red">{error}</Alert>}
          <Group>
            <Button
              leftSection={<IconFileTypePdf size={16} />}
              onClick={() => void save()}
              loading={busy}
            >
              {t("reports.save")}
            </Button>
          </Group>
        </Stack>
      </Paper>
      {saved && (
        <Alert color="green" icon={<IconCircleCheck size={18} />}>
          <Group justify="space-between" wrap="nowrap">
            <Text size="sm">{t("reports.saved", { path: saved })}</Text>
            <Button size="xs" variant="default" onClick={() => void reportsApi.open(saved)}>
              {t("reports.open")}
            </Button>
          </Group>
        </Alert>
      )}
    </Stack>
  );
}
