import {
  ActionIcon,
  Alert,
  Anchor,
  Button,
  Divider,
  Group,
  Loader,
  Popover,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
  ColorSwatch,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconPlus, IconX } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { clansApi, MAX_CLAN_CHARS, type Clan } from "../../api/clans";
import { errorMessage } from "../../api/errors";
import type { LabelColor } from "../../api/relations";
import { useNameFormat } from "../people/names";
import { LabelColorPicker } from "../relations/Labels";
import { labelColor } from "../relations/labelTexts";
import { useOpenTree } from "../trees/treeContext";
import { ClanButton } from "./ClanButton";
import classes from "./Clans.module.css";
import { clanError, founderText } from "./clanTexts";
import type { ClanIndex, ClansState, PersonClan } from "./useClans";

/** The clans in the profile of a person (spec 5.13): where each comes from, adding, taking off. */
export function ClansSection({
  personId,
  name,
  clans: { index, error },
}: {
  personId: number;
  /** The name of the person, for the messages. */
  name: string;
  clans: ClansState;
}) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();

  if (error !== null) {
    return (
      <Alert color="red" role="alert">
        {t("clans.loadError")}
      </Alert>
    );
  }
  if (!index) return <Loader size="sm" />;

  const remove = async (clan: Clan) => {
    const before = index.count(clan.id);
    try {
      changed(await clansApi.removeFromPerson(personId, clan.id));
    } catch (err) {
      notifications.show({ color: "red", message: errorMessage(t, err), autoClose: 8000 });
      return;
    }
    // Whether descendants lost it too; if that cannot be read, only the person is named.
    const left = await clansApi
      .all()
      .then(({ people }) =>
        Object.values(people).filter((held) => held.some(({ clanId }) => clanId === clan.id)),
      )
      .then((holders) => holders.length)
      .catch(() => before - 1);
    notifications.show({
      message: t(before - left > 1 ? "clans.removedLine" : "clans.removed", {
        clan: clan.name,
        person: name,
      }),
      autoClose: 8000,
    });
  };

  const held = index.of(personId);
  return (
    <Stack gap="sm" align="flex-start">
      {held.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t("clans.none")}
        </Text>
      ) : (
        <Stack gap={4} w="100%" role="list" aria-label={t("clans.title")}>
          {held.map((item) => (
            <ClanRow key={item.clan.id} item={item} onRemove={() => void remove(item.clan)} />
          ))}
        </Stack>
      )}
      <AddClan personId={personId} index={index} />
    </Stack>
  );
}

function ClanRow({ item, onRemove }: { item: PersonClan; onRemove: () => void }) {
  const { t } = useTranslation();
  const nameFormat = useNameFormat();
  const { clan, founder } = item;
  const from = founder && founderText(founder, nameFormat, t);
  return (
    <Group gap={8} wrap="nowrap" mih={28} role="listitem">
      <ClanButton item={item} size="md" maw="55%" />
      <Text size="sm" c="dimmed" flex={1} miw={0}>
        {founder && from ? (
          <>
            {t("clans.inheritedFrom")}{" "}
            <Anchor component={Link} to={`/people/${founder.id}`} size="sm">
              {from.name}
            </Anchor>
            {from.years && ` (${from.years})`}
          </>
        ) : (
          t("clans.manual")
        )}
      </Text>
      <Tooltip label={t("clans.removeHint")} multiline w={260}>
        <ActionIcon
          variant="subtle"
          color="gray"
          size={28}
          aria-label={t("clans.remove", { name: clan.name })}
          onClick={onRemove}
        >
          <IconX size={16} />
        </ActionIcon>
      </Tooltip>
    </Group>
  );
}

/** "Добави джинс": one of the clans the person lacks, or a new one. */
function AddClan({ personId, index }: { personId: number; index: ClanIndex }) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const [opened, setOpened] = useState(false);
  const has = new Set(index.of(personId).map(({ clan }) => clan.id));
  const lacking = index.clans.filter((clan) => !has.has(clan.id));

  const add = async (clan: Clan) => {
    setOpened(false);
    try {
      changed(await clansApi.addToPerson(personId, clan.id));
    } catch (err) {
      notifications.show({ color: "red", message: errorMessage(t, err), autoClose: 8000 });
    }
  };

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-start"
      shadow="md"
      width={320}
      withinPortal
      trapFocus
      returnFocus
    >
      <Popover.Target>
        <Button
          variant="light"
          size="xs"
          leftSection={<IconPlus size={14} />}
          onClick={() => setOpened((open) => !open)}
        >
          {t("clans.add")}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="sm">
          {lacking.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t(index.clans.length === 0 ? "clans.noneInTree" : "clans.noOthers")}
            </Text>
          ) : (
            <ScrollArea.Autosize mah={240}>
              {lacking.map((clan, position) => (
                <UnstyledButton
                  key={clan.id}
                  className={classes.choice}
                  title={clan.name}
                  data-autofocus={position === 0 || undefined}
                  onClick={() => void add(clan)}
                >
                  <ColorSwatch color={labelColor(clan.color)} size={10} aria-hidden />
                  <Text size="sm" truncate>
                    {clan.name}
                  </Text>
                </UnstyledButton>
              ))}
            </ScrollArea.Autosize>
          )}
          <Divider />
          <NewClanForm
            personId={personId}
            autoFocus={lacking.length === 0}
            onCreated={() => setOpened(false)}
          />
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

/** A name and a colour for a new clan, which the person gets in the same step. */
function NewClanForm({
  personId,
  autoFocus,
  onCreated,
}: {
  personId: number;
  autoFocus: boolean;
  onCreated: () => void;
}) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const [name, setName] = useState("");
  const [color, setColor] = useState<LabelColor>("blue");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { history } = await clansApi.create({ name, color, note: "" }, personId);
      changed(history);
      onCreated();
    } catch (err) {
      setError(clanError(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="xs">
      <Group gap="xs" align="flex-start" wrap="nowrap">
        <TextInput
          aria-label={t("clans.new")}
          placeholder={t("clans.new")}
          value={name}
          maxLength={MAX_CLAN_CHARS}
          error={error}
          flex={1}
          data-autofocus={autoFocus || undefined}
          onChange={(event) => {
            setName(event.currentTarget.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") void create();
          }}
        />
        <Button onClick={() => void create()} loading={busy} disabled={!name.trim()}>
          {t("clans.create")}
        </Button>
      </Group>
      <LabelColorPicker value={color} onChange={setColor} label={t("clans.color")} />
    </Stack>
  );
}
