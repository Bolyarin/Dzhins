import {
  ActionIcon,
  Alert,
  Button,
  Center,
  Loader,
  Paper,
  Select,
  Stack,
  Text,
  Tooltip,
} from "@mantine/core";
import { IconFocusCentered, IconMinus, IconPlus, IconPrinter } from "@tabler/icons-react";
import { select } from "d3-selection";
import { zoom, zoomIdentity, zoomTransform, type ZoomBehavior } from "d3-zoom";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useParams } from "react-router";
import { errorMessage, isAppError } from "../../api/errors";
import {
  familiesApi,
  type AncestorNode,
  type DescendantNode,
  type PersonBrief,
  type WholeTree,
} from "../../api/families";
import { useBoxSettings } from "../family/boxSettings";
import { ViewHeader } from "../family/FamilyViewPage";
import { rememberFocus, useViewFocus } from "../family/focus";
import { useClans } from "../clans/useClans";
import { PersonPanel } from "../family/PersonPanel";
import { useBlink, useShowPerson, type ShowPerson, type ShowRequest } from "../family/showPerson";
import { usePersonActions } from "../family/usePersonActions";
import { formatName, useNameFormat } from "../people/names";
import { PersonEditor } from "../people/PersonEditor";
import { SelectionBar } from "../selection/SelectionBar";
import { useSelection } from "../selection/selectionContext";
import { useStoredValue } from "../settings/preferences";
import { directionSettings, SIDES } from "./direction";
import { GENERATION_CHOICES, generationSettings } from "./generations";
import { useOpenTree } from "../trees/treeContext";
import classes from "./Chart.module.css";
import { CentreBadge } from "./CentreBadge";
import { ChartBox } from "./ChartBox";
import { ChartExportDialog } from "./ChartExportDialog";
import { nearestCopy } from "./copies";
import type { ExportChart } from "./exportDrawing";
import { FAN_CENTRE_FRAME, layoutFan } from "./fan";
import { layoutWhole } from "./whole";
import { FanPlace } from "./FanPlace";
import {
  BOX_WIDTH,
  fitTransform,
  layoutChart,
  layoutHourglass,
  overlaps,
  type Area,
  type ChartKind,
  type ChartLayout,
  type Side,
  type TreeChartKind,
} from "./layout";

/** Smallest zoom: enough to fit 10 full generations (a bigger whole tree goes further). */
const MIN_SCALE = 0.01;
/** Below this zoom the whole tree is not fitted when it opens (spec 6.13). */
const READABLE_SCALE = 0.5;
/** Around this zoom only the boxes are drawn, without texts and photos. */
const DETAIL_SCALE = 0.4;

/** What a chart shows, as the Rust side gives it. */
type ChartData =
  | { kind: TreeChartKind; root: AncestorNode | DescendantNode }
  | { kind: "hourglass"; ancestors: AncestorNode; descendants: DescendantNode }
  | { kind: "fan"; root: AncestorNode }
  | { kind: "whole"; tree: WholeTree };

async function loadChart(kind: ChartKind, focus: number, generations: number): Promise<ChartData> {
  switch (kind) {
    case "ancestors":
    case "fan":
      return { kind, root: await familiesApi.ancestors(focus, generations) };
    case "descendants":
      return { kind, root: await familiesApi.descendants(focus, generations) };
    case "hourglass": {
      const [ancestors, descendants] = await Promise.all([
        familiesApi.ancestors(focus, generations),
        familiesApi.descendants(focus, generations),
      ]);
      return { kind, ancestors, descendants };
    }
    case "whole":
      return { kind, tree: await familiesApi.wholeTree(focus) };
  }
}

/** The ancestor, descendant, hourglass or fan chart of a person (spec 6.11, 6.12). */
export function ChartPage({ kind }: { kind: ChartKind }) {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const { tree, ready } = useOpenTree();
  const { ready: known, focus, mainPerson, people } = useViewFocus(id);
  // The whole tree has no number of generations (spec 6.13).
  const generationSetting = generationSettings[kind === "whole" ? "ancestors" : kind];
  const generations = useStoredValue(generationSetting);
  // The fan has no direction (spec 6.1).
  const directionSetting = directionSettings[kind === "fan" ? "ancestors" : kind];
  const direction = useStoredValue(directionSetting);
  const [creating, setCreating] = useState(false);
  const show = useShowPerson(`/${kind}`, focus);

  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree) return <Navigate to="/" replace />;

  const generationPicker = (
    <Select
      className={classes.generations}
      label={t("charts.generations")}
      data={GENERATION_CHOICES}
      value={String(generations)}
      onChange={(value) => value && generationSetting.set(Number(value))}
      allowDeselect={false}
    />
  );
  const directionPicker = (
    <div data-direction>
      <Select
        className={classes.direction}
        label={t("charts.direction.label")}
        data={SIDES.map((side) => ({ value: side, label: t(`charts.direction.sides.${side}`) }))}
        value={direction}
        onChange={(value) => value && directionSetting.set(value)}
        allowDeselect={false}
      />
    </div>
  );

  return (
    <Stack gap="md" className={classes.page}>
      <ViewHeader
        title={t(`nav.${kind}`)}
        people={people}
        onGoTo={show.goTo}
        centre={known ? focus : "loading"}
      >
        {kind !== "whole" && generationPicker}
        {kind !== "fan" && directionPicker}
      </ViewHeader>
      {!known ? (
        <Center h={200}>
          <Loader />
        </Center>
      ) : focus === null ? (
        <Paper withBorder p="xl">
          <Stack align="center" gap="sm">
            <Text c="dimmed">{t("familyView.empty")}</Text>
            <Button leftSection={<IconPlus size={16} />} onClick={() => setCreating(true)}>
              {t("familyView.addFirst")}
            </Button>
          </Stack>
        </Paper>
      ) : (
        <Chart
          // Another chart, tree or person: a fresh chart (no data of the old one).
          key={`${kind}:${tree.path}:${focus}`}
          kind={kind}
          path={tree.path}
          focus={focus}
          generations={generations}
          direction={direction}
          mainPerson={mainPerson}
          total={people?.options.length ?? 0}
          show={show}
          onCentre={(personId) => void navigate(`/${kind}/${personId}`)}
          onMissing={() => {
            rememberFocus(tree.path, null);
            void navigate(`/${kind}`, { replace: true });
          }}
        />
      )}
      <SelectionBar />
      <PersonEditor
        opened={creating}
        personId={null}
        onClose={() => setCreating(false)}
        onOpenPerson={() => setCreating(false)}
      />
    </Stack>
  );
}

function Chart({
  kind,
  path,
  focus,
  generations,
  direction,
  mainPerson,
  total,
  show,
  onCentre,
  onMissing,
}: {
  kind: ChartKind;
  path: string;
  focus: number;
  generations: number;
  /** The side of the oldest generation (the fan ignores it). */
  direction: Side;
  mainPerson: number | null;
  /** How many people the tree has (the whole tree shows how many it holds). */
  total: number;
  /** The person to show without a new layout. */
  show: ShowPerson;
  onCentre: (personId: number) => void;
  onMissing: () => void;
}) {
  const { t } = useTranslation();
  const { tree, revision } = useOpenTree();
  const settings = useBoxSettings();
  // Chosen for a new tree (spec 4.4); `selected` is the one in the panel.
  const { selected: chosen, toggle } = useSelection();
  const [exporting, setExporting] = useState(false);
  const nameFormat = useNameFormat();
  const { index: clans } = useClans();
  const [data, setData] = useState<{ generations: number; chart: ChartData } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [selected, setSelected] = useState(focus);
  const [blink, startBlink] = useBlink();
  const svgRef = useRef<SVGSVGElement>(null);
  const viewportRef = useRef<SVGGElement>(null);
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const centre = useRef(onCentre);
  useEffect(() => {
    centre.current = onCentre;
  });
  const actions = usePersonActions({ mainPerson, centred: focus, onCentre });

  useEffect(() => {
    rememberFocus(path, focus);
  }, [path, focus]);

  useEffect(() => {
    let cancelled = false;
    loadChart(kind, focus, generations)
      .then((chart) => {
        if (cancelled) return;
        setData({ generations, chart });
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (isAppError(err) && err.code === "recordNotFound") onMissing();
        else setError(err);
      });
    return () => {
      cancelled = true;
    };
    // `onMissing` changes with every render of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, focus, generations, revision]);

  const layout = useMemo((): ChartLayout | null => {
    const chart = data?.chart;
    if (!chart || chart.kind === "fan") return null;
    if (chart.kind === "hourglass") {
      return layoutHourglass(chart.ancestors, chart.descendants, direction);
    }
    if (chart.kind === "whole") return layoutWhole(chart.tree, direction);
    return layoutChart(chart.kind, chart.root, direction);
  }, [data, direction]);
  const fan = useMemo(
    () => (data?.chart.kind === "fan" ? layoutFan(data.chart.root, data.generations) : null),
    [data],
  );
  const bounds = layout?.bounds ?? fan?.bounds ?? null;
  const exportChart = useMemo(
    (): ExportChart | null =>
      layout ? { kind: "boxes", layout } : fan ? { kind: "fan", fan } : null,
    [layout, fan],
  );
  const focusPerson =
    layout?.boxes.find((box) => box.person.id === focus)?.person ??
    fan?.places.find((place) => place.ring === 0)?.person ??
    null;
  const focusName = focusPerson
    ? formatName(focusPerson.name, nameFormat) || t("people.unnamed")
    : "";
  // The outline of the selected place is drawn again on top of its neighbours.
  const selectedPlace = fan?.places.find((place) => place.person?.id === selected);

  // Only the boxes near the visible part are in the page (null: all of them), so
  // zooming stays smooth with a thousand boxes. Far out all are drawn, without texts.
  const [drawn, setDrawn] = useState<Area | null>(null);
  const drawnRef = useRef<Area | null>(null);
  const shown = useMemo(() => {
    if (!layout || !drawn) return layout;
    return {
      ...layout,
      boxes: layout.boxes.filter((box) =>
        overlaps(drawn, { x0: box.x, y0: box.y, x1: box.x + BOX_WIDTH, y1: box.y + box.height }),
      ),
      links: layout.links.filter((link) => overlaps(drawn, link.area)),
    };
  }, [layout, drawn]);

  // Panning and zooming change only the transform of one group, not React state, so
  // even 1023 boxes move smoothly.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const behavior = zoom<SVGSVGElement, unknown>()
      // The visible area in pixels (d3's default reads SVG lengths).
      .extent(() => [
        [0, 0],
        [Math.max(1, svg.clientWidth), Math.max(1, svg.clientHeight)],
      ])
      // d3's default filter, plus: only real window events (d3 needs `view`).
      .filter(
        (event: MouseEvent) =>
          (!event.ctrlKey || event.type === "wheel") && !event.button && event.view != null,
      )
      .scaleExtent([MIN_SCALE, 2.5])
      .clickDistance(4)
      .on(
        "zoom",
        (event: { transform: { x: number; y: number; k: number; toString(): string } }) => {
          viewportRef.current?.setAttribute("transform", event.transform.toString());
          const { x, y, k } = event.transform;
          const [width, height] = [svg.clientWidth, svg.clientHeight];
          if (width > 0 && height > 0) {
            const view = { x0: -x / k, y0: -y / k, x1: (width - x) / k, y1: (height - y) / k };
            const current = drawnRef.current;
            const outside =
              !current ||
              view.x0 < current.x0 ||
              view.y0 < current.y0 ||
              view.x1 > current.x1 ||
              view.y1 > current.y1;
            // Zoomed in a lot since the last drawing: draw fewer boxes.
            const tooBig =
              current !== null &&
              (current.x1 - current.x0) * (current.y1 - current.y0) >
                16 * (view.x1 - view.x0) * (view.y1 - view.y0);
            if (outside || tooBig) {
              const [marginX, marginY] = [view.x1 - view.x0, view.y1 - view.y0];
              const next = {
                x0: view.x0 - marginX,
                y0: view.y0 - marginY,
                x1: view.x1 + marginX,
                y1: view.y1 + marginY,
              };
              drawnRef.current = next;
              setDrawn(next);
            }
          }
          // Far out the texts cannot be read anyway; drawing only the boxes keeps
          // zooming smooth with a thousand of them.
          // A little apart, so zooming around the limit does not flicker.
          const detail =
            svg.dataset.detail === "boxes"
              ? k >= DETAIL_SCALE
                ? "full"
                : "boxes"
              : k < DETAIL_SCALE * 0.85
                ? "boxes"
                : "full";
          if (svg.dataset.detail !== detail) svg.dataset.detail = detail;
        },
      );
    const selection = select(svg);
    selection.call(behavior).on("dblclick.zoom", null);
    zoomRef.current = behavior;
    return () => {
      selection.on(".zoom", null);
    };
  }, [bounds !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  // A whole tree of thousands can be wider than the smallest zoom shows: zooming out
  // goes as far as fitting it.
  useEffect(() => {
    const svg = svgRef.current;
    const behavior = zoomRef.current;
    if (!svg || !behavior || !bounds) return;
    const { k } = fitTransform(bounds, { width: svg.clientWidth, height: svg.clientHeight });
    behavior.scaleExtent([Math.min(MIN_SCALE, k), 2.5]);
  }, [bounds]);

  const fit = useCallback(() => {
    const svg = svgRef.current;
    const behavior = zoomRef.current;
    if (!svg || !behavior || !bounds) return;
    const { x, y, k } = fitTransform(bounds, {
      width: svg.clientWidth,
      height: svg.clientHeight,
    });
    select(svg).call(behavior.transform, zoomIdentity.translate(x, y).scale(k));
  }, [bounds]);

  // A new chart is fitted to the screen: another person (the chart is mounted again)
  // or another number of generations or direction. After an edit the view keeps its place.
  // A whole tree too big to read when fitted shows the person in the normal size instead.
  const fittedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!data) return;
    const shape = `${data.generations}:${direction}`;
    if (fittedFor.current === shape) return;
    fittedFor.current = shape;
    const svg = svgRef.current;
    const behavior = zoomRef.current;
    const person = layout?.boxes.find((box) => box.person.id === focus);
    if (kind === "whole" && svg && behavior && bounds && person) {
      const viewport = { width: svg.clientWidth, height: svg.clientHeight };
      if (fitTransform(bounds, viewport).k < READABLE_SCALE) {
        const x = viewport.width / 2 - (person.x + BOX_WIDTH / 2);
        const y = viewport.height / 2 - (person.y + person.height / 2);
        select(svg).call(behavior.transform, zoomIdentity.translate(x, y));
        return;
      }
    }
    fit();
  }, [data, direction, fit, kind, layout, bounds, focus]);

  // "Go to person" and "In tree" (spec 6.1), after the chart is fitted: it moves to the
  // person in the same zoom. The fan moves only if the place is outside the screen.
  const { request } = show;
  const drawing = error === null ? (layout ?? fan) : null;
  const [answered, setAnswered] = useState<ShowRequest | null>(null);
  if (request && drawing && request !== answered) {
    setAnswered(request);
    if (nearestCopy(drawing, request.personId, focus)) {
      setSelected(request.personId);
      startBlink(request.personId);
    }
  }
  const showRequested = useEffectEvent(() => {
    if (!request) return;
    const svg = svgRef.current;
    const point = drawing && nearestCopy(drawing, request.personId, focus);
    if (!point) {
      show.elsewhere();
      return;
    }
    if (svg && zoomRef.current) {
      const [x, y] = zoomTransform(svg).apply([point.x, point.y]);
      const visible = x >= 0 && y >= 0 && x <= svg.clientWidth && y <= svg.clientHeight;
      if (!fan || !visible) select(svg).call(zoomRef.current.translateTo, point.x, point.y);
    }
    show.done();
  });
  const loaded = error !== null || drawing !== null;
  useEffect(() => {
    if (request && loaded) showRequested();
  }, [request, loaded]);

  const zoomBy = (factor: number) => {
    const svg = svgRef.current;
    if (svg && zoomRef.current) select(svg).call(zoomRef.current.scaleBy, factor);
  };

  const onChoose = useCallback((person: PersonBrief) => toggle(person.id), [toggle]);
  const onSelect = useCallback((person: PersonBrief) => setSelected(person.id), []);
  const onOpen = useCallback((person: PersonBrief) => centre.current(person.id), []);

  if (error !== null) {
    return (
      <Alert color="red" role="alert">
        {errorMessage(t, error)}
      </Alert>
    );
  }
  if (!bounds) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }

  return (
    <div className={classes.layout}>
      <div className={classes.canvas}>
        <svg ref={svgRef} className={classes.svg} role="region" aria-label={t(`nav.${kind}`)}>
          <g ref={viewportRef}>
            {fan?.places.map((place) => (
              <FanPlace
                key={place.key}
                place={place}
                clans={place.person ? clans?.of(place.person.id) : undefined}
                selected={place.person?.id === selected}
                chosen={place.person !== null && chosen.has(place.person.id)}
                settings={settings}
                nameFormat={nameFormat}
                onChoose={onChoose}
                onSelect={onSelect}
                onOpen={onOpen}
                onMenu={actions.openMenu}
              />
            ))}
            {selectedPlace && <path d={selectedPlace.path} className={classes.fanSelection} />}
            {fan && (
              <>
                <path d={FAN_CENTRE_FRAME} className={classes.centreFrame} />
                <CentreBadge x={0} y={-79} anchor="middle" />
              </>
            )}
            {shown?.links.map((link) => (
              <path key={link.key} d={link.path} className={classes.link} />
            ))}
            {shown?.boxes.map((box) => (
              <ChartBox
                key={box.key}
                box={box}
                clans={clans?.of(box.person.id)}
                selected={box.person.id === selected}
                chosen={chosen.has(box.person.id)}
                central={box.person.id === focus}
                settings={settings}
                nameFormat={nameFormat}
                onChoose={onChoose}
                onSelect={onSelect}
                onOpen={onOpen}
                onMenu={actions.openMenu}
              />
            ))}
            {/* Over the neighbours; every copy of the person blinks. */}
            {blink &&
              layout?.boxes
                .filter((box) => box.person.id === blink.personId)
                .map((box) => (
                  <rect
                    key={`${blink.turn}:${box.key}`}
                    x={box.x}
                    y={box.y}
                    width={BOX_WIDTH}
                    height={box.height}
                    rx={10}
                    className={classes.blink}
                    data-blink={blink.personId}
                  />
                ))}
            {blink &&
              fan?.places
                .filter((place) => place.person?.id === blink.personId)
                .map((place) => (
                  <path
                    key={`${blink.turn}:${place.key}`}
                    d={place.path}
                    className={classes.blink}
                    data-blink={blink.personId}
                  />
                ))}
          </g>
        </svg>
        {kind === "whole" && layout && (
          <Text size="xs" c="dimmed" className={classes.count}>
            {t("charts.wholeCount", { count: total, shown: layout.boxes.length })}
          </Text>
        )}
        <Stack gap={4} className={classes.controls}>
          <Tooltip label={t("charts.export.button")} position="left">
            <ActionIcon
              variant="default"
              size="lg"
              mb={8}
              aria-label={t("charts.export.button")}
              onClick={() => setExporting(true)}
            >
              <IconPrinter size={18} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t("charts.zoomIn")} position="left">
            <ActionIcon
              variant="default"
              size="lg"
              aria-label={t("charts.zoomIn")}
              onClick={() => zoomBy(1.25)}
            >
              <IconPlus size={18} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t("charts.zoomOut")} position="left">
            <ActionIcon
              variant="default"
              size="lg"
              aria-label={t("charts.zoomOut")}
              onClick={() => zoomBy(0.8)}
            >
              <IconMinus size={18} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t("charts.fit")} position="left">
            <ActionIcon variant="default" size="lg" aria-label={t("charts.fit")} onClick={fit}>
              <IconFocusCentered size={18} />
            </ActionIcon>
          </Tooltip>
        </Stack>
      </div>
      <div className={classes.panel}>
        <PersonPanel
          personId={selected}
          isMain={selected === mainPerson}
          centred={focus}
          onSelect={setSelected}
          onCentre={onCentre}
          onEdit={actions.edit}
          clans={clans}
        />
      </div>
      {actions.elements}
      {exportChart && tree && (
        <ChartExportDialog
          opened={exporting}
          onClose={() => setExporting(false)}
          kind={kind}
          chart={exportChart}
          clans={clans}
          centre={focus}
          personName={focusName}
          tree={tree}
        />
      )}
    </div>
  );
}
