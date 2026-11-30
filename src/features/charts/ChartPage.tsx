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
import { IconFocusCentered, IconMinus, IconPlus } from "@tabler/icons-react";
import { select } from "d3-selection";
import { zoom, zoomIdentity, type ZoomBehavior } from "d3-zoom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useParams } from "react-router";
import { errorMessage, isAppError } from "../../api/errors";
import {
  familiesApi,
  MAX_GENERATIONS,
  type AncestorNode,
  type DescendantNode,
  type PersonBrief,
} from "../../api/families";
import { useBoxSettings } from "../family/boxSettings";
import { ViewHeader } from "../family/FamilyViewPage";
import { rememberFocus, useViewFocus } from "../family/focus";
import { PersonPanel } from "../family/PersonPanel";
import { usePersonActions } from "../family/usePersonActions";
import { useNameFormat } from "../people/names";
import { PersonEditor } from "../people/PersonEditor";
import { storedValue, useStoredValue } from "../settings/preferences";
import { useOpenTree } from "../trees/treeContext";
import classes from "./Chart.module.css";
import { ChartBox } from "./ChartBox";
import { fitTransform, layoutChart, type ChartKind } from "./layout";

const MIN_GENERATIONS = 2;
const DEFAULT_GENERATIONS = 4;

const parseGenerations = (value: unknown) =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= MIN_GENERATIONS &&
  value <= MAX_GENERATIONS
    ? value
    : undefined;

/** The number of generations, remembered for each chart (spec 6.11). */
const generationSettings = {
  ancestors: storedValue(
    "dzhins.chart.ancestors.generations",
    DEFAULT_GENERATIONS,
    parseGenerations,
  ),
  descendants: storedValue(
    "dzhins.chart.descendants.generations",
    DEFAULT_GENERATIONS,
    parseGenerations,
  ),
};

/** The ancestor or descendant chart of a person (spec 6.11). */
export function ChartPage({ kind }: { kind: ChartKind }) {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const { tree, ready } = useOpenTree();
  const { ready: known, focus, mainPerson, people } = useViewFocus(id);
  const generations = useStoredValue(generationSettings[kind]);
  const [creating, setCreating] = useState(false);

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
      w={130}
      label={t("charts.generations")}
      data={Array.from({ length: MAX_GENERATIONS - MIN_GENERATIONS + 1 }, (_, index) =>
        String(index + MIN_GENERATIONS),
      )}
      value={String(generations)}
      onChange={(value) => value && generationSettings[kind].set(Number(value))}
      allowDeselect={false}
    />
  );

  return (
    <Stack gap="md">
      <ViewHeader title={t(`nav.${kind}`)} people={people} base={`/${kind}`}>
        {generationPicker}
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
          key={`${tree.path}:${focus}`}
          kind={kind}
          path={tree.path}
          focus={focus}
          generations={generations}
          mainPerson={mainPerson}
          onCentre={(personId) => void navigate(`/${kind}/${personId}`)}
          onMissing={() => {
            rememberFocus(tree.path, null);
            void navigate(`/${kind}`, { replace: true });
          }}
        />
      )}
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
  mainPerson,
  onCentre,
  onMissing,
}: {
  kind: ChartKind;
  path: string;
  focus: number;
  generations: number;
  mainPerson: number | null;
  onCentre: (personId: number) => void;
  onMissing: () => void;
}) {
  const { t } = useTranslation();
  const { revision } = useOpenTree();
  const settings = useBoxSettings();
  const nameFormat = useNameFormat();
  const [data, setData] = useState<{
    generations: number;
    root: AncestorNode | DescendantNode;
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [selected, setSelected] = useState(focus);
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
    const load = kind === "ancestors" ? familiesApi.ancestors : familiesApi.descendants;
    load(focus, generations)
      .then((root) => {
        if (cancelled) return;
        setData({ generations, root });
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

  const layout = useMemo(() => (data ? layoutChart(kind, data.root) : null), [kind, data]);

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
      .scaleExtent([0.05, 2.5])
      .clickDistance(4)
      .on("zoom", (event: { transform: { toString(): string } }) => {
        viewportRef.current?.setAttribute("transform", event.transform.toString());
      });
    const selection = select(svg);
    selection.call(behavior).on("dblclick.zoom", null);
    zoomRef.current = behavior;
    return () => {
      selection.on(".zoom", null);
    };
  }, [layout !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  const fit = useCallback(() => {
    const svg = svgRef.current;
    const behavior = zoomRef.current;
    if (!svg || !behavior || !layout) return;
    const { x, y, k } = fitTransform(layout.bounds, {
      width: svg.clientWidth,
      height: svg.clientHeight,
    });
    select(svg).call(behavior.transform, zoomIdentity.translate(x, y).scale(k));
  }, [layout]);

  // A new chart is fitted to the screen: another person (the chart is mounted again)
  // or another number of generations. After an edit the view keeps its place.
  const fittedFor = useRef<number | null>(null);
  useEffect(() => {
    if (!data || fittedFor.current === data.generations) return;
    fittedFor.current = data.generations;
    fit();
  }, [data, fit]);

  const zoomBy = (factor: number) => {
    const svg = svgRef.current;
    if (svg && zoomRef.current) select(svg).call(zoomRef.current.scaleBy, factor);
  };

  const onSelect = useCallback((person: PersonBrief) => setSelected(person.id), []);
  const onOpen = useCallback((person: PersonBrief) => centre.current(person.id), []);

  if (error !== null) {
    return (
      <Alert color="red" role="alert">
        {errorMessage(t, error)}
      </Alert>
    );
  }
  if (!layout) {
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
            {layout.links.map((link) => (
              <path key={link.key} d={link.path} className={classes.link} />
            ))}
            {layout.boxes.map((box) => (
              <ChartBox
                key={box.key}
                box={box}
                height={layout.boxHeight}
                moreAt={kind === "ancestors" ? "right" : "bottom"}
                selected={box.person.id === selected}
                settings={settings}
                nameFormat={nameFormat}
                onSelect={onSelect}
                onOpen={onOpen}
                onMenu={actions.openMenu}
              />
            ))}
          </g>
        </svg>
        <Stack gap={4} className={classes.controls}>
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
          onSelect={setSelected}
          onCentre={onCentre}
          onEdit={actions.edit}
        />
      </div>
      {actions.elements}
    </div>
  );
}
