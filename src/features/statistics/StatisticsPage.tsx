import {
  Alert,
  Anchor,
  Center,
  ColorSwatch,
  Loader,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router";
import { errorMessage } from "../../api/errors";
import { statisticsApi, type Average, type NameCount, type Statistics } from "../../api/statistics";
import { compareText } from "../../lib/collation";
import { useFormatDate } from "../dates/dateFormat";
import { labelColor } from "../relations/labelTexts";
import { formatName, useNameFormat } from "../people/names";
import { useOpenTree } from "../trees/treeContext";
import classes from "./Statistics.module.css";

/** Numbers about the whole tree (spec 6.16). */
export function StatisticsPage() {
  const { t } = useTranslation();
  const { tree, ready, revision } = useOpenTree();
  const [stats, setStats] = useState<Statistics | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (!tree) return;
    let cancelled = false;
    statisticsApi
      .get()
      .then((result) => {
        if (cancelled) return;
        setStats(result);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [tree, revision]);

  if (ready && !tree) return <Navigate to="/" replace />;
  return (
    <Stack gap="lg" maw={1100}>
      <Title order={2}>{t("nav.statistics")}</Title>
      {error ? (
        <Alert color="red">{errorMessage(t, error)}</Alert>
      ) : !stats ? (
        <Center h={200}>
          <Loader />
        </Center>
      ) : (
        <StatisticsView stats={stats} />
      )}
    </Stack>
  );
}

function useNumbers() {
  const { i18n } = useTranslation();
  const formatter = new Intl.NumberFormat(i18n.resolvedLanguage ?? "bg", {
    maximumFractionDigits: 1,
  });
  return (value: number) => formatter.format(value);
}

function Tile({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return (
    <Paper withBorder p="md">
      <Text size="sm" c="dimmed">
        {label}
      </Text>
      <div className={classes.tileValue}>{value}</div>
      {children ? (
        <Text size="xs" c="dimmed" mt={2}>
          {children}
        </Text>
      ) : null}
    </Paper>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <Title order={3} mb="sm">
        {title}
      </Title>
      {children}
    </section>
  );
}

function StatisticsView({ stats }: { stats: Statistics }) {
  const { t } = useTranslation();
  const number = useNumbers();
  const sexes = (
    [
      ["men", stats.bySex.male],
      ["women", stats.bySex.female],
      ["otherSex", stats.bySex.other],
      ["unknownSex", stats.bySex.unknown],
    ] as const
  )
    .filter(([, count], i) => i < 2 || count > 0)
    .map(([key, count]) => `${t(`statistics.${key}`)} ${number(count)}`)
    .join(" · ");

  return (
    <>
      <Section title={t("statistics.overview")}>
        <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }}>
          <Tile label={t("statistics.people")} value={number(stats.people)}>
            {sexes}
          </Tile>
          <Tile label={t("statistics.living")} value={number(stats.living)}>
            {t("statistics.deceased", { count: stats.deceased, value: number(stats.deceased) })}
          </Tile>
          <Tile label={t("statistics.couples")} value={number(stats.couples)}>
            {stats.childrenPerCouple === null
              ? null
              : t("statistics.childrenPerCouple", { value: number(stats.childrenPerCouple) })}
          </Tile>
          <Tile label={t("statistics.places")} value={number(stats.places)} />
          <Tile label={t("statistics.sources")} value={number(stats.sources)} />
          <Tile label={t("statistics.media")} value={number(stats.media)} />
        </SimpleGrid>
      </Section>

      <Section title={t("statistics.names")}>
        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          <NameList title={t("statistics.maleNames")} names={stats.maleNames} />
          <NameList title={t("statistics.femaleNames")} names={stats.femaleNames} />
          <NameList title={t("statistics.surnames")} names={stats.surnames} />
        </SimpleGrid>
      </Section>

      <Section title={t("clans.title")}>
        <Clans stats={stats} />
      </Section>

      <Section title={t("statistics.lifespan")}>
        <Lifespan stats={stats} />
      </Section>

      <Section title={t("statistics.births")}>
        <Births stats={stats} />
      </Section>
    </>
  );
}

function NameList({ title, names }: { title: string; names: NameCount[] }) {
  const { t } = useTranslation();
  const number = useNumbers();
  return (
    <Paper withBorder p="md">
      <Title order={4} mb="xs">
        {title}
      </Title>
      {names.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t("statistics.noNames")}
        </Text>
      ) : (
        <table className={classes.table} aria-label={title}>
          <tbody>
            {names.map((name) => (
              <tr key={name.forms.join("/")}>
                <th scope="row">{name.forms.join(" / ")}</th>
                <td className={classes.number}>{number(name.count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Paper>
  );
}

/** How many people have each clan; a click lists them (spec 6.16). */
function Clans({ stats }: { stats: Statistics }) {
  const { t } = useTranslation();
  const number = useNumbers();
  if (stats.clans.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        {t("statistics.noClans")}
      </Text>
    );
  }
  const clans = [...stats.clans].sort((a, b) => b.people - a.people || compareText(a.name, b.name));
  return (
    <Paper withBorder p="md" maw={640}>
      <table className={classes.table} aria-label={t("clans.title")}>
        <thead>
          <tr>
            <th scope="col">{t("clans.one")}</th>
            {(["peopleColumn", "menColumn", "womenColumn", "living"] as const).map((column) => (
              <th key={column} scope="col" className={classes.number}>
                {t(`statistics.${column}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {clans.map((clan) => (
            <tr key={clan.id}>
              <th scope="row" className={classes.clan}>
                <ColorSwatch
                  color={labelColor(clan.color)}
                  size={10}
                  display="inline-block"
                  mr={8}
                  aria-hidden
                />
                <Anchor component={Link} to={`/people?clan=${clan.id}`} size="sm">
                  {clan.name}
                </Anchor>
              </th>
              <td className={classes.number}>{number(clan.people)}</td>
              <td className={classes.number}>{number(clan.men)}</td>
              <td className={classes.number}>{number(clan.women)}</td>
              <td className={classes.number}>{number(clan.living)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Text size="sm" mt="sm">
        {t("statistics.noClan", { count: stats.withoutClan, value: number(stats.withoutClan) })}
      </Text>
      <Text size="xs" c="dimmed">
        {t("statistics.clansTwice")}
      </Text>
    </Paper>
  );
}

function Lifespan({ stats }: { stats: Statistics }) {
  const { t } = useTranslation();
  const number = useNumbers();
  const formatDate = useFormatDate();
  const nameFormat = useNameFormat();
  if (!stats.lifespan) {
    return (
      <Text size="sm" c="dimmed">
        {t("statistics.noLifespan")}
      </Text>
    );
  }
  const years = (average: Average) => t("statistics.years", { value: number(average.years) });
  const of = (average: Average) =>
    t("statistics.ofPeople", { count: average.people, value: number(average.people) });
  const tile = (label: string, average: Average | null) =>
    average ? (
      <Tile label={label} value={years(average)}>
        {of(average)}
      </Tile>
    ) : (
      <Tile label={label} value="—" />
    );

  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        {tile(t("statistics.lifespanAll"), stats.lifespan)}
        {tile(t("statistics.lifespanMale"), stats.maleLifespan)}
        {tile(t("statistics.lifespanFemale"), stats.femaleLifespan)}
      </SimpleGrid>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <Paper withBorder p="md">
          <Title order={4} mb="xs">
            {t("statistics.byCentury")}
          </Title>
          <table className={classes.table} aria-label={t("statistics.byCentury")}>
            <thead>
              <tr>
                <th scope="col">{t("statistics.born")}</th>
                <th scope="col" className={classes.number}>
                  {t("statistics.averageAge")}
                </th>
                <th scope="col" className={classes.number}>
                  {t("statistics.peopleColumn")}
                </th>
              </tr>
            </thead>
            <tbody>
              {stats.lifespanByCentury.map(({ from, average }) => (
                <tr key={from}>
                  <th scope="row">{t("statistics.range", { from, to: from + 99 })}</th>
                  <td className={classes.number}>{years(average)}</td>
                  <td className={classes.number}>{number(average.people)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Paper>
        <Paper withBorder p="md">
          <Title order={4} mb="xs">
            {t("statistics.oldest")}
          </Title>
          <table className={classes.table} aria-label={t("statistics.oldest")}>
            <tbody>
              {stats.oldest.map(({ person, years: age }) => (
                <tr key={person.id}>
                  <th scope="row">
                    <Anchor component={Link} to={`/people/${person.id}`} size="sm">
                      {formatName(person.name, nameFormat) || t("people.unnamed")}
                    </Anchor>{" "}
                    <Text span size="xs" c="dimmed">
                      {formatDate(person.birth)} – {formatDate(person.death)}
                    </Text>
                  </th>
                  <td className={classes.number}>
                    {t("statistics.years", { value: number(age) })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Paper>
      </SimpleGrid>
    </Stack>
  );
}

/** Births by decade: one series, so one color and no legend; the count is at the tip of
 * each bar, and the table itself is the accessible view. */
function Births({ stats }: { stats: Statistics }) {
  const { t } = useTranslation();
  const number = useNumbers();
  const decades = stats.birthsByDecade;
  if (decades.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        {t("statistics.noBirths")}
      </Text>
    );
  }
  const most = Math.max(...decades.map((decade) => decade.count));
  return (
    <Paper withBorder p="md">
      <table className={classes.table} aria-label={t("statistics.births")}>
        <thead>
          <tr>
            <th scope="col" className={classes.decade}>
              {t("statistics.decade")}
            </th>
            <th scope="col">{t("statistics.birthsColumn")}</th>
          </tr>
        </thead>
        <tbody>
          {decades.map(({ from, count }) => (
            <tr key={from}>
              <th scope="row" className={classes.decade}>
                {t("statistics.range", { from, to: from + 9 })}
              </th>
              <td>
                <div className={classes.track}>
                  {count > 0 ? (
                    <div
                      className={classes.bar}
                      style={{ width: `calc((100% - 4em) * ${count / most})` }}
                    />
                  ) : null}
                  <span className={classes.value}>{number(count)}</span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Paper>
  );
}
