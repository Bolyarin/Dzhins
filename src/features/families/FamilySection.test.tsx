import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { PersonData } from "../../api/people";
import { FakeBackend, eventData, familyData, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

const year = (y: number) => ({ kind: "plain" as const, start: { year: y } });

function born(given: string, surname: string, sex: PersonData["sex"], birthYear: number) {
  return personData(given, surname, { sex, events: [eventData("birth", year(birthYear))] });
}

function openTree(...people: PersonData[]) {
  const backend = new FakeBackend([treeItem("Примерови", { isOpen: true })]).install();
  const ids = backend.addPeople(...people);
  return { backend, ids };
}

/** Opens the person's profile from the list, then the form on the family tab. */
async function familyOf(name: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("cell", { name }));
  await user.click(await screen.findByRole("button", { name: "Семейство" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Редакция на човек" }));
  await dialog.findByText("Родители");
  return dialog;
}

describe("family section", () => {
  it("shows parents, siblings and half-siblings, partners and children", async () => {
    const { backend, ids } = openTree(
      born("Георги", "Петров", "male", 1860),
      born("Мария", "Петрова", "female", 1865),
      born("Елена", "Петрова", "female", 1862),
      born("Иван", "Петров", "male", 1890),
      born("Петър", "Петров", "male", 1892),
      born("Стоян", "Петров", "male", 1886),
      born("Пенка", "Петрова", "female", 1895),
      born("Христо", "Петров", "male", 1925),
    );
    const [georgi, maria, elena, ivan, petar, stoyan, penka, hristo] = ids as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    backend.addFamilies(
      familyData(georgi, maria, [ivan, petar], { kind: "marriage" }),
      familyData(georgi, elena, [stoyan]),
      familyData(ivan, penka, [], {
        kind: "marriage",
        events: [eventData("civil_marriage", year(1915))],
        children: [
          {
            personId: hristo,
            relation1: "adopted",
            relation2: "adopted",
            inherit1: "auto",
            inherit2: "auto",
          },
        ],
      }),
    );
    renderApp("/people");

    const dialog = await familyOf("Иван Петров");
    expect(dialog.getByRole("button", { name: "Георги Петров" })).toBeVisible();
    expect(dialog.getByRole("button", { name: "Мария Петрова" })).toBeVisible();
    expect(dialog.getByText("брак")).toBeVisible();
    // Петър is a brother, Стоян a half-brother.
    expect(dialog.getByRole("button", { name: "Петър Петров" })).toBeVisible();
    expect(dialog.getByText("полубрат")).toBeVisible();
    expect(dialog.getByRole("button", { name: "Стоян Петров" })).toBeVisible();
    // The couple with Пенка and the adopted Христо.
    expect(dialog.getByRole("button", { name: "Пенка Петрова" })).toBeVisible();
    expect(dialog.getByText("брак · 1915")).toBeVisible();
    expect(dialog.getByRole("button", { name: "Христо Петров" })).toBeVisible();
    expect(dialog.getByText("осиновено")).toBeVisible();
    expect(dialog.getByText("р. 1925")).toBeVisible();
  });

  it("says that the parents of siblings are unknown", async () => {
    const { backend, ids } = openTree(
      personData("Тестимир", "Примеров", { sex: "male" }),
      personData("Пробчо", "Примеров", { sex: "male" }),
    );
    backend.addFamilies(familyData(null, null, ids));
    renderApp(`/people/${ids[0]}`);

    expect(await screen.findByText("Неизвестни")).toBeVisible();
    expect(screen.getByRole("button", { name: "Пробчо Примеров" })).toBeVisible();
    expect(screen.queryByText("Няма въведени родители.")).not.toBeInTheDocument();
  });

  it("says that no parents are entered without a family of the parents", async () => {
    const { ids } = openTree(personData("Тестимир", "Примеров", { sex: "male" }));
    renderApp(`/people/${ids[0]}`);

    expect(await screen.findByText("Няма въведени родители.")).toBeVisible();
    expect(screen.queryByText("Неизвестни")).not.toBeInTheDocument();
  });

  it("adds a father with a suggested surname, in one undo step", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree(personData("Мария", "Петрова", { sex: "female" }));
    renderApp("/people");

    const dialog = await familyOf("Мария Петрова");
    await user.click(dialog.getByRole("button", { name: "Добави баща" }));
    expect(await dialog.findByText("Баща на Мария Петрова")).toBeVisible();
    // The father of "Петрова" is "Петров".
    expect(dialog.getByRole("textbox", { name: "Фамилия" })).toHaveValue("Петров");
    await user.type(dialog.getByRole("textbox", { name: "Име" }), "Георги");
    await user.type(dialog.getByLabelText("Дата на раждане"), "1860");
    await user.click(dialog.getByRole("button", { name: "Добави" }));

    expect(await dialog.findByRole("button", { name: "Георги Петров" })).toBeVisible();
    expect(backend.callsTo("add_relative")[0]).toEqual({
      personId: ids[0],
      relative: {
        kind: "father",
        person: {
          new: {
            sex: "male",
            living: "auto",
            name: expect.objectContaining({ given: "Георги", surname: "Петров" }) as unknown,
            otherNames: [],
            events: [
              {
                id: null,
                kind: "birth",
                customKind: "",
                time: null,
                registered: null,
                bothRites: false,
                date: { kind: "plain", start: { year: 1860 } },
                place: null,
                description: "",
                note: "",
                citations: [],
              },
            ],
            note: "",
            citations: [],
            nameCitations: [],
          },
        },
        familyId: null,
        relation: "biological",
      },
    });
    expect(
      screen.getByRole("button", { name: "Отмени: добавяне на баща Георги Петров" }),
    ).toBeInTheDocument();
  });

  it("adds a daughter whose surname follows her sex, and an adopted son", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree(personData("Иван", "Петров", { sex: "male" }));
    renderApp("/people");

    const dialog = await familyOf("Иван Петров");
    await user.click(dialog.getByRole("button", { name: "Добави дете" }));
    await dialog.findByText("Дете на Иван Петров");
    await user.click(dialog.getByRole("radio", { name: "Жена" }));
    expect(dialog.getByRole("textbox", { name: "Фамилия" })).toHaveValue("Петрова");
    await user.type(dialog.getByRole("textbox", { name: "Име" }), "Елена");
    await user.click(dialog.getByRole("button", { name: "Добави" }));
    expect(await dialog.findByRole("button", { name: "Елена Петрова" })).toBeVisible();

    // Now there is a couple (Иван alone); its own "add child" button is used.
    await user.click(dialog.getByRole("button", { name: "Добави дете" }));
    await dialog.findByText("Дете на Иван Петров");
    await user.click(dialog.getByRole("radio", { name: "Мъж" }));
    await user.type(dialog.getByRole("textbox", { name: "Име" }), "Христо");
    await user.click(dialog.getByLabelText("Връзка"));
    await user.click(await screen.findByRole("option", { name: "осиновено" }));
    await user.click(dialog.getByRole("button", { name: "Добави" }));

    expect(await dialog.findByRole("button", { name: "Христо Петров" })).toBeVisible();
    expect(dialog.getByText("осиновено")).toBeVisible();
    const second = backend.callsTo("add_relative")[1]?.relative as {
      relation: string;
      familyId: number;
    };
    expect(second.relation).toBe("adopted");
    expect(second.familyId).toBe(backend.couplesOf(ids[0] as number)[0]?.id);
  });

  it("links someone already in the tree as a partner", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree(
      personData("Иван", "Петров", { sex: "male" }),
      personData("Мария", "Иванова", { sex: "female" }),
    );
    renderApp("/people");

    const dialog = await familyOf("Иван Петров");
    await user.click(dialog.getByRole("button", { name: "Добави партньор" }));
    await dialog.findByText("Партньор на Иван Петров");
    await user.click(dialog.getByRole("radio", { name: "От дървото" }));
    expect(dialog.getByRole("button", { name: "Добави" })).toBeDisabled();
    await user.type(await dialog.findByRole("textbox", { name: "Човек" }), "mari");
    await user.click(await screen.findByRole("option", { name: /Мария Иванова/ }));
    await user.click(dialog.getByRole("button", { name: "Добави" }));

    expect(await dialog.findByRole("button", { name: "Мария Иванова" })).toBeVisible();
    expect(backend.couplesOf(ids[0] as number)[0]).toMatchObject({
      kind: "marriage",
      partner2: ids[1],
    });
  });

  it("explains a refused relative", async () => {
    const user = userEvent.setup();
    const { backend } = openTree(personData("Иван", "Петров"));
    renderApp("/people");

    const dialog = await familyOf("Иван Петров");
    await user.click(dialog.getByRole("button", { name: "Добави брат или сестра" }));
    backend.failNext("add_relative", "relationshipLoop");
    await user.click(await dialog.findByRole("button", { name: "Добави" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "Така някой би станал свой собствен родител или предшественик.",
    );
  });

  it("edits a couple: type, events, and how a child is related to each parent", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree(
      personData("Иван", "Петров", { sex: "male" }),
      personData("Мария", "Петрова", { sex: "female" }),
      personData("Стоян", "Петров", { sex: "male" }),
    );
    const [ivan, maria, stoyan] = ids as [number, number, number];
    const [family] = backend.addFamilies(familyData(ivan, maria, [stoyan])) as [number];
    renderApp("/people");

    const dialog = await familyOf("Иван Петров");
    await user.click(dialog.getByRole("button", { name: "Редактирай семейството" }));
    expect(await dialog.findByText("Събития на двойката")).toBeVisible();
    expect(dialog.getByRole("textbox", { name: "Партньор 1" })).toHaveValue("Иван Петров");

    await user.click(dialog.getByLabelText("Тип"));
    await user.click(await screen.findByRole("option", { name: "граждански съюз" }));
    const child = within(dialog.getByRole("group", { name: "Стоян Петров" }));
    await user.click(child.getByLabelText("Връзка с Мария Петрова"));
    await user.click(await screen.findByRole("option", { name: "доведено" }));
    await user.click(dialog.getByRole("button", { name: "Добави събитие" }));
    await user.click(await screen.findByRole("menuitem", { name: "Граждански брак" }));
    await user.type(dialog.getByLabelText("Дата"), "1915");
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await waitFor(() => expect(backend.callsTo("update_family")).toHaveLength(1));
    expect(backend.callsTo("update_family")[0]).toMatchObject({
      id: family,
      family: {
        kind: "civil_union",
        partner1: ivan,
        partner2: maria,
        events: [{ kind: "civil_marriage", date: { kind: "plain", start: { year: 1915 } } }],
        children: [{ personId: stoyan, relation1: "biological", relation2: "step" }],
      },
    });
    // Back on the family tab, with the change shown.
    expect(await dialog.findByText("граждански съюз · 1915")).toBeVisible();
    expect(dialog.getByText("доведено за Мария Петрова")).toBeVisible();
  });

  it("marks one marriage as both civil and church", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree(personData("Иван", "Петров", { sex: "male" }));
    const [ivan] = ids as [number];
    backend.addFamilies(familyData(ivan, null, []));
    renderApp("/people");

    const dialog = await familyOf("Иван Петров");
    await user.click(dialog.getByRole("button", { name: "Редактирай семейството" }));
    const add = async (kind: string) => {
      await user.click(await dialog.findByRole("button", { name: "Добави събитие" }));
      await user.click(await screen.findByRole("menuitem", { name: kind }));
    };
    await add("Годеж");
    expect(dialog.queryByLabelText("и граждански, и църковен")).not.toBeInTheDocument();
    await add("Църковен брак");
    await user.click(dialog.getByLabelText("и граждански, и църковен"));
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await waitFor(() => expect(backend.callsTo("update_family")).toHaveLength(1));
    expect(backend.callsTo("update_family")[0]).toMatchObject({
      family: {
        events: [
          { kind: "engagement", bothRites: false },
          { kind: "church_marriage", bothRites: true },
        ],
      },
    });
  });

  it("deletes a couple but keeps the people", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree(personData("Иван", "Петров"), personData("Мария", "Петрова"));
    backend.addFamilies(familyData(ids[0] as number, ids[1] as number));
    renderApp("/people");

    const dialog = await familyOf("Иван Петров");
    await user.click(dialog.getByRole("button", { name: "Редактирай семейството" }));
    await user.click(await dialog.findByRole("button", { name: "Изтрий семейството" }));
    await user.click(await dialog.findByRole("button", { name: "Изтрий" }));

    expect(await dialog.findByText("Няма въведени партньори и деца.")).toBeVisible();
    expect(backend.families.size).toBe(0);
    expect(backend.people.size).toBe(2);
  });

  it("opens a relative, asking first about unsaved changes", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openTree(personData("Иван", "Петров"), personData("Петър", "Петров"));
    backend.addFamilies(familyData(ids[1] as number, null, [ids[0] as number]));
    renderApp("/people");

    let dialog = await familyOf("Иван Петров");
    // An unsaved change in the details.
    await user.click(dialog.getByRole("tab", { name: "Основни данни" }));
    await user.type(dialog.getByRole("textbox", { name: "Прякор" }), "Ванката");
    await user.click(dialog.getByRole("tab", { name: "Семейство" }));
    await user.click(await dialog.findByRole("button", { name: "Петър Петров" }));
    expect(await dialog.findByText("Незапазени промени")).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Остани" }));
    await user.click(await dialog.findByRole("button", { name: "Петър Петров" }));
    await user.click(await dialog.findByRole("button", { name: "Отхвърли промените" }));

    // Петър's form opens on the family tab.
    dialog = within(await screen.findByRole("dialog", { name: "Редакция на човек" }));
    expect(await dialog.findByText("Петър Петров")).toBeVisible();
    expect(dialog.getByRole("tab", { name: "Семейство" })).toHaveAttribute("aria-selected", "true");
    expect(await dialog.findByRole("button", { name: "Иван Петров" })).toBeVisible();
    expect(backend.personNamed("Иван")?.name.nickname).toBe("");
  });

  it("asks to save a new person before adding relatives", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/people");

    await user.click(await screen.findByRole("button", { name: "Добави човек" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Нов човек" }));
    await user.click(dialog.getByRole("tab", { name: "Семейство" }));
    expect(dialog.getByText("Запази човека, за да добавяш роднини.")).toBeVisible();
  });
});
