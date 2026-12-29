import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { PersonData } from "../../api/people";
import { FakeBackend, familyData, nameOf, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";
import { DEFAULT_COLUMNS, peopleColumnsSetting } from "./peopleRows";

function openTree(...people: PersonData[]): FakeBackend {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  backend.addPeople(...people);
  return backend;
}

/** The text of the cell "Име" (after the checkbox) of every row in the list, top to bottom. */
function shownNames(): string[] {
  const table = screen.getByRole("table", { name: "Хора" });
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[1]?.textContent ?? "");
}

async function expectNames(names: string[]) {
  await waitFor(() => expect(shownNames()).toEqual(names));
}

/** Opens the person's profile from the list, then the edit form. */
async function openEditorFor(name: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("cell", { name }));
  return editFromProfile();
}

async function editFromProfile() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Редактирай" }));
  return within(await screen.findByRole("dialog", { name: "Редакция на човек" }));
}

async function backToList() {
  const user = userEvent.setup();
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await user.click(await screen.findByRole("button", { name: "Назад" }));
}

describe("people list", () => {
  it("lists people by the Bulgarian alphabet and counts them", async () => {
    openTree(
      personData("Явор", "Христов"),
      personData("Ангел", "Петров"),
      personData("John", "Smith"),
      personData("Цветана", "Желева", { sex: "female" }),
    );
    renderApp("/people");

    await expectNames(["Ангел Петров", "Цветана Желева", "Явор Христов", "John Smith"]);
    expect(screen.getByText("4 души")).toBeVisible();
  });

  it("sorts the other way round when the column header is clicked", async () => {
    const user = userEvent.setup();
    openTree(personData("Ангел", ""), personData("Борис", ""), personData("Васил", ""));
    renderApp("/people");
    await expectNames(["Ангел", "Борис", "Васил"]);

    const header = screen.getByRole("columnheader", { name: "Име" });
    expect(header).toHaveAttribute("aria-sort", "ascending");
    await user.click(within(header).getByRole("button"));
    await expectNames(["Васил", "Борис", "Ангел"]);
    expect(header).toHaveAttribute("aria-sort", "descending");

    // The order survives a search that finds nobody (the table is hidden meanwhile).
    const search = screen.getByRole("textbox", { name: "Търсене на хора" });
    await user.type(search, "Захари");
    expect(await screen.findByText("Никой не отговаря на „Захари“.")).toBeInTheDocument();
    await user.clear(search);
    await expectNames(["Васил", "Борис", "Ангел"]);
  });

  it('finds "Иван" when searching for "Ivan", also by other names', async () => {
    const user = userEvent.setup();
    openTree(
      personData("Иван", "Петров"),
      personData("Мария", "Петрова", {
        otherNames: [
          {
            id: null,
            kind: "birth",
            name: nameOf({ given: "Мария", surname: "Георгиева" }),
            date: null,
            citations: [],
          },
        ],
      }),
      personData("Стоян", "Колев"),
    );
    renderApp("/people");
    await expectNames(["Иван Петров", "Мария Петрова", "Стоян Колев"]);

    const search = screen.getByRole("textbox", { name: "Търсене на хора" });
    await user.type(search, "Ivan");
    await expectNames(["Иван Петров"]);
    expect(screen.getByText("1 от 3")).toBeVisible();

    await user.clear(search);
    await user.type(search, "georgieva");
    await expectNames(["Мария Петрова"]);

    await user.clear(search);
    await user.type(search, "petrov");
    await expectNames(["Иван Петров", "Мария Петрова"]);

    await user.click(screen.getByRole("button", { name: "Изчисти търсенето" }));
    await expectNames(["Иван Петров", "Мария Петрова", "Стоян Колев"]);
  });

  it("fits in a window of 1280px with the connection, with the whole text on hover", async () => {
    peopleColumnsSetting.set({ ...DEFAULT_COLUMNS, connection: true });
    try {
      openTree(personData("Александрина", "Константинополска-Хаджидимитрова"));
      renderApp("/people");

      const name = "Александрина Константинополска-Хаджидимитрова";
      expect(await screen.findByRole("cell", { name })).toHaveAttribute("title", name);
      expect(screen.getByRole("columnheader", { name: "Връзка с дървото" })).toBeInTheDocument();
      // The room for the table in such a window, beside the menu.
      const table = screen.getByRole("table", { name: "Хора" });
      expect(parseFloat(table.style.minWidth)).toBeLessThanOrEqual(983);
    } finally {
      peopleColumnsSetting.set(DEFAULT_COLUMNS);
    }
  });

  it("says when nobody matches", async () => {
    const user = userEvent.setup();
    openTree(personData("Иван", "Петров"));
    renderApp("/people");
    await expectNames(["Иван Петров"]);

    await user.type(screen.getByRole("textbox", { name: "Търсене на хора" }), "Захари");
    expect(await screen.findByText("Никой не отговаря на „Захари“.")).toBeVisible();
  });

  it("shows people without a name and their sex and status", async () => {
    openTree(
      personData("", ""),
      personData("Мария", "", { sex: "female", living: "deceased" }),
      personData("Иван", "", { sex: "male" }),
    );
    renderApp("/people");

    await expectNames(["Иван", "Мария", "(без име)"]);
    const maria = screen.getAllByRole("row")[2]!;
    expect(within(maria).getByRole("cell", { name: "Жена" })).toBeVisible();
    expect(within(maria).getByRole("cell", { name: "Починала" })).toBeVisible();
    const ivan = screen.getAllByRole("row")[1]!;
    expect(within(ivan).getByRole("cell", { name: "Жив" })).toBeVisible();
  });

  it("switches columns on and off and remembers the choice", async () => {
    const user = userEvent.setup();
    openTree(
      personData("Иван", "Петров", {
        name: nameOf({ given: "Иван", patronymic: "Георгиев", surname: "Петров" }),
      }),
    );
    renderApp("/people");
    await expectNames(["Иван Петров"]);
    expect(screen.queryByRole("columnheader", { name: "Презиме" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Колони" }));
    await user.click(await screen.findByRole("checkbox", { name: "Презиме" }));
    await user.click(screen.getByRole("checkbox", { name: "Пол" }));

    expect(await screen.findByRole("columnheader", { name: "Презиме" })).toBeVisible();
    expect(screen.getByRole("cell", { name: "Георгиев" })).toBeVisible();
    expect(screen.queryByRole("columnheader", { name: "Пол" })).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("dzhins.peopleColumns") ?? "{}")).toMatchObject({
      patronymic: true,
      sex: false,
    });
  });

  it("uses the name format from the settings", async () => {
    localStorage.setItem("dzhins.nameFormat", '"surnameGiven"');
    openTree(personData("Иван", "Петров"));
    renderApp("/people");
    await expectNames(["Петров, Иван"]);
  });

  it("invites to add the first person in an empty tree", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/people");

    expect(await screen.findByText("В дървото още няма хора.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Добави първия човек" }));
    expect(await screen.findByRole("dialog", { name: "Нов човек" })).toBeInTheDocument();
  });

  it("shows an error when the list cannot be read", async () => {
    const backend = openTree(personData("Иван", ""));
    backend.failNext("list_people", "database", "disk I/O error");
    renderApp("/people");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Грешка в базата данни: disk I/O error",
    );
  });
});

describe("marks of unconnected people", () => {
  /** Иван (the main person) with his son; a separate couple; Самуил without relatives. */
  function openMarkedTree() {
    const backend = openTree();
    const [ivan, petar, georgi, maria] = backend.addPeople(
      personData("Иван", ""),
      personData("Петър", ""),
      personData("Георги", ""),
      personData("Мария", ""),
      personData("Самуил", ""),
    ) as [number, number, number, number, number];
    backend.addFamilies(familyData(ivan, null, [petar]), familyData(georgi, maria, []));
    backend.mainPerson = ivan;
  }

  async function choose(option: string) {
    const user = userEvent.setup();
    await user.click(await screen.findByRole("combobox", { name: "Отметка за връзка" }));
    await user.click(await screen.findByRole("option", { name: option }));
  }

  it("filters the list by mark", async () => {
    openMarkedTree();
    renderApp("/people");
    await expectNames(["Георги", "Иван", "Мария", "Петър", "Самуил"]);

    await choose("Отделен клон");
    await expectNames(["Георги", "Мария"]);
    expect(screen.getByText("2 от 5")).toBeVisible();
    await choose("Несвързан");
    await expectNames(["Самуил"]);
  });

  it("says when nobody has the mark", async () => {
    openTree(personData("Иван", ""));
    renderApp("/people");
    await expectNames(["Иван"]);
    await choose("Отделен клон");
    expect(await screen.findByText("Никой няма тази отметка.")).toBeVisible();
  });

  it("shows the marks in a column of the list", async () => {
    const user = userEvent.setup();
    openMarkedTree();
    renderApp("/people");
    await expectNames(["Георги", "Иван", "Мария", "Петър", "Самуил"]);
    await user.click(screen.getByRole("button", { name: "Колони" }));
    await user.click(await screen.findByRole("checkbox", { name: "Връзка с дървото" }));

    const row = (name: RegExp) => within(screen.getByRole("row", { name }));
    expect(await screen.findAllByRole("cell", { name: "Отделен клон" })).toHaveLength(2);
    expect(row(/Самуил/).getByText("Несвързан")).toBeInTheDocument();
    expect(row(/Иван/).queryByText(/Несвързан|Отделен клон/)).not.toBeInTheDocument();
  });
});

describe("adding, editing and deleting people", () => {
  it("adds a person with all name parts and an additional name", async () => {
    const user = userEvent.setup();
    const backend = openTree();
    renderApp("/people");

    await user.click(await screen.findByRole("button", { name: "Добави човек" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Нов човек" }));
    await user.click(dialog.getByText("Жена"));
    await user.type(dialog.getByRole("textbox", { name: "Име" }), "Мария");
    await user.type(dialog.getByRole("textbox", { name: "Презиме" }), "Иванова");
    await user.type(dialog.getByRole("textbox", { name: "Фамилия" }), "Петрова");
    await user.type(dialog.getByRole("textbox", { name: "Прякор" }), "Мими");

    await user.click(dialog.getByRole("button", { name: "Добави друго име" }));
    const others = dialog.getAllByRole("textbox", { name: "Фамилия" });
    await user.type(others[1]!, "Георгиева");
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await expectNames(["Мария Петрова"]);
    expect(backend.callsTo("create_person")[0]).toEqual({
      person: {
        sex: "female",
        living: "auto",
        name: nameOf({
          given: "Мария",
          patronymic: "Иванова",
          surname: "Петрова",
          nickname: "Мими",
        }),
        otherNames: [
          {
            id: null,
            kind: "birth",
            name: nameOf({ surname: "Георгиева" }),
            date: null,
            citations: [],
          },
        ],
        events: [],
        note: "",
        citations: [],
        nameCitations: [],
      },
    });
  });

  it("edits a person and keeps the list in step", async () => {
    const user = userEvent.setup();
    const backend = openTree(personData("Иван", "Петров"));
    renderApp("/people");

    const dialog = await openEditorFor("Иван Петров");
    const surname = await dialog.findByRole("textbox", { name: "Фамилия" });
    expect(surname).toHaveValue("Петров");
    await user.clear(surname);
    await user.type(surname, "Петков");
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    // The profile shows the new name, and so does the list.
    expect(await screen.findByRole("heading", { name: "Иван Петков" })).toBeVisible();
    await backToList();
    await expectNames(["Иван Петков"]);
    expect(backend.personNamed("Иван")?.name.surname).toBe("Петков");
  });

  it("removes an additional name", async () => {
    const user = userEvent.setup();
    const backend = openTree(
      personData("Мария", "Петрова", {
        otherNames: [
          { id: null, kind: "latin", name: nameOf({ given: "Maria" }), date: null, citations: [] },
        ],
      }),
    );
    renderApp("/people");

    const dialog = await openEditorFor("Мария Петрова");
    await user.click(await dialog.findByRole("button", { name: "Премахни това име" }));
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await waitFor(() => expect(backend.personNamed("Мария")?.otherNames).toEqual([]));
  });

  it("asks before deleting and can step back", async () => {
    const user = userEvent.setup();
    const backend = openTree(personData("Иван", "Петров"), personData("Мария", ""));
    renderApp("/people");

    let dialog = await openEditorFor("Иван Петров");
    await user.click(await dialog.findByRole("button", { name: "Изтрий" }));
    expect(dialog.getByText(/„Иван Петров“ ще бъде изтрит\(а\)/)).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Отказ" }));
    // Back in the form; nothing was deleted.
    expect(dialog.getByRole("button", { name: "Запази" })).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Отказ" }));
    expect(backend.people.size).toBe(2);

    dialog = await editFromProfile();
    await user.click(await dialog.findByRole("button", { name: "Изтрий" }));
    await user.click(dialog.getByRole("button", { name: "Изтрий" }));

    await expectNames(["Мария"]);
    expect(backend.callsTo("delete_person")).toHaveLength(1);
  });

  it("shows a save error in the form and keeps what was typed", async () => {
    const user = userEvent.setup();
    const backend = openTree();
    backend.failNext("create_person", "invalidInput", "too long");
    renderApp("/people");

    await user.click(await screen.findByRole("button", { name: "Добави човек" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Нов човек" }));
    await user.type(dialog.getByRole("textbox", { name: "Име" }), "Иван");
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "Данните не може да се запишат: too long",
    );
    expect(dialog.getByRole("textbox", { name: "Име" })).toHaveValue("Иван");
  });
});

describe("undo and redo", () => {
  async function addPerson(given: string, surname: string) {
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Добави човек" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Нов човек" }));
    await user.type(dialog.getByRole("textbox", { name: "Име" }), given);
    await user.type(dialog.getByRole("textbox", { name: "Фамилия" }), surname);
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  }

  it("undoes and redoes adding a person with the header buttons", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/people");
    expect(await screen.findByRole("button", { name: "Няма какво да се отмени" })).toBeDisabled();

    await addPerson("Иван", "Петров");
    await expectNames(["Иван Петров"]);

    await user.click(screen.getByRole("button", { name: "Отмени: добавяне на Иван Петров" }));
    expect(await screen.findByText("В дървото още няма хора.")).toBeVisible();
    expect(await screen.findByText("Отменено: добавяне на Иван Петров")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Повтори: добавяне на Иван Петров" }));
    await expectNames(["Иван Петров"]);
    expect(screen.getByRole("button", { name: "Няма какво да се повтори" })).toBeDisabled();
  });

  it("undoes edits and deletes with Ctrl+Z and redoes them with Ctrl+Y", async () => {
    const user = userEvent.setup();
    openTree(personData("Иван", "Петров"));
    renderApp("/people");

    const dialog = await openEditorFor("Иван Петров");
    const given = await dialog.findByRole("textbox", { name: "Име" });
    await user.clear(given);
    await user.type(given, "Иванчо");
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    expect(await screen.findByRole("heading", { name: "Иванчо Петров" })).toBeVisible();

    const again = await editFromProfile();
    await user.click(await again.findByRole("button", { name: "Изтрий" }));
    await user.click(again.getByRole("button", { name: "Изтрий" }));
    expect(await screen.findByText("В дървото още няма хора.")).toBeVisible();

    await user.keyboard("{Control>}z{/Control}");
    await expectNames(["Иванчо Петров"]);
    await user.keyboard("{Control>}z{/Control}");
    await expectNames(["Иван Петров"]);
    await user.keyboard("{Control>}y{/Control}");
    await expectNames(["Иванчо Петров"]);
    await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    expect(await screen.findByText("В дървото още няма хора.")).toBeVisible();
  });

  it("leaves Ctrl+Z to a text field while typing in it", async () => {
    const user = userEvent.setup();
    const backend = openTree();
    renderApp("/people");
    await addPerson("Иван", "Петров");
    await expectNames(["Иван Петров"]);

    await user.click(screen.getByRole("textbox", { name: "Търсене на хора" }));
    await user.keyboard("{Control>}z{/Control}");
    expect(backend.callsTo("undo")).toHaveLength(0);
    expect(shownNames()).toEqual(["Иван Петров"]);
  });

  it("does not undo underneath an open dialog", async () => {
    const user = userEvent.setup();
    const backend = openTree();
    renderApp("/people");
    await addPerson("Иван", "Петров");
    await expectNames(["Иван Петров"]);

    await user.click(screen.getByRole("button", { name: "Добави човек" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Нов човек" }));
    // A button keeps the focus (a text field would swallow Ctrl+Z anyway).
    await user.click(dialog.getByRole("button", { name: "Добави друго име" }));
    expect(document.activeElement?.tagName).toBe("BUTTON");
    await user.keyboard("{Control>}z{/Control}");
    expect(backend.callsTo("undo")).toHaveLength(0);
  });

  it("adds made-up people as one step (development only)", async () => {
    const user = userEvent.setup();
    const backend = openTree();
    renderApp("/people");

    await user.click(await screen.findByRole("button", { name: "Тестови данни" }));
    await user.click(await screen.findByRole("menuitem", { name: "Добави 1000 измислени хора" }));

    await waitFor(() => expect(backend.people.size).toBe(1000));
    expect(await screen.findByText("1000 души")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Отмени: добавяне на 1000 измислени хора" }),
    ).toBeEnabled();
    // Only the rows in view are in the page.
    expect(screen.getAllByRole("row").length).toBeLessThan(60);
  });
});
