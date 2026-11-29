import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  FakeBackend,
  citationData,
  personData,
  sourceData,
  treeItem,
} from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [register, letters] = backend.addSources(
    sourceData("Регистър за ражданията", { repository: { new: "ДА Пловдив" } }),
    sourceData("Писма на дядо", { author: "Георги Петров" }),
  ) as [number, number];
  backend.addPeople(
    personData("Иван", "Петров", { citations: [citationData({ id: register }, "с. 3")] }),
  );
  return { backend, register, letters };
}

describe("sources view", () => {
  it("lists sources and repositories, and finds them in either alphabet", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/sources");

    const list = await screen.findByRole("list", { name: "Източници" });
    const titles = within(list)
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(titles).toEqual(["Писма на дядо", "Регистър за ражданията"]);
    expect(within(list).getByText("1 цитат")).toBeVisible();
    expect(within(list).getByText("ДА Пловдив")).toBeVisible();

    await user.type(screen.getByRole("textbox", { name: "Търсене" }), "pisma");
    expect(within(list).queryByText("Регистър за ражданията")).not.toBeInTheDocument();

    await user.clear(screen.getByRole("textbox", { name: "Търсене" }));
    await user.click(screen.getByRole("tab", { name: /Хранилища/ }));
    const repositories = await screen.findByRole("list", { name: "Хранилища" });
    expect(within(repositories).getByText("ДА Пловдив")).toBeVisible();
    expect(within(repositories).getByText("1 източник")).toBeVisible();
  });

  it("adds a source with a new repository typed by name", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    renderApp("/sources");

    await user.click(await screen.findByRole("button", { name: "Добави източник" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Нов източник" }));
    await user.type(dialog.getByRole("textbox", { name: "Заглавие" }), "Регистър за браковете");
    await user.type(dialog.getByRole("textbox", { name: "Хранилище" }), "Църковен архив");
    expect(dialog.getByText("Ново хранилище. Ще се добави при запис.")).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await waitFor(() => expect(backend.callsTo("create_source")).toHaveLength(1));
    expect(backend.callsTo("create_source")[0]).toEqual({
      source: {
        title: "Регистър за браковете",
        author: "",
        publication: "",
        repository: { new: "Църковен архив" },
        note: "",
      },
    });
    expect(await screen.findByRole("button", { name: "Регистър за браковете" })).toBeVisible();
    expect(backend.repositories.size).toBe(2);
  });

  it("chooses an existing repository and keeps a cited source from being deleted", async () => {
    const user = userEvent.setup();
    const { backend, register } = openTree();
    renderApp("/sources");

    await user.click(await screen.findByRole("button", { name: "Регистър за ражданията" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Източник" }));
    expect(await dialog.findByRole("textbox", { name: "Хранилище" })).toHaveValue("ДА Пловдив");
    expect(dialog.getByRole("link", { name: "Иван Петров" })).toBeVisible();
    expect(dialog.getByRole("button", { name: "Изтрий" })).toBeDisabled();
    expect(dialog.getByText("Не може да се изтрие, докато е цитиран.")).toBeVisible();

    await user.type(dialog.getByRole("textbox", { name: "Автор" }), "Църква „Св. Никола“");
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    await waitFor(() => expect(backend.callsTo("update_source")).toHaveLength(1));
    expect(backend.callsTo("update_source")[0]).toMatchObject({
      id: register,
      source: { author: "Църква „Св. Никола“", repository: { id: expect.any(Number) as number } },
    });
  });

  it("deletes an unused source, and undo brings it back", async () => {
    const user = userEvent.setup();
    const { backend, letters } = openTree();
    renderApp("/sources");

    await user.click(await screen.findByRole("button", { name: "Писма на дядо" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Източник" }));
    expect(await dialog.findByText("Не е цитиран никъде.")).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Изтрий" }));
    await user.click(await dialog.findByRole("button", { name: "Изтрий" }));

    await waitFor(() => expect(backend.sources.has(letters)).toBe(false));
    await user.click(
      await screen.findByRole("button", { name: "Отмени: изтриване на източник Писма на дядо" }),
    );
    expect(await screen.findByRole("button", { name: "Писма на дядо" })).toBeVisible();
  });

  it("edits a repository and keeps one with sources from being deleted", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    renderApp("/sources");

    await user.click(await screen.findByRole("tab", { name: /Хранилища/ }));
    await user.click(await screen.findByRole("button", { name: "ДА Пловдив" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Хранилище" }));
    expect(await dialog.findByText("Регистър за ражданията")).toBeVisible();
    expect(dialog.getByRole("button", { name: "Изтрий" })).toBeDisabled();
    await user.type(
      dialog.getByRole("textbox", { name: "Адрес" }),
      "Пловдив, ул. Цар Борис III 39",
    );
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    await waitFor(() => expect(backend.callsTo("update_repository")).toHaveLength(1));
    expect([...backend.repositories.values()][0]?.address).toBe("Пловдив, ул. Цар Борис III 39");
  });
});
