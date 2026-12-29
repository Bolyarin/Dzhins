import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { Task } from "../../api/tasks";
import { FakeBackend, personData, sourceData, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";
import { sortTasks } from "./taskRows";

const DAY = 24 * 60 * 60 * 1000;
const JAN_2026 = new Date(2026, 0, 10).getTime();

/** Иван Желев, Мария Желева and the birth register of Баня. */
function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [ivan, maria] = backend.addPeople(
    personData("Иван", "Желев", { sex: "male" }),
    personData("Мария", "Желева", { sex: "female" }),
  ) as [number, number];
  const [register] = backend.addSources(sourceData("Регистър на ражданията, Баня")) as [number];
  return { backend, ivan, maria, register };
}

const taskList = () => screen.findByRole("list", { name: "Задачи" });
const titles = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((item) => within(item).getAllByRole("button")[0]?.textContent);

describe("research tasks", () => {
  it("are added, found, done and deleted on their page", async () => {
    const user = userEvent.setup();
    const { backend, ivan, register } = openTree();
    renderApp("/tasks");

    expect(await screen.findByText(/^Още няма задачи/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Нова задача" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Нова задача" }));
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    expect(await dialog.findByText("Задачата трябва да има заглавие.")).toBeVisible();

    await user.type(dialog.getByLabelText(/^Заглавие/), "Акт за раждане");
    await user.type(dialog.getByLabelText("Описание"), "В архива в Пловдив");
    await user.type(dialog.getByLabelText("Добави човек"), "Ив");
    await user.click(await screen.findByRole("option", { name: /Иван Желев/ }));
    expect(dialog.getByRole("list", { name: "Хора" })).toHaveTextContent("Иван Желев");
    await user.click(dialog.getByLabelText("Източници", { selector: "input" }));
    await user.click(await screen.findByRole("option", { name: "Регистър на ражданията, Баня" }));
    await user.click(dialog.getByRole("button", { name: "Запази" }));

    const list = await taskList();
    expect(titles(list)).toEqual(["Акт за раждане"]);
    expect(backend.callsTo("create_task")).toEqual([
      {
        task: {
          title: "Акт за раждане",
          description: "В архива в Пловдив",
          people: [ivan],
          sources: [register],
        },
      },
    ]);
    expect(within(list).getByRole("link", { name: "Иван Желев" })).toHaveAttribute(
      "href",
      `/people/${ivan}`,
    );
    expect(within(list).getByRole("link", { name: "Регистър на ражданията, Баня" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: /Отмени: добавяне на задача Акт за раждане/ }),
    ).toBeEnabled();

    // Found by the person's name in Latin letters, not by other words.
    const search = screen.getByLabelText("Търсене в задачите");
    await user.type(search, "zhelev");
    expect(titles(await taskList())).toEqual(["Акт за раждане"]);
    await user.clear(search);
    await user.type(search, "Варна");
    expect(await screen.findByText("Няма задачи, които да отговарят на търсенето.")).toBeVisible();
    await user.clear(search);

    // Done: it leaves the open ones.
    await user.click(await screen.findByRole("checkbox", { name: "Готово: Акт за раждане" }));
    expect(await screen.findByText("Няма отворени задачи.")).toBeVisible();
    expect(backend.callsTo("set_task_done")).toEqual([{ id: expect.any(Number), done: true }]);
    await user.click(screen.getByRole("radio", { name: "Готови (1)" }));
    expect(await within(await taskList()).findByText(/^готова /)).toBeVisible();

    // Changed and deleted in the form. It can open before the names of the people are
    // there, so they are held back here and the test has to wait for them.
    const releasePeople = backend.hold("list_people");
    await user.click(within(await taskList()).getByRole("button", { name: "Акт за раждане" }));
    const edit = within(await screen.findByRole("dialog", { name: "Задача" }));
    releasePeople();
    await user.click(await edit.findByRole("button", { name: "Махни Иван Желев" }));
    expect(edit.getByText("Не е свързана с хора.")).toBeVisible();
    await user.click(edit.getByRole("button", { name: "Изтрий" }));
    expect(await screen.findByText(/^Още няма задачи/)).toBeVisible();
    expect(backend.tasks.size).toBe(0);
  });

  it("are shown in the profile and narrowed to a person or a source", async () => {
    const user = userEvent.setup();
    const { backend, ivan, maria, register } = openTree();
    backend.addTasks(
      { title: "Акт за раждане", people: [ivan], sources: [register], createdAt: JAN_2026 },
      { title: "Венчавката", people: [ivan, maria], createdAt: JAN_2026 + DAY },
      { title: "Преброяване 1926", people: [ivan], doneAt: JAN_2026 + 2 * DAY },
      { title: "Само за Мария", people: [maria] },
    );
    renderApp(`/people/${ivan}`);

    const open = await screen.findByRole("list", { name: "Отворени задачи" });
    expect(titles(open)).toEqual(["Венчавката", "Акт за раждане"]);
    expect(screen.getByText("и 1 готова задача")).toBeVisible();

    // A new task in the profile is about the person.
    await user.click(screen.getByRole("button", { name: "Добави задача" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Нова задача" }));
    expect(await dialog.findByRole("link", { name: "Иван Желев" })).toBeVisible();
    await user.type(dialog.getByLabelText(/^Заглавие/), "Гробът");
    await user.click(dialog.getByRole("button", { name: "Запази" }));
    await waitFor(() =>
      expect(titles(screen.getByRole("list", { name: "Отворени задачи" }))).toEqual([
        "Гробът",
        "Венчавката",
        "Акт за раждане",
      ]),
    );

    // Done from the profile.
    await user.click(screen.getByRole("checkbox", { name: "Готово: Венчавката" }));
    expect(await screen.findByText("и 2 готови задачи")).toBeVisible();

    // The page can name the person before it has the tasks to count, so they are held
    // back here and the test has to wait for them.
    const releaseTasks = backend.hold("list_tasks");
    await user.click(screen.getByRole("link", { name: "Всички задачи за човека" }));
    expect(await screen.findByText("Задачи за Иван Желев")).toBeVisible();
    releaseTasks();
    await user.click(await screen.findByRole("radio", { name: "Всички (4)" }));
    expect(titles(await taskList())).toEqual([
      "Гробът",
      "Акт за раждане",
      "Венчавката",
      "Преброяване 1926",
    ]);
    await user.click(screen.getByRole("button", { name: "Покажи всички задачи" }));
    expect(titles(await taskList())).toContain("Само за Мария");

    // The source's form counts its tasks and leads to them.
    await user.click(screen.getByRole("link", { name: "Регистър на ражданията, Баня" }));
    const source = within(await screen.findByRole("dialog", { name: "Източник" }));
    expect(await source.findByText("1 задача за този източник")).toBeVisible();
    await user.click(source.getByRole("link", { name: "Към задачите" }));
    expect(
      await screen.findByText("Задачи за източника „Регистър на ражданията, Баня“"),
    ).toBeVisible();
    expect(titles(await taskList())).toEqual(["Акт за раждане"]);
    await user.click(screen.getByRole("button", { name: "Нова задача" }));
    const fresh = within(await screen.findByRole("dialog", { name: "Нова задача" }));
    // (Visible once the dialog has faded in.)
    await waitFor(() => expect(fresh.getByText("Регистър на ражданията, Баня")).toBeVisible());
  }, 30_000);

  it("sorts the open ones newest first, then the done ones by when they were done", () => {
    const task = (id: number, createdAt: number, doneAt: number | null): Task => ({
      id,
      title: String(id),
      description: "",
      people: [],
      sources: [],
      createdAt,
      doneAt,
    });
    const sorted = sortTasks([
      task(1, 10, null),
      task(2, 5, 40),
      task(3, 30, null),
      task(4, 1, 50),
      task(5, 30, null),
    ]);
    expect(sorted.map((t) => t.id)).toEqual([5, 3, 1, 4, 2]);
  });
});
