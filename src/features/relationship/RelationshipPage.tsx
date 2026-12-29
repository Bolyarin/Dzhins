import {
  ActionIcon,
  Alert,
  Anchor,
  Center,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  Title,
  Tooltip,
} from "@mantine/core";
import {
  IconArrowDown,
  IconArrowUp,
  IconArrowsLeftRight,
  IconArrowsHorizontal,
  IconHeart,
} from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useSearchParams } from "react-router";
import { errorMessage } from "../../api/errors";
import type { PersonBrief } from "../../api/families";
import { peopleApi } from "../../api/people";
import {
  relationshipApi,
  type RelationPath,
  type Relationship,
  type StepKind,
} from "../../api/relationship";
import { currentLanguage, type Language } from "../../i18n";
import { formatName, useNameFormat } from "../people/names";
import { PersonPicker } from "../people/PersonPicker";
import { usePeopleIndex } from "../people/usePeopleIndex";
import { useOpenTree } from "../trees/treeContext";
import { Explained } from "./Explained";
import { GlossaryButton } from "./GlossaryButton";
import { kinshipPath, kinshipTerm, reversed, stepTerms } from "./kinship";
import { explainPath, explainSteps } from "./kinshipExplanations";
import { useKinshipWords } from "./kinshipWordSets";

/** Marks the words of the relationship in a translated sentence. */
const MARK = "\u2063";

const STEP_ICONS: Record<StepKind, typeof IconArrowUp> = {
  parent: IconArrowUp,
  child: IconArrowDown,
  sibling: IconArrowsHorizontal,
  partner: IconHeart,
};

function idParam(value: string | null): number | null {
  const id = Number(value);
  return value !== null && Number.isInteger(id) && id > 0 ? id : null;
}

/** A sentence with the words between the marks in bold and explained. */
function Sentence({ text, explanation }: { text: string; explanation: string }) {
  return (
    <Text>
      {text.split(MARK).map((part, index) =>
        index % 2 === 1 ? (
          <Explained key={index} explanation={explanation}>
            <b>{part}</b>
          </Explained>
        ) : (
          part
        ),
      )}
    </Text>
  );
}

/** How two people are related (spec 7.3). */
export function RelationshipPage() {
  const { t } = useTranslation();
  const { tree, ready, revision } = useOpenTree();
  const people = usePeopleIndex();
  const [params, setParams] = useSearchParams();
  const [main, setMain] = useState<{ path: string; id: number | null } | null>(null);
  const [found, setFound] = useState<{
    a: number;
    b: number;
    relationship: Relationship | null;
    error: unknown;
  } | null>(null);

  const path = tree?.path;
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    peopleApi
      .mainPerson()
      .then((id) => {
        if (!cancelled) setMain({ path, id });
      })
      .catch(() => {
        if (!cancelled) setMain({ path, id: null });
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  const exists = (id: number | null) => id !== null && (people?.byId.has(id) ?? false);
  const fromMain = main && main.path === path ? main.id : null;
  const a = params.has("a") ? idParam(params.get("a")) : exists(fromMain) ? fromMain : null;
  const b = idParam(params.get("b"));

  useEffect(() => {
    if (!path || a === null || b === null || a === b) return;
    let cancelled = false;
    relationshipApi
      .get(a, b)
      .then((relationship) => {
        if (!cancelled) setFound({ a, b, relationship, error: null });
      })
      .catch((error: unknown) => {
        if (!cancelled) setFound({ a, b, relationship: null, error });
      });
    return () => {
      cancelled = true;
    };
  }, [path, revision, a, b]);

  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree) return <Navigate to="/" replace />;

  const choose = (first: number | null, second: number | null) => {
    const next = new URLSearchParams();
    next.set("a", first === null ? "" : String(first));
    if (second !== null) next.set("b", String(second));
    setParams(next, { replace: true });
  };
  const language = currentLanguage();
  const current = found && found.a === a && found.b === b ? found : null;

  return (
    <Stack gap="md" maw={800}>
      <Group justify="space-between">
        <Title order={2}>{t("relationship.title")}</Title>
        <GlossaryButton language={language} />
      </Group>
      {!people ? (
        <Center h={80}>
          <Loader />
        </Center>
      ) : (
        <Group align="flex-end" wrap="nowrap">
          <div style={{ flex: 1 }}>
            <PersonPicker
              label={t("relationship.first")}
              value={a}
              onChange={(id) => choose(id, b)}
              people={people}
            />
          </div>
          <Tooltip label={t("relationship.swap")}>
            <ActionIcon
              variant="default"
              size="lg"
              mb={2}
              aria-label={t("relationship.swap")}
              onClick={() => choose(b, a)}
            >
              <IconArrowsLeftRight size={18} />
            </ActionIcon>
          </Tooltip>
          <div style={{ flex: 1 }}>
            <PersonPicker
              label={t("relationship.second")}
              value={b}
              onChange={(id) => choose(a, id)}
              people={people}
            />
          </div>
        </Group>
      )}

      {a === null || b === null ? (
        <Text c="dimmed">{t("relationship.choose")}</Text>
      ) : a === b ? (
        <Text c="dimmed">{t("relationship.same")}</Text>
      ) : !current ? (
        <Center h={80}>
          <Loader />
        </Center>
      ) : current.error !== null ? (
        <Alert color="red" role="alert">
          {errorMessage(t, current.error)}
        </Alert>
      ) : (
        <Answer
          relationship={current.relationship}
          language={language}
          a={people?.byId.get(a)?.name ?? ""}
          b={people?.byId.get(b)?.name ?? ""}
        />
      )}
    </Stack>
  );
}

function Answer({
  relationship,
  language,
  a,
  b,
}: {
  relationship: Relationship | null;
  language: Language;
  a: string;
  b: string;
}) {
  const { t } = useTranslation();
  const paths: [string, RelationPath][] = [];
  if (relationship?.blood) paths.push([t("relationship.blood"), relationship.blood]);
  if (relationship?.marriage) {
    const married = relationship.marriage.steps.some((step) => step.kind === "partner");
    paths.push([
      married ? t("relationship.marriage") : t("relationship.other"),
      relationship.marriage,
    ]);
  }
  if (paths.length === 0) return <Text>{t("relationship.none", { a, b })}</Text>;
  return paths.map(([title, path]) => (
    <PathCard key={title} title={title} path={path} language={language} a={a} b={b} />
  ));
}

function PathCard({
  title,
  path,
  language,
  a,
  b,
}: {
  title: string;
  path: RelationPath;
  language: Language;
  a: string;
  b: string;
}) {
  const { t } = useTranslation();
  const nameFormat = useNameFormat();
  const name = (person: PersonBrief) => formatName(person.name, nameFormat) || t("people.unnamed");
  const kinship = kinshipPath(path);
  const other: Language = language === "bg" ? "en" : "bg";
  // The local words are for the Bulgarian interface only.
  const words = useKinshipWords();
  const local = language === "bg" ? words : undefined;
  const term = kinshipTerm(kinship, language, local);
  const back = kinshipTerm(reversed(kinship), language, local);
  const steps = stepTerms(kinship, language, local);
  const explanations = explainSteps(kinship, language, local);
  const standardTerm = kinshipTerm(kinship, language);
  const standardBack = kinshipTerm(reversed(kinship), language);
  const marked = (words: string) => `${MARK}${words}${MARK}`;

  return (
    <Paper withBorder p="md" component="section" aria-label={title}>
      <Stack gap="sm">
        <Text size="sm" fw={600} c="dimmed" tt="uppercase">
          {title}
        </Text>
        <div>
          <Sentence
            text={t("relationship.sentence", { a, b, term: marked(term) })}
            explanation={explainPath(kinship, language, local)}
          />
          <Sentence
            text={t("relationship.sentence", { a: b, b: a, term: marked(back) })}
            explanation={explainPath(reversed(kinship), language, local)}
          />
          <Text size="sm" c="dimmed">
            {(term !== standardTerm || back !== standardBack) &&
              `${t("relationship.inStandard", { term: standardTerm, back: standardBack })} · `}
            {t("relationship.inOther", {
              term: kinshipTerm(kinship, other),
              back: kinshipTerm(reversed(kinship), other),
            })}
          </Text>
        </div>
        <Stack gap={6} aria-label={t("relationship.path")} role="list">
          {path.people.map((person, index) => {
            const step = index > 0 ? path.steps[index - 1] : undefined;
            const Icon = step ? STEP_ICONS[step.kind] : null;
            return (
              <Group key={`${person.id}-${index}`} gap="xs" wrap="nowrap" role="listitem">
                {Icon ? <Icon size={16} aria-hidden /> : <span style={{ width: 16 }} />}
                {step && (
                  <Text size="sm" c="dimmed">
                    <Explained explanation={explanations[index - 1] ?? ""}>
                      {steps[index - 1]}
                    </Explained>
                    :
                  </Text>
                )}
                <Anchor component={Link} to={`/people/${person.id}`} size="sm">
                  {name(person)}
                </Anchor>
                {step && step.kind === "sibling" && (
                  <Text size="xs" c="dimmed">
                    (
                    {step.via.length === 0
                      ? t("relationship.unknownParents")
                      : t(
                          step.via.length === 1
                            ? "relationship.commonParent"
                            : "relationship.commonParents",
                          { names: step.via.map(name).join(", ") },
                        )}
                    )
                  </Text>
                )}
              </Group>
            );
          })}
        </Stack>
      </Stack>
    </Paper>
  );
}
