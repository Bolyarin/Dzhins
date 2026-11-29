//! Made-up people for trying the app with a big tree (plan 1.2: "10 000 people scroll
//! smoothly"), with births, deaths and places. The UI offers this only in development
//! builds.

use super::TreeFile;
use super::dates::{Calendar, DateKind, DatePart, DateValue};
use super::events::{EventData, EventKind, PlaceRef};
use super::history::{Action, ChangeLabel};
use super::people::{
    LivingStatus, NameFields, OtherName, OtherNameKind, PersonData, Sex, insert_person,
};
use super::places::resolve_place;
use crate::error::{AppError, AppResult, ErrorCode};

/// The most people one call may add.
pub const MAX_SAMPLE_PEOPLE: u32 = 100_000;

const MALE_NAMES: &[(&str, &str, &str)] = &[
    // (given name, patronymic/surname root, Latin given name)
    ("Иван", "Иванов", "Ivan"),
    ("Георги", "Георгиев", "Georgi"),
    ("Димитър", "Димитров", "Dimitar"),
    ("Петър", "Петров", "Petar"),
    ("Никола", "Николов", "Nikola"),
    ("Христо", "Христов", "Hristo"),
    ("Стоян", "Стоянов", "Stoyan"),
    ("Тодор", "Тодоров", "Todor"),
    ("Атанас", "Атанасов", "Atanas"),
    ("Васил", "Василев", "Vasil"),
    ("Йордан", "Йорданов", "Yordan"),
    ("Стефан", "Стефанов", "Stefan"),
    ("Александър", "Александров", "Aleksandar"),
    ("Кирил", "Кирилов", "Kiril"),
    ("Борис", "Борисов", "Boris"),
    ("Цветан", "Цветанов", "Tsvetan"),
    ("Живко", "Живков", "Zhivko"),
    ("Ангел", "Ангелов", "Angel"),
    ("Илия", "Илиев", "Iliya"),
    ("Костадин", "Костадинов", "Kostadin"),
    ("Младен", "Младенов", "Mladen"),
    ("Райко", "Райков", "Rayko"),
    ("Минчо", "Минчев", "Mincho"),
    ("Щерю", "Щерев", "Shteryu"),
];

const FEMALE_NAMES: &[(&str, &str)] = &[
    ("Мария", "Maria"),
    ("Елена", "Elena"),
    ("Иванка", "Ivanka"),
    ("Йорданка", "Yordanka"),
    ("Пенка", "Penka"),
    ("Цветана", "Tsvetana"),
    ("Румяна", "Rumyana"),
    ("Надежда", "Nadezhda"),
    ("Росица", "Rositsa"),
    ("Гергана", "Gergana"),
    ("Станка", "Stanka"),
    ("Райна", "Rayna"),
    ("Велика", "Velika"),
    ("Тодорка", "Todorka"),
    ("Живка", "Zhivka"),
    ("Божана", "Bozhana"),
    ("Десислава", "Desislava"),
    ("Юлия", "Yulia"),
    ("Яна", "Yana"),
    ("Щилияна", "Shtiliyana"),
];

const SURNAMES: &[&str] = &[
    "Петров",
    "Иванов",
    "Георгиев",
    "Димитров",
    "Желев",
    "Стоянов",
    "Христов",
    "Николов",
    "Тодоров",
    "Попов",
    "Колев",
    "Ангелов",
    "Атанасов",
    "Йорданов",
    "Маринов",
    "Цветков",
    "Чернев",
    "Шишков",
    "Вълчев",
    "Ковачев",
    "Бояджиев",
    "Златев",
    "Радев",
    "Кънчев",
    "Михайлов",
    "Делчев",
    "Янков",
    "Щерев",
    "Ценов",
    "Бакалов",
];

/// Where the made-up people are born and die (created on first use, then reused).
const PLACES: &[&str] = &[
    "с. Баня, обл. Пловдив, България",
    "гр. Карлово, обл. Пловдив, България",
    "гр. Пловдив, обл. Пловдив, България",
    "с. Брестник, обл. Пловдив, България",
    "гр. Банско, обл. Благоевград, България",
    "с. Добърско, обл. Благоевград, България",
    "гр. Разлог, обл. Благоевград, България",
    "гр. София, обл. София, България",
    "с. Чепинци, обл. София, България",
    "гр. Габрово, обл. Габрово, България",
    "с. Боженци, обл. Габрово, България",
    "гр. Велико Търново, обл. Велико Търново, България",
    "с. Арбанаси, обл. Велико Търново, България",
    "гр. Солун, Гърция",
    "гр. Одрин, Турция",
];

/// The last year a made-up person can die in.
const LAST_YEAR: i32 = 2025;

/// A small, fixed pseudo-random generator (xorshift), so the app needs no extra crate.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }

    fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        &items[self.below(items.len())]
    }

    fn chance(&mut self, percent: usize) -> bool {
        self.below(100) < percent
    }
}

fn feminine(surname: &str) -> String {
    format!("{surname}а")
}

/// A date in `year`: mostly exact, sometimes only the year, "about" or month and year.
/// Some dates before 1916 are old style.
fn sample_date(rng: &mut Rng, year: i32) -> DateValue {
    let month = Some(1 + rng.below(12) as u8);
    let day = Some(1 + rng.below(28) as u8);
    let roll = rng.below(100);
    let (kind, start) = match roll {
        0..55 => (DateKind::Plain, DatePart { year, month, day }),
        55..80 => (
            DateKind::Plain,
            DatePart {
                year,
                month: None,
                day: None,
            },
        ),
        80..90 => (
            DateKind::About,
            DatePart {
                year,
                month: None,
                day: None,
            },
        ),
        _ => (
            DateKind::Plain,
            DatePart {
                year,
                month,
                day: None,
            },
        ),
    };
    let calendar = if year < 1916 && start.month.is_some() && rng.chance(30) {
        Calendar::Julian
    } else {
        Calendar::Gregorian
    };
    DateValue {
        kind,
        calendar,
        start: Some(start),
        end: None,
        text: String::new(),
    }
}

fn sample_event(
    rng: &mut Rng,
    kind: EventKind,
    year: i32,
    places: &[i64],
    place_percent: usize,
) -> EventData {
    EventData {
        id: None,
        kind,
        custom_kind: String::new(),
        date: rng.chance(95).then(|| sample_date(rng, year)),
        place: rng
            .chance(place_percent)
            .then(|| PlaceRef::Id(*rng.pick(places))),
        description: String::new(),
        note: String::new(),
        citations: Vec::new(),
    }
}

/// Births for most people, deaths for most of those born before 1945.
fn sample_events(rng: &mut Rng, places: &[i64]) -> Vec<EventData> {
    let born = 1820 + rng.below(196) as i32;
    let mut events = Vec::new();
    if rng.chance(90) {
        events.push(sample_event(rng, EventKind::Birth, born, places, 75));
    }
    if (born < 1945 && rng.chance(85)) || rng.chance(5) {
        let died = (born + 1 + rng.below(95) as i32).min(LAST_YEAR);
        events.push(sample_event(rng, EventKind::Death, died, places, 50));
    }
    events
}

fn sample_person(rng: &mut Rng, places: &[i64]) -> PersonData {
    let female = rng.chance(50);
    let (_, father_root, _) = *rng.pick(MALE_NAMES);
    let surname = *rng.pick(SURNAMES);

    let (sex, given, latin_given, patronymic, surname) = if female {
        let (given, latin) = *rng.pick(FEMALE_NAMES);
        (
            Sex::Female,
            given,
            latin,
            feminine(father_root),
            feminine(surname),
        )
    } else {
        let (given, _, latin) = *rng.pick(MALE_NAMES);
        (
            Sex::Male,
            given,
            latin,
            father_root.to_string(),
            surname.to_string(),
        )
    };

    let mut other_names = Vec::new();
    let mut birth_surname = String::new();
    if female && rng.chance(40) {
        birth_surname = feminine(rng.pick(SURNAMES));
        other_names.push(OtherName {
            id: None,
            kind: OtherNameKind::Birth,
            name: NameFields {
                given: given.into(),
                surname: birth_surname.clone(),
                ..NameFields::default()
            },
            date: None,
            citations: Vec::new(),
        });
    }
    if rng.chance(10) {
        other_names.push(OtherName {
            id: None,
            kind: OtherNameKind::Latin,
            name: NameFields {
                given: latin_given.into(),
                ..NameFields::default()
            },
            date: None,
            citations: Vec::new(),
        });
    }

    PersonData {
        sex,
        // Worked out from the events.
        living: LivingStatus::Auto,
        name: NameFields {
            given: given.into(),
            patronymic,
            surname,
            birth_surname,
            ..NameFields::default()
        },
        other_names,
        events: sample_events(rng, places),
        note: String::new(),
        citations: Vec::new(),
        name_citations: Vec::new(),
    }
}

impl TreeFile {
    /// Adds `count` made-up people as one undo step.
    pub fn add_sample_people(&mut self, count: u32, seed: u64) -> AppResult<()> {
        if count == 0 || count > MAX_SAMPLE_PEOPLE {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                format!("between 1 and {MAX_SAMPLE_PEOPLE} people, not {count}"),
            ));
        }
        let label = ChangeLabel::new(Action::AddSamplePeople, count.to_string());
        let now = super::people::now();
        // xorshift must not start at zero.
        let mut rng = Rng(seed | 1);
        self.edit(label, |edit| {
            let places = PLACES
                .iter()
                .map(|path| resolve_place(edit, path))
                .collect::<AppResult<Vec<_>>>()?;
            for _ in 0..count {
                insert_person(edit, &sample_person(&mut rng, &places), now)?;
            }
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::people::tests::new_tree;
    use std::time::Instant;

    #[test]
    fn adds_ten_thousand_people_lists_them_quickly_and_undoes_them_in_one_step() {
        let (_dir, mut tree) = new_tree();
        tree.add_sample_people(10_000, 42).unwrap();

        let started = Instant::now();
        let people = tree.list_people().unwrap();
        let elapsed = started.elapsed();
        assert_eq!(people.len(), 10_000);
        // Generous, because tests run unoptimised; in a release build it takes milliseconds.
        assert!(elapsed.as_secs_f64() < 2.0, "listing took {elapsed:?}");

        assert!(people.iter().all(|p| !p.name.given.is_empty()));
        assert!(people.iter().any(|p| p.sex == Sex::Female));
        assert!(people.iter().any(|p| !p.other_names.is_empty()));
        let born_somewhere = people
            .iter()
            .filter(|p| {
                p.birth
                    .as_ref()
                    .is_some_and(|b| b.place.ends_with("България"))
            })
            .count();
        assert!(born_somewhere > 5_000, "{born_somewhere}");
        assert!(people.iter().any(|p| p.deceased) && people.iter().any(|p| !p.deceased));
        assert_eq!(tree.list_places().unwrap().len(), 23);

        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::AddSamplePeople, "10000"))
        );
        tree.undo().unwrap();
        assert!(tree.list_people().unwrap().is_empty());
        tree.redo().unwrap();
        assert_eq!(tree.list_people().unwrap().len(), 10_000);
    }

    #[test]
    fn refuses_silly_counts() {
        let (_dir, mut tree) = new_tree();
        assert_eq!(
            tree.add_sample_people(0, 1).unwrap_err().code,
            ErrorCode::InvalidInput
        );
        assert_eq!(
            tree.add_sample_people(MAX_SAMPLE_PEOPLE + 1, 1)
                .unwrap_err()
                .code,
            ErrorCode::InvalidInput
        );
    }

    #[test]
    fn female_names_get_feminine_surnames() {
        let mut rng = Rng(7);
        for _ in 0..200 {
            let person = sample_person(&mut rng, &[1]);
            if person.sex == Sex::Female {
                assert!(person.name.surname.ends_with('а'), "{:?}", person.name);
                assert!(person.name.patronymic.ends_with('а'), "{:?}", person.name);
            }
        }
    }

    #[test]
    fn made_up_dates_are_valid_and_reuse_the_places() {
        let mut rng = Rng(11);
        for _ in 0..2_000 {
            for event in sample_events(&mut rng, &[1, 2]) {
                if let Some(date) = event.date {
                    assert!(date.clone().cleaned().is_ok(), "{date:?}");
                }
            }
        }

        let (_dir, mut tree) = new_tree();
        tree.add_sample_people(10, 1).unwrap();
        tree.add_sample_people(10, 2).unwrap();
        assert_eq!(
            tree.list_places().unwrap().len(),
            23,
            "the second call reuses them"
        );
    }
}
