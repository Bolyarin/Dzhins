import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  FakeBackend,
  eventData,
  mediaData,
  personData,
  sourceData,
  treeItem,
} from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

/** Иван with a birth, a portrait of him, a birth certificate on the birth, a loose photo. */
function openTree() {
  const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
  const [ivan] = backend.addPeople(
    personData("Иван", "Петров", {
      events: [eventData("birth", { kind: "plain", start: { year: 1890 } })],
    }),
  ) as [number];
  const birth = backend.people.get(ivan)?.events[0]?.id as number;
  const [portrait, certificate, loose] = backend.addMedia(
    mediaData("портрет.jpg", { links: [{ person: ivan }] }),
    mediaData("акт.pdf", { links: [{ event: birth }] }),
    mediaData("група.jpg"),
  ) as [number, number, number];
  return { backend, ivan, birth, portrait, certificate, loose };
}

describe("media in the profile", () => {
  it("shows the person's media and each event's media", async () => {
    const { ivan } = openTree();
    renderApp(`/people/${ivan}`);

    const own = await screen.findByRole("list", { name: "Медия: Иван Петров" });
    expect(await within(own).findByRole("button", { name: "портрет.jpg" })).toBeInTheDocument();
    const birth = screen.getByRole("list", { name: "Медия: Раждане" });
    expect(await within(birth).findByRole("button", { name: "акт.pdf" })).toBeInTheDocument();
    expect(within(own).queryByRole("button", { name: "група.jpg" })).not.toBeInTheDocument();
  });

  it("adds media from the tree and takes them off again, each as one undo step", async () => {
    const user = userEvent.setup();
    const { backend, ivan, loose } = openTree();
    renderApp(`/people/${ivan}`);

    const own = await screen.findByRole("list", { name: "Медия: Иван Петров" });
    await user.click(within(own).getByRole("button", { name: "Добави медия към Иван Петров" }));
    await user.click(await screen.findByRole("menuitem", { name: "От медията в дървото…" }));
    const picker = await screen.findByRole("dialog", { name: "Избери медия" });
    // What is already on Иван cannot be picked again.
    expect(within(picker).getByRole("listitem", { name: "портрет.jpg" })).toBeDisabled();
    await user.click(within(picker).getByRole("listitem", { name: "група.jpg" }));
    await user.click(within(picker).getByRole("button", { name: "Добави (1)" }));

    await waitFor(() =>
      expect(backend.callsTo("link_media")).toEqual([{ ids: [loose], owner: { person: ivan } }]),
    );
    expect(await within(own).findByRole("button", { name: "група.jpg" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Отмени: добавяне на медия към Иван Петров/ }),
    ).toBeEnabled();

    await user.click(within(own).getByRole("button", { name: "Махни „група.jpg“" }));
    await waitFor(() =>
      expect(within(own).queryByRole("button", { name: "група.jpg" })).not.toBeInTheDocument(),
    );
    expect(backend.media.has(loose)).toBe(true);
  });

  it("adds files from the computer straight to an event", async () => {
    const user = userEvent.setup();
    const { backend, ivan, birth } = openTree();
    renderApp(`/people/${ivan}`);

    const strip = await screen.findByRole("list", { name: "Медия: Раждане" });
    backend.dialogResult = ["C:\\Сканирани\\кръщелно.jpg"];
    await user.click(within(strip).getByRole("button", { name: "Добави медия към Раждане" }));
    await user.click(await screen.findByRole("menuitem", { name: "Файлове от компютъра…" }));

    await waitFor(() => expect(backend.callsTo("create_media")).toHaveLength(1));
    expect(backend.callsTo("create_media")[0]?.owner).toEqual({ event: birth });
    expect(await within(strip).findByRole("button", { name: "кръщелно.jpg" })).toBeInTheDocument();
  });

  it("makes a profile photo from a picture, shows it and removes it", async () => {
    const user = userEvent.setup();
    const { backend, ivan, portrait } = openTree();
    renderApp(`/people/${ivan}`);

    const own = await screen.findByRole("list", { name: "Медия: Иван Петров" });
    // Only pictures can become profile photos.
    expect(
      screen.queryByRole("button", { name: "Направи „акт.pdf“ профилна снимка" }),
    ).not.toBeInTheDocument();
    await user.click(
      await within(own).findByRole("button", { name: "Направи „портрет.jpg“ профилна снимка" }),
    );
    const cropper = await screen.findByRole("dialog", { name: "Профилна снимка" });
    await user.click(within(cropper).getByRole("button", { name: "Запази" }));

    // Until the picture is moved, the frame is the largest centred square (800 × 600).
    await waitFor(() =>
      expect(backend.callsTo("set_profile_photo")).toEqual([
        {
          personId: ivan,
          photo: { mediaId: portrait, crop: { x: 1250, y: 0, width: 7500, height: 10_000 } },
        },
      ]),
    );
    const avatar = await screen.findByRole("img", { name: "Иван Петров" });
    expect(avatar).toHaveAttribute("src", expect.stringContaining("avatar/file"));
    expect(avatar.getAttribute("src")).toMatch(/\/1250,0,7500,10000$/);

    await user.click(screen.getByRole("button", { name: "Профилна снимка" }));
    await user.click(await screen.findByRole("menuitem", { name: "Махни профилната снимка" }));
    await waitFor(() => expect(backend.people.get(ivan)?.photo).toBeNull());
    expect(backend.callsTo("set_profile_photo").at(-1)).toEqual({ personId: ivan, photo: null });
  });
});

describe("media in the forms", () => {
  it("the source form has a media row for a saved source", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    const [register] = backend.addSources(sourceData("Регистър")) as [number];
    backend.addMedia(mediaData("страница.jpg", { links: [{ source: register }] }));
    renderApp(`/sources?source=${register}`);

    const dialog = await screen.findByRole("dialog", { name: "Източник" });
    const strip = await within(dialog).findByRole("list", { name: "Медия: Регистър" });
    expect(await within(strip).findByRole("button", { name: "страница.jpg" })).toBeInTheDocument();

    // A click opens the media form on top.
    await user.click(within(strip).getByRole("button", { name: "страница.jpg" }));
    expect(await screen.findByRole("dialog", { name: "Медия" })).toBeInTheDocument();
  });

  it("a new source gets media only after it is saved", async () => {
    const user = userEvent.setup();
    new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    renderApp("/sources");
    await user.click(await screen.findByRole("button", { name: "Добави източник" }));
    const dialog = await screen.findByRole("dialog", { name: "Нов източник" });
    expect(within(dialog).queryByRole("list", { name: /Медия/ })).not.toBeInTheDocument();
  });
});
