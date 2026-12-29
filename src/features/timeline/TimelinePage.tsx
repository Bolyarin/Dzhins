import {
  Alert,
  Anchor,
  Center,
  Checkbox,
  Group,
  Loader,
  Paper,
  Select,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { Fragment, useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { errorMessage, isAppError } from "../../api/errors";
import {
  familiesApi,
  type PersonBrief,
  type Timeline,
  type TimelineEvent,
} from "../../api/families";
import { useFormatDate } from "../dates/dateFormat";
import { ViewHeader } from "../family/FamilyViewPage";
import { rememberFocus, useViewFocus } from "../family/focus";
import { eventDateText, eventLabel } from "../people/eventText";
import { formatName, useNameFormat } from "../people/names";
import { useOpenTree } from "../trees/treeContext";
import classes from "./Timeline.module.css";
import { timelineRows, type Age } from "./timeline";

/** Whose timeline: the person's, or one of their couples'. */
type Line = "person" | number;

/** The timeline of a person or a couple (spec 6.14). */
export function TimelinePage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const { tree, ready } = useOpenTree();
  const { ready: known, focus, people } = useViewFocus(id);

  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree) return <Navigate to="/" replace />;

  return (
    <Stack gap="md" maw={960}>
      <ViewHeader
        title={t("nav.timeline")}
        people={people}
        onGoTo={(personId) => void navigate(`/timeline/${personId}`)}
      />
      {!known ? (
        <Center h={200}>
          <Loader />
        </Center>
      ) : focus === null ? (
        <Paper withBorder p="xl">
          <Text c="dimmed" ta="center">
            {t("familyView.empty")}
          </Text>
        </Paper>
      ) : (
        <TimelineView
          // Another tree or person: a fresh view (the first line, no old data).
          key={`${tree.path}:${focus}`}
          path={tree.path}
          focus={focus}
          onMissing={() => {
            rememberFocus(tree.path, null);
            void navigate("/timeline", { replace: true });
          }}
        />
      )}
    </Stack>
  );
}

function TimelineView({
  path,
  focus,
  onMissing,
}: {
  path: string;
  focus: number;
  onMissing: () => void;
}) {
  const { t } = useTranslation();
  const { revision } = useOpenTree();
  const nameFormat = useNameFormat();
  const formatDate = useFormatDate();
  const [line, setLine] = useState<Line>("person");
  const [relatives, setRelatives] = useState(true);
  const [data, setData] = useState<{ person: Timeline; couple: Timeline | null } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const missing = useEffectEvent(onMissing);

  useEffect(() => {
    rememberFocus(path, focus);
  }, [path, focus]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      familiesApi.timeline(focus),
      line === "person" ? null : familiesApi.familyTimeline(line),
    ])
      .then(([person, couple]) => {
        if (cancelled) return;
        setData({ person, couple });
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (isAppError(err) && err.code === "recordNotFound") {
          // The couple is gone (or the person, which the next load finds out).
          if (line === "person") missing();
          else setLine("person");
        } else {
          setError(err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [focus, line, revision]);

  if (error) return <Alert color="red">{errorMessage(t, error)}</Alert>;
  if (!data) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }

  const name = (person: PersonBrief) => formatName(person.name, nameFormat) || t("people.unnamed");
  const link = (person: PersonBrief) => (
    <Anchor component={Link} to={`/timeline/${person.id}`}>
      {name(person)}
    </Anchor>
  );
  const subject = data.person.subjects[0]?.person;
  const coupleLine = data.couple !== null;
  const timeline = data.couple ?? data.person;
  const rows = timelineRows(timeline, {
    relatives: coupleLine || relatives,
    lifetime: !coupleLine,
  });

  const ageText = (age: Age) =>
    age.about
      ? t("timeline.ageAbout", { years: age.years })
      : t("timeline.age", { years: age.years });
  const agesText = (ages: Age[]) =>
    coupleLine
      ? ages
          .map((age) =>
            t("timeline.ageOf", {
              name: age.person.name.given || name(age.person),
              age: ageText(age),
            }),
          )
          .join(" · ")
      : ages.map(ageText).join(" · ");

  /** Whose the event is, after its type: "дъщеря Анна Петрова", "с Елена Петрова". */
  const whose = (event: TimelineEvent): ReactNode => {
    const person = event.person;
    if (!person) return null;
    switch (event.relation) {
      case "own":
        return coupleLine ? link(person) : null;
      case "couple": {
        // Bulgarian says "със" before с and з.
        const long = /^[сз]/i.test(name(person));
        return (
          <>
            {long ? t("timeline.withLong") : t("timeline.with")} {link(person)}
          </>
        );
      }
      default: {
        const sex = person.sex === "male" || person.sex === "female" ? person.sex : "unknown";
        return (
          <>
            {t(`timeline.relation.${event.relation}.${sex}`)} {link(person)}
          </>
        );
      }
    }
  };

  const item = (event: TimelineEvent, year: number | null, ages: Age[]) => {
    const when = [eventDateText(t, formatDate, event), agesText(ages)].filter(Boolean).join(" · ");
    const who = whose(event);
    const details = [event.place, event.description].filter(Boolean).join(" · ");
    const own = event.relation === "own" || event.relation === "couple";
    return (
      <li className={own ? classes.row : `${classes.row} ${classes.relative}`}>
        <span className={classes.year}>{year ?? ""}</span>
        <span className={classes.axis} aria-hidden>
          <span className={classes.dot} />
        </span>
        <div className={classes.content}>
          {when && (
            <Text size="sm" c="dimmed">
              {when}
            </Text>
          )}
          <Text fw={own ? 600 : 500}>
            {eventLabel(t, event)}
            {who && <> — {who}</>}
          </Text>
          {details && (
            <Text size="sm" c="dimmed">
              {details}
            </Text>
          )}
        </div>
      </li>
    );
  };

  const lineChoices = [
    { value: "person", label: subject ? name(subject) : "" },
    ...data.person.couples.map((couple) => ({
      value: String(couple.id),
      label: couple.partner
        ? t("timeline.couple", {
            subject: subject ? name(subject) : "",
            name: name(couple.partner),
          })
        : t("timeline.coupleAlone", { subject: subject ? name(subject) : "" }),
    })),
  ];

  return (
    <Stack gap="md">
      <Group gap="md" align="flex-end">
        {data.person.couples.length > 0 && (
          <Select
            w={320}
            label={t("timeline.of")}
            data={lineChoices}
            value={String(line)}
            onChange={(value) => value && setLine(value === "person" ? "person" : Number(value))}
            allowDeselect={false}
          />
        )}
        {!coupleLine && (
          <Checkbox
            label={t("timeline.relatives")}
            checked={relatives}
            onChange={(event) => setRelatives(event.currentTarget.checked)}
            mb={8}
          />
        )}
      </Group>
      {rows.dated.length === 0 && rows.undated.length === 0 ? (
        <Text c="dimmed">{t("timeline.empty")}</Text>
      ) : (
        <ol className={classes.list} aria-label={t("nav.timeline")}>
          {rows.dated.map((row) => (
            <Fragment key={row.event.id}>
              {item(row.event, row.year, row.ages)}
              {row.gapAfter !== null && (
                <li className={`${classes.row} ${classes.gap}`}>
                  <span className={classes.year} />
                  <span className={classes.axis} aria-hidden />
                  <Text size="sm" c="dimmed" fs="italic" className={classes.content}>
                    {t("timeline.gap", { count: row.gapAfter })}
                  </Text>
                </li>
              )}
            </Fragment>
          ))}
        </ol>
      )}
      {rows.undated.length > 0 && (
        <>
          <Title order={4}>{t("timeline.undated")}</Title>
          <ol className={classes.list} aria-label={t("timeline.undated")}>
            {rows.undated.map((event) => (
              <Fragment key={event.id}>{item(event, null, [])}</Fragment>
            ))}
          </ol>
        </>
      )}
    </Stack>
  );
}
