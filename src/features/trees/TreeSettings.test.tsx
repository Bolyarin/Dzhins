import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { DEFAULT_FOLDER, FakeBackend, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [ivan] = backend.addPeople(personData("Иван", "Желев"));
  return { backend, ivan: ivan as number };
}

describe("tree settings", () => {
  it("are the last item of the tree menu and show the file", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    renderApp("/people");

    await user.click(await screen.findByRole("link", { name: "Настройки на дървото" }));
    expect(await screen.findByRole("heading", { name: "Настройки на дървото" })).toBeVisible();
    expect(screen.getByText(`Файл: ${DEFAULT_FOLDER}\\Желеви.dzhins`)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Покажи във файловете" }));
    await waitFor(() =>
      expect(backend.callsTo("reveal_tree")).toEqual([
        { path: `${DEFAULT_FOLDER}\\Желеви.dzhins` },
      ]),
    );
  });

  it("show the main person, who can be opened or removed", async () => {
    const user = userEvent.setup();
    const { backend, ivan } = openTree();
    backend.mainPerson = ivan;
    renderApp("/tree-settings");

    expect(await screen.findByText("Иван Желев")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Махни" }));
    await waitFor(() => expect(backend.mainPerson).toBeNull());
    expect(await screen.findByText(/Няма основен човек/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Отмени: основен човек/ })).toBeEnabled();

    // Undo brings the main person back on the page.
    await user.click(screen.getByRole("button", { name: /Отмени: основен човек/ }));
    expect(await screen.findByText("Иван Желев")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Отвори" }));
    expect(await screen.findByRole("heading", { name: "Иван Желев" })).toBeInTheDocument();
  });

  it("save the note for the whole tree as one step of the history", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    backend.treeNote = "<p>Родът на Желеви от Баня.</p>";
    renderApp("/tree-settings");

    const note = await screen.findByRole("textbox", { name: "Бележка за дървото" });
    await waitFor(() => expect(note).toHaveTextContent("Родът на Желеви от Баня."));
    const save = screen.getByRole("button", { name: "Запази бележката" });
    expect(save).toBeDisabled();

    // Typing into the editor does not work in jsdom; change its text as the browser would.
    const paragraph = note.querySelector("p");
    if (!paragraph) throw new Error("no paragraph in the note");
    act(() => paragraph.append(" Събира го Иван."));
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);
    await waitFor(() =>
      expect(backend.treeNote).toBe("<p>Родът на Желеви от Баня. Събира го Иван.</p>"),
    );
    expect(await screen.findByRole("button", { name: "Отмени: бележка за дървото" })).toBeEnabled();
    expect(screen.getByText("Бележката е запазена.")).toBeInTheDocument();
  });

  it("are not shown without an open tree", async () => {
    new FakeBackend([treeItem("Желеви")]).install();
    renderApp("/tree-settings");
    expect(
      await screen.findByRole("heading", { name: "Твоите родословни дървета" }),
    ).toBeInTheDocument();
  });
});
