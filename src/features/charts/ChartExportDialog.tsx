import {
  Alert,
  Button,
  Checkbox,
  Group,
  Modal,
  Radio,
  SegmentedControl,
  Select,
  Stack,
  Text,
} from "@mantine/core";
import { IconCircleCheck, IconDeviceFloppy } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { pickSaveFile } from "../../api/dialogs";
import { errorMessage } from "../../api/errors";
import { exportsApi, textBase64 } from "../../api/exports";
import type { OpenTree } from "../../api/trees";
import { useFormatDate } from "../dates/dateFormat";
import type { ClanIndex } from "../clans/useClans";
import { useBoxSettings } from "../family/boxSettings";
import { dataUrlsOf } from "../media/dataUrls";
import { useNameFormat } from "../people/names";
import { pdfBase64 } from "../reports/pdf";
import { fileNamePart, joinPath } from "../trees/paths";
import {
  chartPdf,
  FIT_PAPERS,
  MAX_PAGES,
  pagesWithContent,
  planPages,
  plannedPages,
  pngSize,
  TILE_PAPERS,
  TILE_SCALES,
  type Paper,
  type PdfLayout,
} from "./chartPages";
import {
  exportDrawing,
  photoUrl,
  svgOf,
  type DrawingOptions,
  type ExportChart,
} from "./exportDrawing";
import type { ChartKind } from "./layout";
import { pngBase64 } from "./png";

const FORMATS = ["pdf", "png", "svg"] as const;
type Format = (typeof FORMATS)[number];
type PdfMode = PdfLayout["mode"];
const PNG_SCALES = [1, 2, 4] as const;

export interface ChartExportDialogProps {
  opened: boolean;
  onClose: () => void;
  kind: ChartKind;
  chart: ExportChart;
  clans: ClanIndex | null;
  /** The person in the centre. */
  centre: number;
  /** The person the chart is of, as the settings write names. */
  personName: string;
  tree: OpenTree;
}

/** Printing and exporting a chart as PDF, PNG or SVG (spec 7.5). */
export function ChartExportDialog({
  opened,
  onClose,
  kind,
  chart,
  clans,
  centre,
  personName,
  tree,
}: ChartExportDialogProps) {
  const { t, i18n } = useTranslation();
  const settings = useBoxSettings();
  const nameFormat = useNameFormat();
  const formatDate = useFormatDate();
  const [format, setFormat] = useState<Format>("pdf");
  const [mode, setMode] = useState<PdfMode>("fit");
  const [fitPaper, setFitPaper] = useState<Paper>("A4");
  const [tilePaper, setTilePaper] = useState<Paper>("A4");
  const [landscape, setLandscape] = useState(true);
  const [percent, setPercent] = useState(100);
  const [pngScale, setPngScale] = useState(2);
  const [withTitle, setWithTitle] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const title = t(`charts.export.title.${kind}`, { name: personName });
  const number = (value: number, digits = 0) =>
    new Intl.NumberFormat(i18n.resolvedLanguage === "en" ? "en" : "bg", {
      maximumFractionDigits: digits,
    }).format(value);

  const options = (photos: ReadonlyMap<string, string>, marriageSign: string): DrawingOptions => {
    const now = new Date();
    const today = formatDate({
      kind: "plain",
      start: { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() },
    });
    return {
      t,
      settings,
      nameFormat,
      clansOf: (personId) => clans?.of(personId) ?? [],
      centre,
      photos,
      marriageSign,
      title: withTitle ? { title, footer: `${tree.name} · ${today}` } : null,
    };
  };
  const layout: PdfLayout =
    mode === "fit"
      ? { mode, paper: fitPaper }
      : mode === "poster"
        ? { mode }
        : { mode, paper: tilePaper, landscape, percent };

  // The size of the drawing does not depend on the photos: measured without them.
  const measured = useMemo(
    () => (opened ? exportDrawing(chart, options(new Map(), "∞")) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [opened, chart, withTitle, settings, nameFormat],
  );
  const summary = useMemo((): { text: string; blocked: boolean } => {
    if (!measured) return { text: "", blocked: false };
    if (format === "svg") return { text: t("charts.export.info.svg"), blocked: false };
    if (format === "png") {
      const size = pngSize(measured, pngScale);
      const text = t("charts.export.info.png", {
        width: number(size.width),
        height: number(size.height),
      });
      return size.scale < pngScale
        ? {
            text: `${text} ${t("charts.export.info.pngSmaller", { scale: number(size.scale, 2) })}`,
            blocked: false,
          }
        : { text, blocked: false };
    }
    const plan = planPages(measured, layout);
    const scale = number(plan.scale * 100);
    if (layout.mode === "fit") {
      return {
        text: t("charts.export.info.fit", {
          paper: layout.paper,
          orientation: t(
            `charts.export.orientations.${measured.width > measured.height ? "landscape" : "portrait"}`,
          ),
          percent: scale,
        }),
        blocked: false,
      };
    }
    if (layout.mode === "poster") {
      const page = plan.pages[0];
      const cm = (points: number) => number((points / 72) * 2.54);
      const text = t("charts.export.info.poster", {
        width: cm(page?.width ?? 0),
        height: cm(page?.height ?? 0),
      });
      return plan.scale < 1
        ? {
            text: `${text} ${t("charts.export.info.posterSmaller", { percent: scale })}`,
            blocked: false,
          }
        : { text, blocked: false };
    }
    const planned = plannedPages(plan);
    if (planned > MAX_PAGES) {
      return {
        text: t("charts.export.info.tooMany", { count: planned, max: MAX_PAGES }),
        blocked: true,
      };
    }
    const count = pagesWithContent(measured, plan).length;
    return {
      text: t("charts.export.info.tiles", { count, columns: plan.columns, rows: plan.rows }),
      blocked: false,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measured, format, pngScale, mode, fitPaper, tilePaper, landscape, percent, t]);

  const save = async () => {
    setError(null);
    setSaved(null);
    const file = `${tree.name} - ${fileNamePart(t(`charts.export.file.${kind}`, { name: personName }))}.${format}`;
    const path = await pickSaveFile(
      joinPath(tree.folder, file),
      t(`charts.export.filter.${format}`),
      format,
    );
    if (!path) return;
    setBusy(true);
    try {
      const urls =
        settings.photo && chart.kind === "boxes"
          ? chart.layout.boxes.map(photoUrl).filter((url): url is string => url !== null)
          : [];
      const photos = urls.length > 0 ? await dataUrlsOf(urls) : new Map<string, string>();
      // Roboto, the font of the PDF, has no "⚭".
      const drawing = exportDrawing(chart, options(photos, format === "pdf" ? "∞" : "⚭"));
      let data: string;
      if (format === "pdf") {
        data = await pdfBase64(
          chartPdf(drawing, layout, title, (page, index, count) =>
            t("charts.export.pageLabel", {
              title,
              row: page.row,
              column: page.column,
              page: index + 1,
              pages: count,
            }),
          ),
        );
      } else if (format === "png") {
        const size = pngSize(drawing, pngScale);
        data = await pngBase64(svgOf(drawing), size.width, size.height);
      } else {
        data = textBase64(svgOf(drawing));
      }
      await exportsApi.save(path, data);
      setSaved(path);
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t("charts.export.dialogTitle")} size="lg">
      <Stack gap="sm">
        <SegmentedControl
          aria-label={t("charts.export.format")}
          value={format}
          onChange={(value) => {
            setFormat(value as Format);
            setSaved(null);
          }}
          data={FORMATS.map((value) => ({ value, label: t(`charts.export.formats.${value}`) }))}
          disabled={busy}
        />
        {format === "pdf" && (
          <Radio.Group
            label={t("charts.export.pages")}
            value={mode}
            onChange={(value) => setMode(value as PdfMode)}
          >
            <Stack gap="xs" mt={4}>
              <Radio value="fit" label={t("charts.export.modes.fit")} disabled={busy} />
              {mode === "fit" && (
                <Select
                  pl="xl"
                  w={220}
                  aria-label={t("charts.export.paper")}
                  data={FIT_PAPERS.map((paper) => paper)}
                  value={fitPaper}
                  onChange={(value) => value && setFitPaper(value as Paper)}
                  allowDeselect={false}
                  disabled={busy}
                />
              )}
              <Radio value="poster" label={t("charts.export.modes.poster")} disabled={busy} />
              <Radio value="tiles" label={t("charts.export.modes.tiles")} disabled={busy} />
              {mode === "tiles" && (
                <Group pl="xl" gap="sm" align="flex-end">
                  <Select
                    w={90}
                    label={t("charts.export.paper")}
                    data={TILE_PAPERS.map((paper) => paper)}
                    value={tilePaper}
                    onChange={(value) => value && setTilePaper(value as Paper)}
                    allowDeselect={false}
                    disabled={busy}
                  />
                  <Select
                    w={130}
                    label={t("charts.export.orientation")}
                    data={(["portrait", "landscape"] as const).map((value) => ({
                      value,
                      label: t(`charts.export.orientations.${value}`),
                    }))}
                    value={landscape ? "landscape" : "portrait"}
                    onChange={(value) => setLandscape(value === "landscape")}
                    allowDeselect={false}
                    disabled={busy}
                  />
                  <Select
                    w={110}
                    label={t("charts.export.scale")}
                    data={TILE_SCALES.map((value) => ({
                      value: String(value),
                      label: `${value} %`,
                    }))}
                    value={String(percent)}
                    onChange={(value) => value && setPercent(Number(value))}
                    allowDeselect={false}
                    disabled={busy}
                  />
                </Group>
              )}
            </Stack>
          </Radio.Group>
        )}
        {format === "png" && (
          <Select
            w={130}
            label={t("charts.export.scale")}
            data={PNG_SCALES.map((value) => ({ value: String(value), label: `${value}×` }))}
            value={String(pngScale)}
            onChange={(value) => value && setPngScale(Number(value))}
            allowDeselect={false}
            disabled={busy}
          />
        )}
        <Checkbox
          label={t("charts.export.withTitle")}
          description={t("charts.export.withTitleHint")}
          checked={withTitle}
          onChange={(event) => setWithTitle(event.currentTarget.checked)}
          disabled={busy}
        />
        <Text size="sm" c={summary.blocked ? "red" : "dimmed"} role="status">
          {summary.text}
        </Text>
        {format === "pdf" && (
          <Text size="xs" c="dimmed">
            {t("charts.export.printHint")}
          </Text>
        )}
        {error && <Alert color="red">{error}</Alert>}
        {saved && (
          <Alert color="green" icon={<IconCircleCheck size={18} />}>
            <Group justify="space-between" wrap="nowrap">
              <Text size="sm">{t("charts.export.saved", { path: saved })}</Text>
              <Button size="xs" variant="default" onClick={() => void exportsApi.open(saved)}>
                {t("charts.export.open")}
              </Button>
            </Group>
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={busy}>
            {t("charts.export.close")}
          </Button>
          <Button
            leftSection={<IconDeviceFloppy size={16} />}
            onClick={() => void save()}
            loading={busy}
            disabled={summary.blocked}
          >
            {t("charts.export.save")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
