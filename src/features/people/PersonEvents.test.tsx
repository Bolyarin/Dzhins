import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { PersonData } from "../../api/people";
import type { PlaceData } from "../../api/places";
import { FakeBackend, eventData, personData, placeData, treeItem } from "../../test/fakeBackend";
import { fill } from "../../test/fill";
import { renderApp } from "../../test/renderApp";

function openTree(people: PersonData[] = [], places: PlaceData[] = []) {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const placeIds = backend.addPlaces(...places);
  backend.addPeople(...people);
  return { backend, placeIds };
}

/** България > Пловдив > Баня, with the ids in that order. */
function plovdivPlaces(backend: FakeBackend): [number, number, number] {
  const [bulgaria] = backend.addPlaces(placeData("България", "country")) as [number];
  const [plovdiv] = backend.addPlaces(placeData("Пловдив", "province", bulgaria)) as [number];
  const [banya] = backend.addPlaces(placeData("Баня", "village", plovdiv)) as [number];
  return [bulgaria, plovdiv, banya];
}

async function newPersonDialog() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Добави човек" }));
  return within(await screen.findByRole("dialog", { name: "Нов човек" }));
}

/** Opens the person's profile from the list, then the edit form. */
async function editorFor(name: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("cell", { name }));
  await user.click(await screen.findByRole("button", { name: "Редактирай" }));
  return within(await screen.findByRole("dialog", { name: "Редакция на човек" }));
}

async function addEvent(dialog: ReturnType<typeof within>, kind: string) {
  const user = userEvent.setup();
  await user.click(await dialog.findByRole("button", { name: "Добави събитие" }));
  await user.click(await screen.findByRole("menuitem", { name: kind }));
  const groups = dialog.getAllByRole("group", { name: kind });
  return within(groups.at(-1) as HTMLElement);
}

describe("events in the person form", () => {
  it("adds a birth with an old-style date and a new place typed as a path", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    renderApp("/people");

    const dialog = await newPersonDialog();
    await fill(user, dialog.getByRole("textbox", { name: "Име" }), "Иван");
    const birth = await addEvent(dialog, "Раждане");
    await fill(user, birth.getByLabelText("Дата"), "21.2.1890 ст. ст.");
    expect(
      birth.getByText("Разбрано като: 21 февр. 1890 ст. ст. (5 март 1890 н. ст.)"),
    ).toBeVisible();
    await fill(user, birth.getByLabelText("Място"), "с. Баня, обл. Пловдив, България");
    expect(birth.getByText("Ново място. Ще се добави при запис.")).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(backend.callsTo("create_person")[0]).toMatchObject({
      person: {
        events: [
          {
            id: null,
            kind: "birth",
            customKind: "",
            date: { kind: "plain", calendar: "julian", start: { year: 1890, month: 2, day: 21 } },
            place: { new: "с. Баня, обл. Пловдив, България" },
            description: "",
          },
        ],
      },
    });
    // The list shows the birth with the full name of the new place.
    expect(await screen.findByRole("cell", { name: "21 февр. 1890 ст. ст." })).toBeVisible();
    expect(screen.getByRole("cell", { name: "Баня, Пловдив, България" })).toBeVisible();
  });

  it("picks an existing place from the suggestions", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    const [, , banya] = plovdivPlaces(backend);
    backend.addPeople(personData("Иван", "Петров"));
    renderApp("/people");

    const dialog = await editorFor("Иван Петров");
    const birth = await addEvent(dialog, "Раждане");
    await fill(user, birth.getByLabelText("Място"), "bania");
    await user.click(await screen.findByRole("option", { name: /Баня, Пловдив, България/ }));
    expect(birth.getByLabelText("Място")).toHaveValue("Баня, Пловдив, България");
    expect(birth.queryByText("Ново място. Ще се добави при запис.")).not.toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await waitFor(() => expect(backend.callsTo("update_person")).toHaveLength(1));
    expect(backend.personNamed("Иван")?.events[0]?.place).toEqual({ id: banya });
  });

  it("shows saved events, keeps free text and removes an event", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    const [, , banya] = plovdivPlaces(backend);
    backend.addPeople(
      personData("Иван", "Петров", {
        events: [
          eventData(
            "birth",
            { kind: "plain", start: { year: 1890, month: 3, day: 5 } },
            { id: banya },
          ),
          eventData("death", { kind: "text", text: "по време на войната" }),
        ],
      }),
    );
    renderApp("/people");

    const dialog = await editorFor("Иван Петров");
    const birth = within(await dialog.findByRole("group", { name: "Раждане" }));
    expect(birth.getByLabelText("Дата")).toHaveValue("5 март 1890");
    expect(birth.getByLabelText("Място")).toHaveValue("Баня, Пловдив, България");
    const death = within(dialog.getByRole("group", { name: "Смърт" }));
    expect(death.getByLabelText("Дата")).toHaveValue("по време на войната");
    expect(
      death.getByText("Не е разпозната дата. Ще се запише като свободен текст."),
    ).toBeVisible();

    await user.click(death.getByRole("button", { name: "Премахни събитието" }));
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    await waitFor(() => expect(backend.callsTo("update_person")).toHaveLength(1));
    const saved = backend.callsTo("update_person")[0]?.person as PersonData;
    expect(saved.events).toEqual([
      {
        id: expect.any(Number) as number,
        kind: "birth",
        customKind: "",
        time: null,
        registered: null,
        bothRites: false,
        date: { kind: "plain", start: { year: 1890, month: 3, day: 5 } },
        place: { id: banya },
        description: "",
        note: "",
        citations: [],
      },
    ]);
  });

  it("has a time only on a known day, and clears it on save when the date stops being one", async () => {
    const user = userEvent.setup();
    const exact = { kind: "plain" as const, start: { year: 1890, month: 3, day: 5 } };
    const { backend } = openTree([
      personData("Иван", "Петров", { events: [{ ...eventData("birth", exact), time: "14:30" }] }),
    ]);
    renderApp("/people");
    const note = "Часът ще се изчисти при запис, защото датата не е точна.";

    let dialog = await editorFor("Иван Петров");
    let birth = within(await dialog.findByRole("group", { name: "Раждане" }));
    expect(birth.getByLabelText("Час")).toHaveValue("14:30");
    expect(birth.queryByText(note)).not.toBeInTheDocument();

    await user.clear(birth.getByLabelText("Дата"));
    await fill(user, birth.getByLabelText("Дата"), "март 1890");
    expect(birth.queryByLabelText("Час")).not.toBeInTheDocument();
    expect(birth.getByText(note)).toBeVisible();
    // Typing an exact date again brings the time back.
    await user.clear(birth.getByLabelText("Дата"));
    await fill(user, birth.getByLabelText("Дата"), "6.3.1890");
    expect(birth.getByLabelText("Час")).toHaveValue("14:30");
    await user.clear(birth.getByLabelText("Час"));
    await fill(user, birth.getByLabelText("Час"), "07:05");
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    await waitFor(() => expect(backend.personNamed("Иван")?.events[0]?.time).toBe("07:05"));
    expect(await screen.findByText("6 март 1890, 07:05")).toBeVisible();

    await user.click(await screen.findByRole("button", { name: "Редактирай" }));
    dialog = within(await screen.findByRole("dialog", { name: "Редакция на човек" }));
    birth = within(await dialog.findByRole("group", { name: "Раждане" }));
    await user.clear(birth.getByLabelText("Дата"));
    await fill(user, birth.getByLabelText("Дата"), "ок. 1890");
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    await waitFor(() => expect(backend.callsTo("update_person")).toHaveLength(2));
    const saved = backend.callsTo("update_person")[1]?.person as PersonData;
    expect(saved.events[0]).toMatchObject({ date: { kind: "about" }, time: null });
  });

  it("reads a time typed as digits on the 24-hour clock", async () => {
    const user = userEvent.setup();
    const { backend } = openTree([personData("Иван", "Петров")]);
    renderApp("/people");

    const dialog = await editorFor("Иван Петров");
    const birth = await addEvent(dialog, "Раждане");
    await fill(user, birth.getByLabelText("Дата"), "5.3.1890");
    const time = birth.getByLabelText("Час");
    await user.type(time, "0030");
    await user.tab();
    expect(time).toHaveValue("00:30");
    await user.clear(time);
    // Enter saves without leaving the field.
    await user.type(time, "0930{Enter}");
    await waitFor(() => expect(backend.personNamed("Иван")?.events[0]?.time).toBe("09:30"));
  });

  it("does not save a time that cannot be read, and says why", async () => {
    const user = userEvent.setup();
    const { backend } = openTree([personData("Иван", "Петров")]);
    renderApp("/people");
    const message = "Въведете час от 00:00 до 23:59, напр. 09:30.";

    const dialog = await editorFor("Иван Петров");
    const birth = await addEvent(dialog, "Раждане");
    await fill(user, birth.getByLabelText("Дата"), "5.3.1890");
    const time = birth.getByLabelText<HTMLInputElement>("Час");
    await user.type(time, "2460");
    expect(birth.queryByText(message)).not.toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(await birth.findByText(message)).toBeVisible();
    expect(time.validationMessage).toBe(message);
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    expect(backend.callsTo("update_person")).toHaveLength(0);

    await user.clear(time);
    await user.type(time, "12:30");
    expect(birth.queryByText(message)).not.toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    await waitFor(() => expect(backend.personNamed("Иван")?.events[0]?.time).toBe("12:30"));
  });

  it("keeps when a birth was registered, only for a birth", async () => {
    const user = userEvent.setup();
    const { backend } = openTree([personData("Иван", "Петров")]);
    renderApp("/people");

    const dialog = await editorFor("Иван Петров");
    const death = await addEvent(dialog, "Смърт");
    expect(death.queryByLabelText("Записан на")).not.toBeInTheDocument();
    await user.click(death.getByRole("button", { name: "Премахни събитието" }));
    const birth = await addEvent(dialog, "Раждане");
    await fill(user, birth.getByLabelText("Дата"), "5.3.1890");
    await fill(user, birth.getByLabelText("Записан на"), "12.4.1891");
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await waitFor(() =>
      expect(backend.personNamed("Иван")?.events[0]).toMatchObject({
        date: { start: { year: 1890, month: 3, day: 5 } },
        registered: { kind: "plain", start: { year: 1891, month: 4, day: 12 } },
        time: null,
      }),
    );
    expect(await screen.findByText("5 март 1890 (записан 12 апр. 1891)")).toBeVisible();
  });

  it("warns about a date that does not exist", async () => {
    const user = userEvent.setup();
    openTree([personData("Иван", "Петров")]);
    renderApp("/people");

    const dialog = await editorFor("Иван Петров");
    const birth = await addEvent(dialog, "Раждане");
    await fill(user, birth.getByLabelText("Дата"), "31.02.1890");
    expect(birth.getByText("Няма такава дата. Ще се запише като свободен текст.")).toBeVisible();
  });

  it("adds an event of the user's own type", async () => {
    const user = userEvent.setup();
    const { backend } = openTree([personData("Иван", "Петров")]);
    renderApp("/people");

    const dialog = await editorFor("Иван Петров");
    const other = await addEvent(dialog, "Друго");
    await fill(user, other.getByLabelText("Име на вида"), "Кумство");
    await fill(user, other.getByRole("textbox", { name: "Описание" }), "на Мария");
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await waitFor(() => expect(backend.personNamed("Иван")?.events).toHaveLength(1));
    expect(backend.personNamed("Иван")?.events[0]).toMatchObject({
      kind: "other",
      customKind: "Кумство",
      description: "на Мария",
    });
  });

  it("saves the period of an additional name", async () => {
    const user = userEvent.setup();
    const { backend } = openTree([personData("Мария", "Петрова")]);
    renderApp("/people");

    const dialog = await editorFor("Мария Петрова");
    await user.click(dialog.getByRole("button", { name: "Добави друго име" }));
    await fill(user, dialog.getByLabelText("Период"), "от 1912");
    expect(dialog.getByText("Разбрано като: от 1912")).toBeVisible();
    await fill(
      user,
      dialog.getAllByRole("textbox", { name: "Фамилия" })[1] as HTMLElement,
      "Иванова",
    );
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await waitFor(() => expect(backend.personNamed("Мария")?.otherNames).toHaveLength(1));
    expect(backend.personNamed("Мария")?.otherNames[0]?.date).toEqual({
      kind: "period",
      start: { year: 1912 },
    });
  });

  it("undoes a save together with the place it created", async () => {
    const user = userEvent.setup();
    const { backend } = openTree([personData("Иван", "Петров")]);
    renderApp("/people");

    const dialog = await editorFor("Иван Петров");
    const birth = await addEvent(dialog, "Раждане");
    await fill(user, birth.getByLabelText("Място"), "Карлово, България");
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    await waitFor(() => expect(backend.places.size).toBe(2));

    await user.click(
      await screen.findByRole("button", { name: "Отмени: редакция на Иван Петров" }),
    );
    await waitFor(() => expect(backend.places.size).toBe(0));
    expect(backend.personNamed("Иван")?.events).toEqual([]);
  });
});

describe("birth and death in the people list", () => {
  const born = (given: string, day: number, month: number, julian = false) =>
    personData(given, "", {
      events: [
        eventData("birth", {
          kind: "plain",
          ...(julian ? { calendar: "julian" as const } : {}),
          start: { year: 1890, month, day },
        }),
      ],
    });

  function shownNames(): string[] {
    const table = screen.getByRole("table", { name: "Хора" });
    return within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[0]?.textContent ?? "");
  }

  it("sorts by birth date with old and new style on one scale", async () => {
    const user = userEvent.setup();
    openTree([
      // 21 Feb 1890 old style is 5 Mar 1890 new style.
      born("Ангел", 21, 2, true),
      born("Борис", 1, 3),
      born("Васил", 10, 3),
      personData("Георги"),
    ]);
    renderApp("/people");

    await waitFor(() => expect(shownNames()).toEqual(["Ангел", "Борис", "Васил", "Георги"]));
    await user.click(screen.getByRole("button", { name: "Раждане" }));
    await waitFor(() => expect(shownNames()).toEqual(["Борис", "Ангел", "Васил", "Георги"]));
    await user.click(screen.getByRole("button", { name: /Раждане/ }));
    // Newest first; no date stays last.
    await waitFor(() => expect(shownNames()).toEqual(["Васил", "Ангел", "Борис", "Георги"]));
  });

  it("sorts the births of one day by time, the ones without a time last", async () => {
    const user = userEvent.setup();
    const twin = (given: string, time: string | null) => {
      const person = born(given, 5, 3);
      return { ...person, events: person.events.map((event) => ({ ...event, time })) };
    };
    openTree([
      twin("Ангел", null),
      twin("Борис", "14:45"),
      twin("Васил", "14:30"),
      born("Георги", 6, 3),
    ]);
    renderApp("/people");

    await waitFor(() => expect(shownNames()).toHaveLength(4));
    await user.click(screen.getByRole("button", { name: "Раждане" }));
    await waitFor(() => expect(shownNames()).toEqual(["Васил", "Борис", "Ангел", "Георги"]));
  });

  it("shows dates in the format chosen in the settings", async () => {
    const user = userEvent.setup();
    openTree([born("Борис", 5, 3)]);
    renderApp("/settings");

    await user.click(await screen.findByRole("radio", { name: "05.03.1890" }));
    await user.click(screen.getByRole("link", { name: "Хора" }));
    expect(await screen.findByRole("cell", { name: "05.03.1890" })).toBeVisible();
  });

  it("counts someone with a death event as deceased", async () => {
    openTree([
      personData("Иван", "Петров", { sex: "male", events: [eventData("death")] }),
      personData("Петър", "Иванов", { sex: "male" }),
    ]);
    renderApp("/people");

    expect(await screen.findByRole("cell", { name: "Починал" })).toBeVisible();
    expect(screen.getByRole("cell", { name: "Жив" })).toBeVisible();
  });
});
