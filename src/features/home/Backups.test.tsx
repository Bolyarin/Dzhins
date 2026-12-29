import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { BackupInfo } from "../../api/trees";
import { DEFAULT_FOLDER, FakeBackend, treeItem } from "../../test/fakeBackend";
import { renderApp } from "../../test/renderApp";

const BACKUPS = `${DEFAULT_FOLDER}\\Желеви - резервни копия`;

function backup(fileName: string, modified: number, extra: Partial<BackupInfo> = {}): BackupInfo {
  return {
    path: `${BACKUPS}\\${fileName}`,
    fileName,
    modified,
    size: 2_500_000,
    beforeUpgrade: false,
    beforeMerge: false,
    beforeAdd: false,
    inSecondFolder: false,
    ...extra,
  };
}

/** "30.11.2026" today, as the restored name has it. */
function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()}`;
}

describe("backups on the start screen", () => {
  it("lists the backups of a tree and restores one as a new tree", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви")]).install();
    const tree = backend.trees[0]?.path ?? "";
    backend.backups.set(tree, [
      backup("Желеви 2026-11-30 14-05-33.dzhins", Date.UTC(2026, 10, 30, 12, 5)),
      backup("Желеви 2026-11-29 09-00-00 преди обновяване.dzhins", Date.UTC(2026, 10, 29, 7, 0), {
        beforeUpgrade: true,
      }),
      backup("Желеви 2026-11-28 10-00-00 преди сливане.dzhins", Date.UTC(2026, 10, 28, 8, 0), {
        beforeMerge: true,
      }),
      backup("Желеви 2026-11-27 10-00-00 преди добавяне.dzhins", Date.UTC(2026, 10, 27, 8, 0), {
        beforeAdd: true,
      }),
    ]);
    renderApp("/");

    await user.click(await screen.findByRole("button", { name: "Действия за Желеви" }));
    await user.click(await screen.findByRole("menuitem", { name: "Резервни копия…" }));
    const dialog = within(
      await screen.findByRole("dialog", { name: "Резервни копия на „Желеви“" }),
    );
    const items = await dialog.findAllByRole("listitem");
    expect(items).toHaveLength(4);
    expect(within(items[0] as HTMLElement).getByText(/2,4 МБ/)).toBeInTheDocument();
    expect(within(items[1] as HTMLElement).getByText("преди обновяване")).toBeInTheDocument();
    expect(within(items[2] as HTMLElement).getByText("преди сливане")).toBeInTheDocument();
    expect(within(items[3] as HTMLElement).getByText("преди добавяне")).toBeInTheDocument();

    await user.click(within(items[0] as HTMLElement).getByRole("button", { name: "Възстанови" }));
    const restore = within(
      await screen.findByRole("dialog", { name: "Възстановяване от резервно копие" }),
    );
    expect(
      restore.getByText(/става ново дърво в C:\\Users\\me\\Documents\\Dzhins/),
    ).toBeInTheDocument();
    const name = restore.getByRole("textbox", { name: /Име/ });
    expect(name).toHaveValue(`Желеви (възстановено ${today()})`);
    await user.click(restore.getByRole("button", { name: "Възстанови" }));

    await waitFor(() =>
      expect(backend.callsTo("restore_backup")).toEqual([
        {
          backup: `${BACKUPS}\\Желеви 2026-11-30 14-05-33.dzhins`,
          folder: DEFAULT_FOLDER,
          name: `Желеви (възстановено ${today()})`,
        },
      ]),
    );
    expect(backend.open?.name).toBe(`Желеви (възстановено ${today()})`);
  });

  it("says when a tree has no backups yet", async () => {
    const user = userEvent.setup();
    new FakeBackend([treeItem("Желеви")]).install();
    renderApp("/");
    await user.click(await screen.findByRole("button", { name: "Действия за Желеви" }));
    await user.click(await screen.findByRole("menuitem", { name: "Резервни копия…" }));
    expect(await screen.findByText(/Още няма резервни копия/)).toBeInTheDocument();
  });

  it("restores any backup file chosen from the disk", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([]).install();
    renderApp("/");
    backend.dialogResult = `D:\\OneDrive\\Желеви - резервни копия\\Желеви 2026-11-30 14-05-33.dzhins`;
    await user.click(await screen.findByRole("button", { name: "Възстанови от копие" }));
    const restore = within(
      await screen.findByRole("dialog", { name: "Възстановяване от резервно копие" }),
    );
    await user.clear(restore.getByRole("textbox", { name: /Име/ }));
    await user.type(restore.getByRole("textbox", { name: /Име/ }), "Желеви от облака");
    await user.click(restore.getByRole("button", { name: "Възстанови" }));
    await waitFor(() =>
      expect(backend.callsTo("restore_backup").at(-1)).toMatchObject({
        folder: "D:\\OneDrive",
        name: "Желеви от облака",
      }),
    );
  });

  it("warns when the backup at closing failed", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Желеви", { isOpen: true })]).install();
    renderApp("/");
    backend.backupWarning = { code: "io", message: "backup to D:\\full: disk full" };
    await user.click(await screen.findByRole("button", { name: "Затвори" }));
    expect(await screen.findByText("Резервното копие не можа да се направи")).toBeInTheDocument();
    expect(screen.getByText("backup to D:\\full: disk full")).toBeInTheDocument();
  });

  it("says when the backup folder cannot be used, and which one", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([treeItem("Петрови", { isOpen: true })]).install();
    renderApp("/");
    backend.backupWarning = { code: "backupFolder", message: "D:\\Петрови - резервни копия" };
    await user.click(await screen.findByRole("button", { name: "Затвори" }));
    expect(
      await screen.findByText(
        "Папката за резервни копия не може да се използва: D:\\Петрови - резервни копия",
      ),
    ).toBeInTheDocument();
  });
});

describe("backup settings", () => {
  it("change how many copies are kept and the second folder", async () => {
    const user = userEvent.setup();
    const backend = new FakeBackend([]).install();
    renderApp("/settings");

    const keep = await screen.findByRole("textbox", { name: "Колко копия да се пазят" });
    await waitFor(() => expect(keep).toHaveValue("10"));
    await user.clear(keep);
    await user.type(keep, "25");
    await user.tab();
    await waitFor(() => expect(backend.backupSettings.keep).toBe(25));

    backend.dialogResult = "D:\\OneDrive\\Копия";
    await user.click(screen.getByRole("button", { name: "Избери…" }));
    await waitFor(() => expect(backend.backupSettings.secondFolder).toBe("D:\\OneDrive\\Копия"));
    expect(screen.getByRole("textbox", { name: /Втора папка/ })).toHaveValue("D:\\OneDrive\\Копия");

    await user.click(screen.getByRole("button", { name: "Без втора папка" }));
    await waitFor(() => expect(backend.backupSettings.secondFolder).toBeNull());
  });
});
