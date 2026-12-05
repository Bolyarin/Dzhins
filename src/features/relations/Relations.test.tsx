import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { FakeBackend, eventData, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

/** Иван Иванов (baptised in 1890), Петър Петров and Мария Иванова. */
function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [ivan, petar, maria] = backend.addPeople(
    personData("Иван", "Иванов", {
      sex: "male",
      events: [eventData("baptism", { kind: "plain", start: { year: 1890 } })],
    }),
    personData("Петър", "Петров", { sex: "male" }),
    personData("Мария", "Иванова", { sex: "female" }),
  ) as [number, number, number];
  return { backend, ivan, petar, maria };
}

const relations = () => screen.findByRole("list", { name: "Други връзки" });

function personRows(): string[] {
  const table = screen.getByRole("table", { name: "Хора" });
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.textContent ?? "");
}

describe("other relations", () => {
  it("are added in the profile and shown both ways", async () => {
    const user = userEvent.setup();
    const { backend, ivan } = openTree();
    renderApp(`/people/${ivan}`);

    await user.click(await screen.findByRole("button", { name: "Добави връзка" }));
    const dialog = await screen.findByRole("dialog", { name: "Нова връзка" });
    await user.click(within(dialog).getByRole("button", { name: "Запази" }));
    expect(await within(dialog).findByText("Изберете човек.")).toBeVisible();

    await user.type(within(dialog).getByLabelText("Човек"), "Пет");
    await user.click(await screen.findByRole("option", { name: /Петър Петров/ }));
    await user.click(within(dialog).getByLabelText("Събитие", { selector: "input" }));
    await user.click(await screen.findByRole("option", { name: /Кръщене, 1890/ }));
    await user.click(within(dialog).getByRole("button", { name: "Запази" }));

    await waitFor(async () =>
      expect(await relations()).toHaveTextContent("Петър Петров — кръстник · Кръщене, 1890"),
    );
    expect(backend.callsTo("add_association")).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: /Отмени: добавяне на връзка на Иван Иванов/ }),
    ).toBeEnabled();

    // In Петър's profile the other way round, without a pencil.
    await user.click(within(await relations()).getByRole("link", { name: "Петър Петров" }));
    await waitFor(async () =>
      expect(await relations()).toHaveTextContent("кръстник на Иван Иванов · Кръщене, 1890"),
    );
    expect(screen.queryByRole("button", { name: /Промени връзката/ })).toBeNull();

    // Back in Иван's: the godparent becomes the kum, then goes.
    await user.click(within(await relations()).getByRole("link", { name: "Иван Иванов" }));
    await user.click(
      await screen.findByRole("button", { name: "Промени връзката с Петър Петров" }),
    );
    const edit = await screen.findByRole("dialog", { name: "Промяна на връзка" });
    await user.click(within(edit).getByLabelText("Роля", { selector: "input" }));
    await user.click(await screen.findByRole("option", { name: "Кум/кума" }));
    await user.click(within(edit).getByRole("button", { name: "Запази" }));
    await waitFor(async () =>
      expect(await relations()).toHaveTextContent("Петър Петров — кум · Кръщене, 1890"),
    );

    await user.click(screen.getByRole("button", { name: "Махни връзката с Петър Петров" }));
    expect(await screen.findByText("Няма други връзки.")).toBeVisible();
    expect(backend.associations.size).toBe(0);
  });

  it("can have a role of the user's own", async () => {
    const user = userEvent.setup();
    const { backend, ivan, maria } = openTree();
    backend.addAssociations({
      personId: maria,
      associateId: ivan,
      role: "other",
      customRole: "съсед",
      eventId: null,
    });
    renderApp(`/people/${ivan}`);
    await waitFor(async () =>
      expect(await relations()).toHaveTextContent("съсед на Мария Иванова"),
    );

    await user.click(screen.getByRole("button", { name: "Добави връзка" }));
    const dialog = await screen.findByRole("dialog", { name: "Нова връзка" });
    await user.click(within(dialog).getByLabelText("Роля", { selector: "input" }));
    await user.click(await screen.findByRole("option", { name: "Друго" }));
    await user.type(within(dialog).getByLabelText("Човек"), "Мар");
    await user.click(await screen.findByRole("option", { name: /Мария Иванова/ }));
    await user.click(within(dialog).getByRole("button", { name: "Запази" }));
    expect(await within(dialog).findByText("Напишете ролята.")).toBeVisible();
    await user.type(within(dialog).getByLabelText("Каква роля"), "учителка");
    await user.click(within(dialog).getByRole("button", { name: "Запази" }));
    await waitFor(async () =>
      expect(await relations()).toHaveTextContent("Мария Иванова — учителка"),
    );
  });
});

describe("labels", () => {
  it("are put on in the profile, and new ones are made there", async () => {
    const user = userEvent.setup();
    const { backend, ivan } = openTree();
    const [check] = backend.addLabels({ name: "Да се провери", color: "red" }) as [number];
    renderApp(`/people/${ivan}`);

    await user.click(await screen.findByRole("button", { name: "Етикети" }));
    await user.click(await screen.findByRole("checkbox", { name: "Да се провери" }));
    await waitFor(() => expect(backend.people.get(ivan)?.labels).toEqual([check]));
    // The badge under the name, besides the box.
    await waitFor(() => expect(screen.getAllByText("Да се провери")).toHaveLength(2));

    const name = screen.getByRole("textbox", { name: "Нов етикет" });
    await user.type(name, "да се провери");
    await user.click(screen.getByRole("button", { name: "Създай" }));
    expect(await screen.findByText("Вече има етикет с това име.")).toBeVisible();

    await user.clear(name);
    await user.type(name, "От архива");
    await user.click(screen.getByRole("radio", { name: "зелен" }));
    await user.click(screen.getByRole("button", { name: "Създай" }));
    await waitFor(() => expect(backend.people.get(ivan)?.labels).toHaveLength(2));
    expect([...backend.labels.values()].find((l) => l.name === "От архива")?.color).toBe("green");
    expect(await screen.findByRole("checkbox", { name: "От архива" })).toBeChecked();

    await user.click(screen.getByRole("checkbox", { name: "Да се провери" }));
    await waitFor(() => expect(backend.people.get(ivan)?.labels).not.toContain(check));
  });

  it("show in the people list, which filters by them", async () => {
    const user = userEvent.setup();
    const { backend, ivan, maria } = openTree();
    const [check, archive] = backend.addLabels(
      { name: "Да се провери", color: "red" },
      { name: "От архива", color: "blue" },
    ) as [number, number];
    backend.people.get(ivan)!.labels = [check, archive];
    backend.people.get(maria)!.labels = [archive];
    renderApp("/people");

    await screen.findByRole("table", { name: "Хора" });
    await user.click(screen.getByRole("button", { name: "Колони" }));
    await user.click(await screen.findByRole("checkbox", { name: "Етикети" }));
    expect(screen.getByRole("columnheader", { name: "Етикети" })).toBeVisible();

    await user.click(screen.getByLabelText("Етикет", { selector: "input" }));
    await user.click(await screen.findByRole("option", { name: "Да се провери" }));
    await waitFor(() => expect(personRows()).toHaveLength(1));
    expect(personRows()[0]).toContain("Да се провериОт архива");
    expect(screen.getByText("1 от 3")).toBeVisible();

    await user.type(screen.getByRole("textbox", { name: "Търсене на хора" }), "Мария");
    expect(await screen.findByText(/Никой не отговаря/)).toBeVisible();
  });

  it("are renamed, recoloured and deleted in the tree settings", async () => {
    const user = userEvent.setup();
    const { backend, ivan } = openTree();
    const [check, archive] = backend.addLabels(
      { name: "Да се провери", color: "red" },
      { name: "От архива", color: "blue" },
    ) as [number, number];
    backend.people.get(ivan)!.labels = [check, archive];
    renderApp("/tree-settings");

    const checkName = await screen.findByRole("textbox", { name: "Име на етикета Да се провери" });
    await user.clear(checkName);
    await user.type(checkName, "Провери{Enter}");
    await waitFor(() => expect(backend.labels.get(check)?.name).toBe("Провери"));

    await user.click(await screen.findByRole("button", { name: "Цвят на Провери" }));
    const colours = await screen.findByRole("radiogroup", { name: "Цвят на Провери" });
    await user.click(within(colours).getByRole("radio", { name: "оранжев" }));
    await waitFor(() => expect(backend.labels.get(check)?.color).toBe("orange"));

    const archiveName = screen.getByRole("textbox", { name: "Име на етикета От архива" });
    await user.clear(archiveName);
    await user.type(archiveName, "провери{Enter}");
    expect(await screen.findByText("Вече има етикет с това име.")).toBeVisible();
    await user.type(archiveName, "{Escape}");

    await user.click(screen.getByRole("button", { name: "Изтрий етикета От архива" }));
    const dialog = await screen.findByRole("dialog", { name: "Изтриване на етикет" });
    expect(dialog).toHaveTextContent("Етикетът „От архива“ ще бъде махнат от 1 човек и изтрит.");
    await user.click(within(dialog).getByRole("button", { name: "Изтрий" }));
    await waitFor(() => expect(backend.labels.has(archive)).toBe(false));
    expect(backend.people.get(ivan)?.labels).toEqual([check]);
    expect(
      await screen.findByRole("button", { name: /Отмени: изтриване на етикет От архива/ }),
    ).toBeEnabled();
  });
});
