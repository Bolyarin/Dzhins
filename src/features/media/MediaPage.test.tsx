import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  FakeBackend,
  eventData,
  mediaData,
  personData,
  sourceData,
  treeItem,
} from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

/** A tree with Иван (born 1890), a wedding photo of him, a document and a video. */
function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [ivan] = backend.addPeople(
    personData("Иван", "Петров", {
      events: [eventData("birth", { kind: "plain", start: { year: 1890 } })],
    }),
  ) as [number];
  const [register] = backend.addSources(sourceData("Регистър")) as [number];
  const [wedding, act, video] = backend.addMedia(
    mediaData("IMG_0012.jpg", { title: "Сватбата", links: [{ person: ivan }] }),
    mediaData("акт.pdf", { links: [{ source: register }] }),
    mediaData("rozhden-den.mp4", { addedAt: Date.UTC(2026, 10, 30, 13, 0) }),
  ) as [number, number, number];
  return { backend, ivan, register, wedding, act, video };
}

const gallery = () => screen.findByRole("list", { name: "Медия" });
const cards = async () =>
  within(await gallery())
    .getAllByRole("listitem")
    .map((card) => card.getAttribute("aria-label"));

describe("the media view", () => {
  it("shows the files of the tree, newest first, with search and filters", async () => {
    const user = userEvent.setup();
    openTree();
    renderApp("/media");

    expect(await screen.findByText("3 файла")).toBeInTheDocument();
    expect(await cards()).toEqual(["rozhden-den.mp4", "акт.pdf", "Сватбата"]);

    await user.type(screen.getByRole("textbox", { name: "Търсене" }), "svatb");
    await waitFor(async () => expect(await cards()).toEqual(["Сватбата"]));
    await user.clear(screen.getByRole("textbox", { name: "Търсене" }));

    await user.click(screen.getByRole("checkbox", { name: "Само несвързаните" }));
    await waitFor(async () => expect(await cards()).toEqual(["rozhden-den.mp4"]));
    await user.click(screen.getByRole("checkbox", { name: "Само несвързаните" }));

    await user.click(screen.getAllByLabelText("Тип")[0] as HTMLElement);
    await user.click(await screen.findByRole("option", { name: "Документи" }));
    await waitFor(async () => expect(await cards()).toEqual(["акт.pdf"]));
  });

  it("adds many files in one step and lists the ones it could not read", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    renderApp("/media");
    await gallery();

    backend.dialogResult = [
      "C:\\Снимки\\баба.jpg",
      "C:\\Снимки\\broken.jpg",
      "C:\\Снимки\\писмо.pdf",
    ];
    await user.click(screen.getByRole("button", { name: "Добави файлове" }));

    await waitFor(() => expect(backend.callsTo("create_media")).toHaveLength(1));
    const [created] = backend.callsTo("create_media");
    expect(created?.owner).toBeNull();
    expect((created?.files as { fileName: string }[]).map((file) => file.fileName)).toEqual([
      "баба.jpg",
      "писмо.pdf",
    ]);
    expect(await screen.findByText("1 файл не можа да се добави")).toBeInTheDocument();
    expect(screen.getByText("broken.jpg")).toBeInTheDocument();
    await waitFor(async () => expect(await cards()).toHaveLength(5));
    expect(screen.getByRole("button", { name: /Отмени: добавяне на 2 файла/ })).toBeEnabled();
  });

  it("adds nothing when the file dialog is cancelled", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    renderApp("/media");
    await gallery();

    backend.dialogResult = null;
    await user.click(screen.getByRole("button", { name: "Добави файлове" }));
    await waitFor(() => expect(backend.callsTo("plugin:dialog|open")).toHaveLength(1));
    expect(backend.callsTo("store_media_file")).toHaveLength(0);
    expect(backend.callsTo("create_media")).toHaveLength(0);
  });

  it("edits a file: fields, a link to an event of a person, removing a link", async () => {
    const user = userEvent.setup();
    const { backend, ivan, act } = openTree();
    renderApp("/media");

    await user.click(within(await gallery()).getByRole("listitem", { name: "акт.pdf" }));
    const dialog = await screen.findByRole("dialog", { name: "Медия" });
    expect(await within(dialog).findByText(/акт\.pdf · .+ КБ/)).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Източник: Регистър" })).toHaveAttribute(
      "href",
      expect.stringContaining("/sources?source="),
    );

    await user.type(within(dialog).getByRole("textbox", { name: "Заглавие" }), "Акт за раждане");
    await user.type(within(dialog).getByRole("textbox", { name: /Дата/ }), "1890");

    await user.click(within(dialog).getByRole("button", { name: "Свържи с човек" }));
    await user.click(within(dialog).getByRole("textbox", { name: "Човек" }));
    await user.click(await screen.findByRole("option", { name: /Иван Петров/ }));
    await user.click(await within(dialog).findByLabelText("За"));
    await user.click(await screen.findByRole("option", { name: /Раждане, 1890 · Иван Петров/ }));
    await user.click(within(dialog).getByRole("button", { name: "Свържи" }));
    expect(
      within(dialog).getByRole("link", { name: "Раждане, 1890 · Иван Петров" }),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Махни „Източник: Регистър“" }));
    await user.click(within(dialog).getByRole("button", { name: "Запази" }));

    await waitFor(() => expect(backend.callsTo("update_media")).toHaveLength(1));
    const [saved] = backend.callsTo("update_media");
    const event = backend.people.get(ivan)?.events[0]?.id;
    expect(saved).toMatchObject({
      id: act,
      media: {
        kind: "document",
        title: "Акт за раждане",
        date: { kind: "plain", start: { year: 1890 } },
        links: [{ event }],
      },
    });
    await waitFor(async () => expect(await cards()).toContain("Акт за раждане"));
  });

  it("tags people on a photo, linking the ones not linked yet", async () => {
    const user = userEvent.setup();
    const { backend, ivan, wedding } = openTree();
    const [maria] = backend.addPeople(personData("Мария", "Петрова")) as [number];
    renderApp("/media");

    await user.click(within(await gallery()).getByRole("listitem", { name: "Сватбата" }));
    const dialog = await screen.findByRole("dialog", { name: "Медия" });
    await user.click(await within(dialog).findByRole("button", { name: "Отбележи хора" }));
    expect(within(dialog).getByText("Очертай лице с влачене върху снимката.")).toBeInTheDocument();

    // The photo is 400 × 200 on the screen: drag from (40, 20) to (120, 100).
    const photo = within(dialog).getByRole("img", { name: "Сватбата" });
    vi.spyOn(photo, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 400, height: 200 }),
    );
    fireEvent.mouseDown(photo, { clientX: 40, clientY: 20, button: 0 });
    fireEvent.mouseMove(window, { clientX: 100, clientY: 80 });
    fireEvent.mouseUp(window, { clientX: 120, clientY: 100 });

    await user.click(await within(dialog).findByRole("textbox", { name: "Кой е това?" }));
    await user.click(await screen.findByRole("option", { name: /Мария Петрова/ }));
    await user.click(within(dialog).getByRole("button", { name: "Отбележи" }));
    // The name under the rectangle, and in the list.
    await waitFor(() => expect(within(dialog).getAllByText("Мария Петрова")).toHaveLength(2));
    // Мария is linked now, and marked as tagged in the list.
    const links = within(dialog).getByRole("list", { name: "Свързано с" });
    const mariaRow = within(links).getByRole("link", { name: "Мария Петрова" }).parentElement;
    expect(
      within(mariaRow as HTMLElement).getByRole("img", { name: "отбелязан на снимката" }),
    ).toBeInTheDocument();

    // A tag can be taken off without the link.
    fireEvent.mouseDown(photo, { clientX: 200, clientY: 20, button: 0 });
    fireEvent.mouseUp(window, { clientX: 280, clientY: 100 });
    await user.click(await within(dialog).findByRole("textbox", { name: "Кой е това?" }));
    await user.click(await screen.findByRole("option", { name: /Иван Петров/ }));
    await user.click(within(dialog).getByRole("button", { name: "Отбележи" }));
    await user.click(
      within(dialog).getByRole("button", { name: "Махни отметката на Иван Петров" }),
    );

    await user.click(within(dialog).getByRole("button", { name: "Запази" }));
    await waitFor(() => expect(backend.callsTo("update_media")).toHaveLength(1));
    expect(backend.callsTo("update_media")[0]).toMatchObject({
      id: wedding,
      media: {
        links: [{ person: ivan }, { person: maria }],
        tags: [{ personId: maria, area: { x: 1000, y: 1000, width: 2000, height: 4000 } }],
      },
    });
  });

  it("deletes a file after asking, and undo brings it back", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    renderApp("/media");

    await user.click(within(await gallery()).getByRole("listitem", { name: "Сватбата" }));
    const dialog = await screen.findByRole("dialog", { name: "Медия" });
    await user.click(await within(dialog).findByRole("button", { name: "Изтрий" }));
    expect(within(dialog).getByText(/„Сватбата“ ще бъде изтрито/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Изтрий" }));

    await waitFor(async () => expect(await cards()).not.toContain("Сватбата"));
    expect(backend.callsTo("delete_media")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: /Отмени: изтриване на медия Сватбата/ }));
    await waitFor(async () => expect(await cards()).toContain("Сватбата"));
  });

  it("opens a file in another program and exports all files", async () => {
    const user = userEvent.setup();
    const { backend, video } = openTree();
    renderApp("/media");

    await user.click(within(await gallery()).getByRole("listitem", { name: "rozhden-den.mp4" }));
    const dialog = await screen.findByRole("dialog", { name: "Медия" });
    await user.click(await within(dialog).findByRole("button", { name: "Отвори" }));
    await waitFor(() => expect(backend.callsTo("open_media")).toEqual([{ id: video }]));
    await user.click(within(dialog).getByRole("button", { name: "Отказ" }));

    backend.dialogResult = "D:\\Архив";
    await user.click(screen.getByRole("button", { name: "Изнеси всички файлове" }));
    await waitFor(() => expect(backend.callsTo("export_media")).toEqual([{ folder: "D:\\Архив" }]));
    expect(await screen.findByText("3 файла са изнесени в D:\\Архив.")).toBeInTheDocument();
  });

  it("does not open a program, but saves it where the user chooses", async () => {
    const user = userEvent.setup();
    const { backend } = openTree();
    const [program] = backend.addMedia(mediaData("снимка.jpg.exe")) as [number];
    renderApp("/media");

    await user.click(within(await gallery()).getByRole("listitem", { name: "снимка.jpg.exe" }));
    const dialog = await screen.findByRole("dialog", { name: "Медия" });
    await user.click(await within(dialog).findByRole("button", { name: "Отвори" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(
      "Този вид файл не се отваря от Джинс, за да не се пусне програма. Можеш да го запазиш и да го провериш.",
    );

    // Cancelling the dialog saves nothing and keeps the message.
    backend.dialogResult = null;
    await user.click(within(alert).getByRole("button", { name: "Запази като…" }));
    await waitFor(() => expect(backend.callsTo("plugin:dialog|save")).toHaveLength(1));
    expect(backend.callsTo("save_media")).toEqual([]);

    backend.dialogResult = "D:\\Архив\\снимка.jpg.exe";
    await user.click(within(alert).getByRole("button", { name: "Запази като…" }));
    await waitFor(() =>
      expect(backend.callsTo("save_media")).toEqual([
        { id: program, path: "D:\\Архив\\снимка.jpg.exe" },
      ]),
    );
    expect(await within(dialog).findByRole("status")).toHaveTextContent(
      "Файлът е запазен в D:\\Архив\\снимка.jpg.exe.",
    );
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says when the tree has no media", async () => {
    new FakeBackend([treeItem("Празно", { isOpen: true })]).install();
    renderApp("/media");
    expect(await screen.findByText(/В дървото още няма медия/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Изнеси всички файлове" })).toBeDisabled();
  });
});
