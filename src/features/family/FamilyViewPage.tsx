import {
  Alert,
  Button,
  Center,
  Group,
  Loader,
  Menu,
  Modal,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import {
  IconCrosshair,
  IconHome,
  IconPencil,
  IconPlus,
  IconUser,
  IconUserPlus,
} from "@tabler/icons-react";
import type { TFunction } from "i18next";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useParams } from "react-router";
import { errorMessage, isAppError } from "../../api/errors";
import {
  familiesApi,
  type FamilyBrief,
  type PersonBrief,
  type PersonFamily,
  type RelativeKind,
} from "../../api/families";
import { peopleApi } from "../../api/people";
import { useFormatDate } from "../dates/dateFormat";
import { AddRelative } from "../families/AddRelative";
import type { AddRequest } from "../families/FamilySection";
import { relationNote, surnameFor } from "../families/relatives";
import { formatName, useNameFormat } from "../people/names";
import { PersonEditor } from "../people/PersonEditor";
import { PersonPicker } from "../people/PersonPicker";
import { usePeopleIndex } from "../people/usePeopleIndex";
import { useOpenTree } from "../trees/treeContext";
import classes from "./FamilyView.module.css";
import { PersonPanel } from "./PersonPanel";
import { EmptyBox, PersonBox } from "./PersonBox";

/** The person last put in the centre, per tree, for this session. */
const FOCUS_KEY = "dzhins.familyFocus:";

function rememberedFocus(path: string): number | null {
  try {
    const value = Number(sessionStorage.getItem(FOCUS_KEY + path));
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function rememberFocus(path: string, id: number | null): void {
  try {
    if (id === null) sessionStorage.removeItem(FOCUS_KEY + path);
    else sessionStorage.setItem(FOCUS_KEY + path, String(id));
  } catch {
    // Without storage the view starts from the main person.
  }
}

/** The family view (spec 6.10): parents, the person with a partner, their children. */
export function FamilyViewPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const { tree, ready, revision } = useOpenTree();
  const people = usePeopleIndex();
  const path = tree?.path;
  const [mainPerson, setMainPerson] = useState<{ path: string; id: number | null } | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    peopleApi
      .mainPerson()
      .then((main) => {
        if (!cancelled) setMainPerson({ path, id: main });
      })
      .catch(() => {
        if (!cancelled) setMainPerson({ path, id: null });
      });
    return () => {
      cancelled = true;
    };
  }, [path, revision]);

  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree || !path) return <Navigate to="/" replace />;

  const main = mainPerson?.path === path ? mainPerson.id : undefined;
  const fromUrl = id !== undefined && Number.isInteger(Number(id)) ? Number(id) : null;
  const remembered = rememberedFocus(path);
  const exists = (personId: number | null) =>
    personId !== null && (!people || people.byId.has(personId));
  const focus =
    fromUrl ??
    (exists(remembered) ? remembered : null) ??
    (main !== undefined && exists(main) ? main : null) ??
    people?.options[0]?.person.id ??
    null;

  if (fromUrl === null && (main === undefined || !people)) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-end" wrap="nowrap">
        <Title order={2}>{t("nav.family")}</Title>
        {people && people.options.length > 0 && (
          <div className={classes.goTo}>
            <PersonPicker
              label={t("familyView.goTo")}
              value={null}
              onChange={(personId) => personId !== null && void navigate(`/family/${personId}`)}
              people={people}
            />
          </div>
        )}
      </Group>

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
          key={`${path}:${focus}`}
          path={path}
          focus={focus}
          mainPerson={main ?? null}
          onCentre={(personId) => void navigate(`/family/${personId}`)}
          onMissing={() => {
            rememberFocus(path, null);
            void navigate("/family", { replace: true });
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

interface AddState {
  person: PersonBrief;
  request: AddRequest;
}

function FamilyChart({
  path,
  focus,
  mainPerson,
  onCentre,
  onMissing,
}: {
  path: string;
  focus: number;
  mainPerson: number | null;
  onCentre: (personId: number) => void;
  onMissing: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { revision, changed } = useOpenTree();
  const nameFormat = useNameFormat();
  const formatDate = useFormatDate();
  const [family, setFamily] = useState<PersonFamily | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [parentIndex, setParentIndex] = useState(0);
  const [coupleIndex, setCoupleIndex] = useState(0);
  const [selected, setSelected] = useState(focus);
  const [menu, setMenu] = useState<{ person: PersonBrief; x: number; y: number } | null>(null);
  const [adding, setAdding] = useState<AddState | null>(null);
  const [editing, setEditing] = useState<number | null>(null);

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
  const childNote = (family: FamilyBrief, relations: [ChildRelationLike, ChildRelationLike]) =>
    relationNote(relations, [nameOf(family.partner1), nameOf(family.partner2)], t);

  const add = (target: PersonBrief, kind: RelativeKind, familyId: number | null = null) => {
    const ownSurname = target.name.surname;
    const fatherInCouple =
      target.id === person.id && couple
        ? [couple.partner1, couple.partner2].find((p) => p?.sex === "male")
        : undefined;
    const surname =
      kind === "father"
        ? surnameFor(ownSurname, "male")
        : kind === "child"
          ? (fatherInCouple?.name.surname ?? ownSurname)
          : ownSurname;
    setAdding({ person: target, request: { kind, familyId, surname } });
  };

  const box = (brief: PersonBrief, note?: string) => (
    <PersonBox
      key={brief.id}
      person={brief}
      selected={selected === brief.id}
      central={brief.id === person.id}
      note={note}
      onSelect={(chosen) => setSelected(chosen.id)}
      onOpen={(chosen) => onCentre(chosen.id)}
      onMenu={(chosen, point) => setMenu({ person: chosen, ...point })}
    />
  );

  const parentSlot = (
    slot: PersonBrief | null,
    other: PersonBrief | null,
    fallback: RelativeKind,
  ) =>
    slot ? (
      box(slot)
    ) : (
      <EmptyBox
        label={t(
          `relatives.add.${other ? (other.sex === "male" ? "mother" : "father") : fallback}`,
        )}
        onClick={() => add(person, other ? (other.sex === "male" ? "mother" : "father") : fallback)}
      />
    );

  const makeMain = async (personId: number) => {
    try {
      changed(await peopleApi.setMainPerson(personId));
    } catch (err) {
      notifications.show({ color: "red", message: errorMessage(t, err), autoClose: 8000 });
    }
  };

  return (
    <div className={classes.layout}>
      <Paper withBorder className={classes.chart} role="region" aria-label={t("nav.family")}>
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

        {family.couples.length > 1 && (
          <SegmentedControl
            size="xs"
            mb="xs"
            aria-label={t("familyView.couplesSwitch")}
            value={String(Math.min(coupleIndex, family.couples.length - 1))}
            onChange={(value) => setCoupleIndex(Number(value))}
            data={family.couples.map((each, index) => {
              const other = each.partner1?.id === person.id ? each.partner2 : each.partner1;
              return {
                value: String(index),
                label: nameOf(other) ?? t("relatives.noPartner"),
              };
            })}
          />
        )}
        <div className={classes.row} role="group" aria-label={t("familyView.couple")}>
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
              onClick={() => add(person, "partner", couple?.id ?? null)}
            />
          )}
        </div>
        <div className={classes.connector} />

        <div className={classes.row} role="group" aria-label={t("relatives.children")}>
          {couple?.children.map((child) =>
            box(child.person, childNote(couple, [child.relation1, child.relation2])),
          )}
          <EmptyBox
            label={t("relatives.add.child")}
            onClick={() => add(person, "child", couple?.id ?? null)}
          />
        </div>
      </Paper>

      <PersonPanel
        personId={selected}
        isMain={selected === mainPerson}
        onSelect={setSelected}
        onCentre={onCentre}
        onEdit={setEditing}
      />

      <Menu
        opened={menu !== null}
        onChange={(opened) => !opened && setMenu(null)}
        position="bottom-start"
        withinPortal
      >
        <Menu.Target>
          <div
            style={{
              position: "fixed",
              left: menu?.x ?? 0,
              top: menu?.y ?? 0,
              width: 1,
              height: 1,
            }}
          />
        </Menu.Target>
        <Menu.Dropdown aria-label={menu ? (nameOf(menu.person) ?? "") : ""}>
          {menu && (
            <>
              {(["father", "mother", "partner", "child", "sibling"] as const).map((kind) => (
                <Menu.Item
                  key={kind}
                  leftSection={<IconUserPlus size={16} />}
                  onClick={() =>
                    add(
                      menu.person,
                      kind,
                      kind === "child" && menu.person.id === person.id
                        ? (couple?.id ?? null)
                        : null,
                    )
                  }
                >
                  {t(`relatives.add.${kind}`)}
                </Menu.Item>
              ))}
              <Menu.Divider />
              {menu.person.id !== person.id && (
                <Menu.Item
                  leftSection={<IconCrosshair size={16} />}
                  onClick={() => onCentre(menu.person.id)}
                >
                  {t("familyView.centre")}
                </Menu.Item>
              )}
              <Menu.Item
                leftSection={<IconPencil size={16} />}
                onClick={() => setEditing(menu.person.id)}
              >
                {t("familyView.edit")}
              </Menu.Item>
              <Menu.Item
                leftSection={<IconUser size={16} />}
                onClick={() => void navigate(`/people/${menu.person.id}`)}
              >
                {t("familyView.profile")}
              </Menu.Item>
              <Menu.Item
                leftSection={<IconHome size={16} />}
                disabled={menu.person.id === mainPerson}
                onClick={() => void makeMain(menu.person.id)}
              >
                {menu.person.id === mainPerson ? t("familyView.isMain") : t("familyView.makeMain")}
              </Menu.Item>
            </>
          )}
        </Menu.Dropdown>
      </Menu>

      <Modal
        opened={adding !== null}
        onClose={() => setAdding(null)}
        size="lg"
        closeOnClickOutside={false}
        title={t("familyView.addTitle")}
      >
        {adding && (
          <AddRelative
            personId={adding.person.id}
            personName={nameOf(adding.person) ?? ""}
            personSex={adding.person.sex}
            request={adding.request}
            onDone={() => setAdding(null)}
            onCancel={() => setAdding(null)}
          />
        )}
      </Modal>

      <PersonEditor
        opened={editing !== null}
        personId={editing}
        onClose={() => setEditing(null)}
        onOpenPerson={setEditing}
      />
    </div>
  );
}

type ChildRelationLike = FamilyBrief["children"][number]["relation1"];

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
