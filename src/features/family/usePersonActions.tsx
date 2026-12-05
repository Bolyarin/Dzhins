import { Button, Center, Loader, Menu, Modal, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconCrosshair, IconHome, IconPencil, IconUser, IconUserPlus } from "@tabler/icons-react";
import { useCallback, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { errorMessage } from "../../api/errors";
import {
  familiesApi,
  type FamilyBrief,
  type PersonBrief,
  type RelativeKind,
} from "../../api/families";
import { peopleApi } from "../../api/people";
import { useFormatDate } from "../dates/dateFormat";
import { AddRelative } from "../families/AddRelative";
import type { AddRequest } from "../families/FamilySection";
import { surnameFor } from "../families/relatives";
import { formatName, useNameFormat } from "../people/names";
import { PersonEditor } from "../people/PersonEditor";
import { useOpenTree } from "../trees/treeContext";

const RELATIVE_KINDS = ["father", "mother", "partner", "child", "sibling"] as const;

export interface PersonActions {
  /** Opens the right-click menu of a person at a point of the screen. */
  openMenu: (person: PersonBrief, point: { x: number; y: number }) => void;
  /**
   * Starts the quick add of a relative. For a child of someone with several couples
   * without `familyId`, the couple is asked first.
   */
  add: (person: PersonBrief, kind: RelativeKind, familyId?: number | null) => void;
  edit: (personId: number) => void;
  /** The menu and the windows; render them once. */
  elements: ReactNode;
}

interface Adding {
  person: PersonBrief;
  kind: RelativeKind;
  familyId: number | null;
  /** The couples of the person, for choosing one for a child; null while loading. */
  couples: FamilyBrief[] | null;
}

/**
 * What can be done with a person in the family view and the charts (spec 6.10, 6.11):
 * add relatives, centre, edit, open the profile, make the main person.
 */
export function usePersonActions({
  mainPerson,
  centred,
  onCentre,
}: {
  mainPerson: number | null;
  /** The person in the centre right now (no "Centre" item for them). */
  centred: number | null;
  onCentre: (personId: number) => void;
}): PersonActions {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { changed } = useOpenTree();
  const nameFormat = useNameFormat();
  const formatDate = useFormatDate();
  const [menu, setMenu] = useState<{ person: PersonBrief; x: number; y: number } | null>(null);
  const [adding, setAdding] = useState<Adding | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const nameOf = (brief: PersonBrief | null | undefined) =>
    brief ? formatName(brief.name, nameFormat) || t("people.unnamed") : null;

  const add = useCallback(
    (person: PersonBrief, kind: RelativeKind, familyId: number | null = null) => {
      const needsCouples = kind === "child";
      setAdding({ person, kind, familyId, couples: needsCouples ? null : [] });
      if (!needsCouples) return;
      familiesApi
        .ofPerson(person.id)
        .then((family) =>
          setAdding((current) =>
            current && current.person.id === person.id
              ? {
                  ...current,
                  couples: family.couples,
                  familyId:
                    current.familyId ??
                    (family.couples.length === 1 ? (family.couples[0]?.id ?? null) : null),
                }
              : current,
          ),
        )
        .catch((error: unknown) => {
          setAdding(null);
          notifications.show({ color: "red", message: errorMessage(t, error), autoClose: 8000 });
        });
    },
    [t],
  );

  const makeMain = async (personId: number) => {
    try {
      changed(await peopleApi.setMainPerson(personId));
    } catch (error) {
      notifications.show({ color: "red", message: errorMessage(t, error), autoClose: 8000 });
    }
  };

  /** The surname the new relative probably has; the form fits it to the sex. */
  const surnameFor_ = (state: Adding): string => {
    const own = state.person.name.surname;
    if (state.kind === "father") return surnameFor(own, "male");
    if (state.kind !== "child") return own;
    const couple = state.couples?.find((each) => each.id === state.familyId);
    const father = [couple?.partner1, couple?.partner2].find((p) => p?.sex === "male");
    return father?.name.surname ?? own;
  };

  let addBody: ReactNode = null;
  if (adding) {
    const choosing = adding.kind === "child" && adding.familyId === null;
    if (choosing && adding.couples === null) {
      addBody = (
        <Center h={120}>
          <Loader />
        </Center>
      );
    } else if (choosing && adding.couples && adding.couples.length > 1) {
      addBody = (
        <Stack gap="xs">
          <Text>{t("familyView.whichCouple", { name: nameOf(adding.person) })}</Text>
          {adding.couples.map((couple) => {
            const partner =
              couple.partner1?.id === adding.person.id ? couple.partner2 : couple.partner1;
            return (
              <Button
                key={couple.id}
                variant="default"
                justify="flex-start"
                onClick={() => setAdding({ ...adding, familyId: couple.id })}
              >
                {[nameOf(partner) ?? t("relatives.noPartner"), formatDate(couple.date)]
                  .filter(Boolean)
                  .join(" · ")}
              </Button>
            );
          })}
        </Stack>
      );
    } else {
      const request: AddRequest = {
        kind: adding.kind,
        familyId: adding.familyId,
        surname: surnameFor_(adding),
      };
      addBody = (
        <AddRelative
          personId={adding.person.id}
          personName={nameOf(adding.person) ?? ""}
          personSex={adding.person.sex}
          request={request}
          onDone={() => setAdding(null)}
          onCancel={() => setAdding(null)}
        />
      );
    }
  }

  const elements = (
    <>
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
              {RELATIVE_KINDS.map((kind) => (
                <Menu.Item
                  key={kind}
                  leftSection={<IconUserPlus size={16} />}
                  onClick={() => add(menu.person, kind)}
                >
                  {t(`relatives.add.${kind}`)}
                </Menu.Item>
              ))}
              <Menu.Divider />
              {menu.person.id !== centred && (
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
        {addBody}
      </Modal>

      <PersonEditor
        opened={editing !== null}
        personId={editing}
        onClose={() => setEditing(null)}
        onOpenPerson={setEditing}
      />
    </>
  );

  return {
    openMenu: useCallback((person, point) => setMenu({ person, ...point }), []),
    add,
    edit: setEditing,
    elements,
  };
}
