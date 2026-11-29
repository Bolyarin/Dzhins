import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderApp } from "../test/renderApp";

describe("app shell", () => {
  it("starts on the trees screen in Bulgarian", async () => {
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Твоите родословни дървета" })).toBeVisible();
    expect(document.documentElement.lang).toBe("bg");
  });

  it("disables tree views while no tree is open", async () => {
    renderApp("/");
    const people = await screen.findByRole("link", { name: "Хора" });
    expect(people).toHaveAttribute("data-disabled", "true");
  });

  it("navigates to settings and switches the language to English", async () => {
    const user = userEvent.setup();
    renderApp("/");

    await user.click(await screen.findByRole("link", { name: "Настройки" }));
    expect(await screen.findByRole("heading", { name: "Настройки" })).toBeVisible();

    await user.click(screen.getByText("English"));
    expect(await screen.findByRole("heading", { name: "Settings" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Trees" })).toBeVisible();
    expect(document.documentElement.lang).toBe("en");
    expect(localStorage.getItem("dzhins.language")).toBe("en");
  });

  it("switches the colour scheme from settings", async () => {
    const user = userEvent.setup();
    renderApp("/settings");

    await user.click(await screen.findByText("Тъмна"));
    expect(document.documentElement).toHaveAttribute("data-mantine-color-scheme", "dark");

    await user.click(screen.getByText("Светла"));
    expect(document.documentElement).toHaveAttribute("data-mantine-color-scheme", "light");
  });

  it("chooses the name format in settings", async () => {
    const user = userEvent.setup();
    renderApp("/settings");

    await user.click(await screen.findByText("Петров, Иван"));
    expect(localStorage.getItem("dzhins.nameFormat")).toBe('"surnameGiven"');
    await user.click(screen.getByText("Иван Георгиев Петров"));
    expect(localStorage.getItem("dzhins.nameFormat")).toBe('"givenPatronymicSurname"');
  });

  it("redirects unknown paths to the trees screen", async () => {
    renderApp("/no-such-page");
    expect(await screen.findByRole("heading", { name: "Твоите родословни дървета" })).toBeVisible();
  });
});
