import {
  Alert,
  Box,
  Button,
  Center,
  Checkbox,
  Group,
  Loader,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { IconCrosshair, IconPlus } from "@tabler/icons-react";
import type { TFunction } from "i18next";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useParams } from "react-router";
import { errorMessage, isAppError } from "../../api/errors";
import {
  familiesApi,
  type ChildRelation,
  type FamilyBrief,
  type PersonBrief,
  type PersonFamily,
  type RelativeKind,
  type SiblingBrief,
} from "../../api/families";
import { useFormatDate } from "../dates/dateFormat";
import { relationNote } from "../families/relatives";
import { formatName, useNameFormat } from "../people/names";
import { PersonEditor } from "../people/PersonEditor";
import { PersonPicker } from "../people/PersonPicker";
import type { PeopleIndex, PersonOption } from "../people/usePeopleIndex";
import { SelectionBar } from "../selection/SelectionBar";
import { useSelection } from "../selection/selectionContext";
import { useStoredValue } from "../settings/preferences";
import { useOpenTree } from "../trees/treeContext";
import classes from "./FamilyView.module.css";
import { rememberFocus, useViewFocus } from "./focus";
import { useClans } from "../clans/useClans";
import { PersonPanel } from "./PersonPanel";
import { EmptyBox, PersonBox } from "./PersonBox";
import { useBlink, useShowPerson, type ShowPerson } from "./showPerson";
import { siblingsSetting } from "./siblings";
import { usePersonActions } from "./usePersonActions";

/** The family view (spec 6.10): parents, the person with siblings and a partner, children. */
export function FamilyViewPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const { tree, ready } = useOpenTree();
  const { ready: known, focus, mainPerson, people } = useViewFocus(id);
  const [creating, setCreating] = useState(false);
  const showSiblings = useStoredValue(siblingsSetting);
  const show = useShowPerson("/family", focus);

  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree) return <Navigate to="/" replace />;
  if (!known) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }

  return (
    <Stack gap="md">
      <ViewHeader title={t("nav.family")} people={people} onGoTo={show.goTo} centre={focus}>
        {focus !== null && (
          <div className={classes.siblingsToggle}>
            <Checkbox
              label={t("relatives.siblings")}
              checked={showSiblings}
              onChange={(event) => siblingsSetting.set(event.currentTarget.checked)}
            />
          </div>
        )}
      </ViewHeader>

      {focus === null ? (
        <Paper withBorder p="xl">
          <Stack align="center" gap="sm">
            <Text c="dimmed">{t("familyView.empty")}</Text>
            <Button leftSection={<IconPlus size={16} />} onClick={() => setCreating(true)}>
              {t("familyView.addFirst")}
            </Button>
          </Stack>
        </Paper>
      ) : (
        <FamilyChart
          key={`${tree.path}:${focus}`}
          path={tree.path}
          focus={focus}
          mainPerson={mainPerson}
          showSiblings={showSiblings}
          show={show}
          onCentre={(personId) => void navigate(`/family/${personId}`)}
          onMissing={() => {
            rememberFocus(tree.path, null);
            void navigate("/family", { replace: true });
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

/** The title of a view with the person in the centre and "Go to person" (spec 6.1). */
export function ViewHeader({
  title,
  people,
  onGoTo,
  centre,
  children,
}: {
  title: string;
  people: PeopleIndex | null;
  onGoTo: (personId: number) => void;
  /** The person in the centre, null in an empty tree; without it there is no such line. */
  centre?: number | "loading" | null;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Group justify="space-between" align="flex-end" wrap="nowrap" className={classes.header}>
      <Box miw={0}>
        <Title order={2}>{title}</Title>
        {centre != null && (
          <CentreLine person={centre === "loading" ? undefined : people?.byId.get(centre)} />
        )}
      </Box>
      <Group gap="sm" align="flex-end" wrap="nowrap" flex="none">
        {children}
        {people && people.options.length > 0 && (
          <div className={classes.goTo}>
            <PersonPicker
              label={t("familyView.goTo")}
              placeholder={t("familyView.goToPlaceholder")}
              value={null}
              onChange={(personId) => personId !== null && onGoTo(personId)}
              people={people}
            />
          </div>
        )}
      </Group>
    </Group>
  );
}

/** "В центъра: Иван Петров · р. 1948"; an empty line while the person is not known. */
function CentreLine({ person }: { person: PersonOption | undefined }) {
  const { t } = useTranslation();
  return (
    <Group gap={6} wrap="nowrap" className={classes.centreLine}>
      {person && (
        <>
          <IconCrosshair size={16} className={classes.centreIcon} aria-hidden />
          <Text span inherit c="dimmed" className={classes.centreLabel}>
            {t("familyView.centreLabel")}
          </Text>
          <Text
            span
            inherit
            fw={600}
            truncate="end"
            title={person.years ? `${person.name} · ${person.years}` : person.name}
            className={classes.centreName}
          >
            {person.name}
          </Text>
          {person.years && (
            <Text span inherit c="dimmed" className={classes.centreYears}>
              {`· ${person.years}`}
            </Text>
          )}
        </>
      )}
    </Group>
  );
}

function FamilyChart({
  path,
  focus,
  mainPerson,
  showSiblings,
  show,
  onCentre,
  onMissing,
}: {
  path: string;
  focus: number;
  mainPerson: number | null;
  showSiblings: boolean;
  /** The person to show if on the screen. */
  show: ShowPerson;
  onCentre: (personId: number) => void;
  onMissing: () => void;
}) {
  const { t } = useTranslation();
  const { revision } = useOpenTree();
  const nameFormat = useNameFormat();
  const { index: clans } = useClans();
  const formatDate = useFormatDate();
  // Chosen for a new tree (spec 4.4); `selected` is the one in the panel.
  const { selected: chosen, toggle } = useSelection();
  const [family, setFamily] = useState<PersonFamily | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [parentIndex, setParentIndex] = useState(0);
  const [coupleIndex, setCoupleIndex] = useState(0);
  const [selected, setSelected] = useState(focus);
  const [blink, startBlink] = useBlink();
  const chartRef = useRef<HTMLDivElement>(null);
  const [siblingsShown, setSiblingsShown] = useState(showSiblings);
  if (siblingsShown !== showSiblings) {
    setSiblingsShown(showSiblings);
    // The selected box disappears: the selection goes back to the centre.
    if (!showSiblings && family?.siblings.some(({ person }) => person.id === selected)) {
      setSelected(focus);
    }
  }
  const actions = usePersonActions({ mainPerson, centred: focus, onCentre });

  useEffect(() => {
    rememberFocus(path, focus);
  }, [path, focus]);

  useEffect(() => {
    let cancelled = false;
    familiesApi
      .ofPerson(focus)
      .then((loaded) => {
        if (cancelled) return;
        setFamily(loaded);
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
  }, [focus, revision]);

  // "Go to person" and "In tree": a box on the screen blinks, anybody else is centred.
  const { request } = show;
  const showRequested = useEffectEvent(() => {
    if (!request) return;
    const box = chartRef.current?.querySelector(`[data-person="${request.personId}"]`);
    if (!box) {
      show.elsewhere();
      return;
    }
    box.scrollIntoView({ block: "nearest" });
    setSelected(request.personId);
    startBlink(request.personId);
    show.done();
  });
  const loaded = error !== null || family?.person.id === focus;
  useEffect(() => {
    if (request && loaded) showRequested();
  }, [request, loaded]);

  if (error !== null) {
    return (
      <Alert color="red" role="alert">
        {errorMessage(t, error)}
      </Alert>
    );
  }
  if (!family || family.person.id !== focus) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }

  const person = family.person;
  const nameOf = (brief: PersonBrief | null) =>
    brief ? formatName(brief.name, nameFormat) || t("people.unnamed") : null;
  const parents = family.parents[Math.min(parentIndex, family.parents.length - 1)] ?? null;
  const couple = family.couples[Math.min(coupleIndex, family.couples.length - 1)] ?? null;
  const partner = couple
    ? couple.partner1?.id === person.id
      ? couple.partner2
      : couple.partner1
    : null;
  const own = parents?.children.find((child) => child.person.id === person.id);
  const childNote = (each: FamilyBrief, relations: [ChildRelation, ChildRelation]) =>
    relationNote(relations, [nameOf(each.partner1), nameOf(each.partner2)], t);

  const box = (
    brief: PersonBrief,
    look: { note?: string; small?: boolean; half?: boolean } = {},
  ) => (
    <PersonBox
      key={brief.id}
      person={brief}
      clans={clans?.of(brief.id)}
      selected={selected === brief.id}
      chosen={chosen.has(brief.id)}
      central={brief.id === person.id}
      blink={blink?.personId === brief.id ? blink.turn : undefined}
      {...look}
      onChoose={(clicked) => toggle(clicked.id)}
      onSelect={(clicked) => setSelected(clicked.id)}
      onOpen={(clicked) => onCentre(clicked.id)}
      onMenu={actions.openMenu}
    />
  );

  const siblings = showSiblings ? family.siblings : [];
  const older = siblings.filter((sibling) => sibling.position === "older");
  const younger = siblings.filter((sibling) => sibling.position !== "older");
  const undated = younger.filter((sibling) => sibling.position === "unknown");
  const youngerLabel =
    undated.length === 0
      ? t("familyView.siblingsYounger")
      : undated.length === siblings.length
        ? t("relatives.siblings")
        : t("familyView.siblingsYoungerUndated");
  const siblingGroup = (group: SiblingBrief[], className: string | undefined, label: string) =>
    group.length > 0 && (
      <div className={`${classes.siblings} ${className}`} role="group" aria-label={label}>
        {group.map((sibling) => box(sibling.person, { small: true, half: sibling.half }))}
      </div>
    );

  const parentSlot = (
    slot: PersonBrief | null,
    other: PersonBrief | null,
    fallback: RelativeKind,
  ) => {
    if (slot) return box(slot);
    const kind: RelativeKind = other ? (other.sex === "male" ? "mother" : "father") : fallback;
    return (
      <EmptyBox label={t(`relatives.add.${kind}`)} onClick={() => actions.add(person, kind)} />
    );
  };

  return (
    <div className={classes.layout}>
      <Paper
        ref={chartRef}
        withBorder
        className={classes.chart}
        role="region"
        aria-label={t("nav.family")}
      >
        {family.parents.length > 1 && (
          <SegmentedControl
            size="xs"
            aria-label={t("familyView.parentsSwitch")}
            value={String(Math.min(parentIndex, family.parents.length - 1))}
            onChange={(value) => setParentIndex(Number(value))}
            data={family.parents.map((each, index) => ({
              value: String(index),
              label: coupleName(each, nameOf, t),
            }))}
          />
        )}
        <div className={classes.row} role="group" aria-label={t("relatives.parents")}>
          {parentSlot(parents?.partner1 ?? null, parents?.partner2 ?? null, "father")}
          {parentSlot(parents?.partner2 ?? null, parents?.partner1 ?? null, "mother")}
        </div>
        {parents && own && (
          <Text size="xs" c="dimmed" mt={4}>
            {childNote(parents, [own.relation1, own.relation2])}
          </Text>
        )}
        <div className={classes.connector} />

        <div
          className={classes.middle}
          data-siblings={siblings.length > 0 || undefined}
          data-older={older.length > 0 || undefined}
          data-younger={younger.length > 0 || undefined}
        >
          {siblingGroup(older, classes.older, t("familyView.siblingsOlder"))}
          {siblings.length > 0 && <div className={classes.spine} />}
          {family.couples.length > 1 && (
            <SegmentedControl
              size="xs"
              mb="xs"
              className={classes.switch}
              aria-label={t("familyView.couplesSwitch")}
              value={String(Math.min(coupleIndex, family.couples.length - 1))}
              onChange={(value) => setCoupleIndex(Number(value))}
              data={family.couples.map((each, index) => {
                const other = each.partner1?.id === person.id ? each.partner2 : each.partner1;
                const label = nameOf(other) ?? t("relatives.noPartner");
                return { value: String(index), label: <span title={label}>{label}</span> };
              })}
            />
          )}
          <div
            className={`${classes.row} ${classes.couple}`}
            role="group"
            aria-label={t("familyView.couple")}
          >
            {box(person)}
            <div className={classes.coupleLink}>
              <div className={classes.coupleLine} />
              {couple && (
                <Text size="xs" c="dimmed" ta="center">
                  {[t(`familyKinds.${couple.kind}`), formatDate(couple.date)]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              )}
            </div>
            {partner ? (
              box(partner)
            ) : (
              <EmptyBox
                label={t("relatives.add.partner")}
                onClick={() => actions.add(person, "partner", couple?.id ?? null)}
              />
            )}
          </div>
          {siblingGroup(younger, classes.younger, youngerLabel)}
          <div className={`${classes.connector} ${classes.down}`} />
        </div>

        <div className={classes.row} role="group" aria-label={t("relatives.children")}>
          {couple?.children.map((child) =>
            box(child.person, { note: childNote(couple, [child.relation1, child.relation2]) }),
          )}
          <EmptyBox
            label={t("relatives.add.child")}
            onClick={() => actions.add(person, "child", couple?.id ?? null)}
          />
        </div>
      </Paper>

      <PersonPanel
        personId={selected}
        isMain={selected === mainPerson}
        centred={focus}
        onSelect={setSelected}
        onCentre={onCentre}
        onEdit={actions.edit}
        clans={clans}
      />
      {actions.elements}
    </div>
  );
}

/** "Георги Петров и Мария Петрова". */
function coupleName(
  family: FamilyBrief,
  nameOf: (brief: PersonBrief | null) => string | null,
  t: TFunction,
): string {
  return (
    [nameOf(family.partner1), nameOf(family.partner2)]
      .filter((name): name is string => name !== null)
      .join(t("relatives.and")) || t("people.unnamed")
  );
}
