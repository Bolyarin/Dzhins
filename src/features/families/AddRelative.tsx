import {
  Alert,
  Button,
  Group,
  Loader,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "../../api/errors";
import {
  CHILD_RELATIONS,
  familiesApi,
  type ChildRelation,
  type RelativeRef,
} from "../../api/families";
import { MAX_NAME_PART_CHARS, SEXES, emptyName, type PersonData, type Sex } from "../../api/people";
import { DateInput } from "../dates/DateInput";
import { textToDate } from "../dates/dateFormat";
import { PersonPicker } from "../people/PersonPicker";
import { usePeopleIndex } from "../people/usePeopleIndex";
import { useOpenTree } from "../trees/treeContext";
import type { AddRequest } from "./FamilySection";
import { defaultSex, surnameFor } from "./relatives";

interface AddRelativeProps {
  personId: number;
  /** The person's name for the title ("Баща на Иван Петров"). */
  personName: string;
  personSex: Sex;
  request: AddRequest;
  onDone: () => void;
  onCancel: () => void;
}

/** Quick add of a father, mother, partner, child or sibling (spec 6.4). */
export function AddRelative({
  personId,
  personName,
  personSex,
  request,
  onDone,
  onCancel,
}: AddRelativeProps) {
  const { t } = useTranslation();
  const { changed } = useOpenTree();
  const people = usePeopleIndex();
  const { kind } = request;
  const fixedSex = kind === "father" || kind === "mother";
  const withRelation = kind === "father" || kind === "mother" || kind === "child";

  const [mode, setMode] = useState<"new" | "existing">("new");
  const [sex, setSex] = useState<Sex>(() => defaultSex(kind, personSex));
  const [given, setGiven] = useState("");
  const [patronymic, setPatronymic] = useState("");
  // The suggested surname follows the chosen sex until it is typed over.
  const [surname, setSurname] = useState<string | null>(null);
  const [birth, setBirth] = useState("");
  const [existing, setExisting] = useState<number | null>(null);
  const [relation, setRelation] = useState<ChildRelation>("biological");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const suggested = surnameFor(request.surname, sex);
  const self = useMemo(() => new Set([personId]), [personId]);
  const missingPerson = mode === "existing" && existing === null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (missingPerson) return;
    let person: RelativeRef;
    if (mode === "existing" && existing !== null) {
      person = { existing };
    } else {
      const date = textToDate(birth);
      const data: PersonData = {
        sex,
        living: "auto",
        name: { ...emptyName(), given, patronymic, surname: surname ?? suggested },
        otherNames: [],
        events: date
          ? [
              {
                id: null,
                kind: "birth",
                customKind: "",
                date,
                time: null,
                registered: null,
                bothRites: false,
                place: null,
                description: "",
                note: "",
                citations: [],
              },
            ]
          : [],
        note: "",
        citations: [],
        nameCitations: [],
      };
      person = { new: data };
    }
    setBusy(true);
    setError(null);
    try {
      const result = await familiesApi.addRelative(personId, {
        kind,
        person,
        familyId: request.familyId,
        relation,
      });
      changed(result.history);
      onDone();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)}>
      <Stack gap="md">
        <Title order={4}>{t(`relatives.addTitle.${kind}`, { name: personName })}</Title>
        <SegmentedControl
          value={mode}
          onChange={(value) => setMode(value as "new" | "existing")}
          data={[
            { value: "new", label: t("relatives.newPerson") },
            { value: "existing", label: t("relatives.existingPerson") },
          ]}
        />

        {mode === "new" ? (
          <Stack gap="sm">
            {!fixedSex && (
              <Stack gap={6}>
                <Text fw={500} size="sm" id="relative-sex">
                  {t("person.sex")}
                </Text>
                <SegmentedControl
                  aria-labelledby="relative-sex"
                  value={sex}
                  onChange={(value) => setSex(value as Sex)}
                  data={SEXES.map((value) => ({ value, label: t(`sex.${value}`) }))}
                />
              </Stack>
            )}
            <SimpleGrid cols={3} spacing="sm">
              <TextInput
                label={t("person.fields.given")}
                value={given}
                onChange={(event) => setGiven(event.currentTarget.value)}
                maxLength={MAX_NAME_PART_CHARS}
                data-autofocus
              />
              <TextInput
                label={t("person.fields.patronymic")}
                value={patronymic}
                onChange={(event) => setPatronymic(event.currentTarget.value)}
                maxLength={MAX_NAME_PART_CHARS}
              />
              <TextInput
                label={t("person.fields.surname")}
                value={surname ?? suggested}
                onChange={(event) => setSurname(event.currentTarget.value)}
                maxLength={MAX_NAME_PART_CHARS}
              />
            </SimpleGrid>
            <DateInput label={t("relatives.birth")} value={birth} onChange={setBirth} />
          </Stack>
        ) : people ? (
          <PersonPicker
            label={t("relatives.person")}
            value={existing}
            onChange={setExisting}
            people={people}
            exclude={self}
          />
        ) : (
          <Loader size="sm" />
        )}

        {withRelation && (
          <Select
            label={t("relatives.relation")}
            value={relation}
            onChange={(value) => value && setRelation(value as ChildRelation)}
            data={CHILD_RELATIONS.map((value) => ({
              value,
              label: t(`childRelations.${value}`),
            }))}
            allowDeselect={false}
            w={260}
          />
        )}

        {error !== null && (
          <Alert color="red" role="alert">
            {errorMessage(t, error)}
          </Alert>
        )}

        <Group justify="flex-end">
          <Button variant="default" onClick={onCancel} disabled={busy}>
            {t("person.cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={missingPerson}>
            {t("relatives.submit")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
