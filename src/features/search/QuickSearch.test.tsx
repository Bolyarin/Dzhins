import { spotlight } from "@mantine/spotlight";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { FakeBackend, eventData, familyData, personData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  backend.addPeople(
    personData("Иван", "Петров", {
      events: [eventData("birth", { kind: "plain", start: { year: 1890 } })],
    }),
    personData("Мария", "Петрова"),
  );
  return backend;
}

// One store for all tests: an open search would stay open in the next one.
afterEach(() => act(() => spotlight.close()));

describe("quick search", () => {
  it("opens with Ctrl+K, finds people in Latin and opens the profile", async () => {
    const user = userEvent.setup();
    const backend = openTree();
    renderApp("/");
    await screen.findByText("Желеви", { selector: "nav *" });
    expect(backend.callsTo("list_people")).toHaveLength(0);

    await user.keyboard("{Control>}k{/Control}");
    const search = await screen.findByRole("textbox", { name: "Търси човек по име…" });
    await user.type(search, "ivan");
    // The spotlight may still be fading in, so "visible" would be flaky.
    expect(await screen.findByText("р. 1890")).toBeInTheDocument();
    expect(screen.queryByText("Мария Петрова")).not.toBeInTheDocument();
    await user.click(screen.getByText("Иван Петров"));

    expect(await screen.findByRole("heading", { name: "Иван Петров", level: 2 })).toBeVisible();
  });

  it("opens from the field in the top bar", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/places");

    await user.click(await screen.findByRole("textbox", { name: "Търсене…" }));
    const dialog = within(await screen.findByRole("dialog"));
    // The spotlight may still be fading in, so "visible" would be flaky.
    expect(await dialog.findByRole("textbox", { name: "Търси човек по име…" })).toBeInTheDocument();
    expect(await dialog.findByText("Мария Петрова")).toBeInTheDocument();
  });

  const search = async (user: ReturnType<typeof userEvent.setup>, typed: string) => {
    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByRole("textbox", { name: "Търси човек по име…" }), typed);
  };
  /** Иван and Мария with a child, Стоян. */
  function openFamily() {
    const backend = openTree();
    const [ivan, maria] = [...backend.people.keys()] as [number, number];
    const [stoyan] = backend.addPeople(personData("Стоян", "Петров")) as [number];
    backend.addFamilies(familyData(ivan, maria, [stoyan]));
    return { backend, ids: { ivan, maria, stoyan } };
  }
  const wholeTree = () => screen.findByRole("region", { name: "Цялото дърво" });

  it("opens the profile with Enter", async () => {
    const user = userEvent.setup();
    const { ids } = openFamily();
    renderApp(`/whole/${ids.ivan}`);
    await wholeTree();
    await search(user, "stoyan");
    await screen.findByRole("button", { name: "В дървото: Стоян Петров" });
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("heading", { name: "Стоян Петров", level: 2 })).toBeVisible();
  });

  it.each(["button", "Shift+Enter"])("shows the person in the open chart: %s", async (way) => {
    const user = userEvent.setup();
    const { backend, ids } = openFamily();
    renderApp(`/whole/${ids.ivan}`);
    const region = await wholeTree();
    const calls = backend.callsTo("whole_tree").length;

    await search(user, "stoyan");
    const inTree = await screen.findByRole("button", { name: "В дървото: Стоян Петров" });
    if (way === "button") await user.click(inTree);
    else await user.keyboard("{Shift>}{Enter}{/Shift}");

    await waitFor(() =>
      expect(region.querySelectorAll(`[data-blink="${ids.stoyan}"]`)).toHaveLength(1),
    );
    expect(await wholeTree()).toBe(region);
    expect(backend.callsTo("whole_tree")).toHaveLength(calls);
    expect(await screen.findByRole("complementary", { name: "Стоян Петров" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("opens the whole tree from another page and shows the person there", async () => {
    const user = userEvent.setup();
    const { ids } = openFamily();
    renderApp("/places");
    await screen.findByText("Желеви", { selector: "nav *" });
    await search(user, "stoyan");
    await user.click(await screen.findByRole("button", { name: "В дървото: Стоян Петров" }));

    const region = await wholeTree();
    await waitFor(() =>
      expect(region.querySelectorAll(`[data-blink="${ids.stoyan}"]`)).toHaveLength(1),
    );
    expect(within(region).getAllByRole("button")).toHaveLength(3);
    expect(await screen.findByRole("complementary", { name: "Стоян Петров" })).toBeInTheDocument();
  });

  it("opens the whole tree when the open chart is without the person", async () => {
    const user = userEvent.setup();
    const { ids } = openFamily();
    renderApp(`/ancestors/${ids.ivan}`);
    await screen.findByRole("region", { name: "Предци" });
    await search(user, "stoyan");
    await user.click(await screen.findByRole("button", { name: "В дървото: Стоян Петров" }));

    const region = await wholeTree();
    await waitFor(() =>
      expect(region.querySelectorAll(`[data-blink="${ids.stoyan}"]`)).toHaveLength(1),
    );
    // Still around the person who was in the centre.
    expect(within(region).getByRole("button", { name: /Иван Петров/ })).toHaveAttribute(
      "data-central",
    );
  });

  it("opens the whole tree around a person in a separate branch", async () => {
    const user = userEvent.setup();
    const { backend, ids } = openFamily();
    const [other] = backend.addPeople(personData("Друг", "Човек")) as [number];
    renderApp(`/ancestors/${ids.ivan}`);
    await screen.findByRole("region", { name: "Предци" });
    await search(user, "drug");
    await user.click(await screen.findByRole("button", { name: "В дървото: Друг Човек" }));

    await waitFor(async () =>
      expect(
        within(await wholeTree()).getByRole("button", { name: "Друг Човек, в центъра" }),
      ).toHaveAttribute("data-selected"),
    );
    expect(backend.callsTo("whole_tree").at(-1)).toEqual({ personId: other });
  });
});
