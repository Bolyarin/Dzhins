// Writes THIRD-PARTY-NOTICES.txt: the licences of the npm packages and Rust crates in the
// Windows app, and of the Roboto font. Run it with `npm run notices` after `npm ci`,
// whenever a dependency changes.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TARGET = "x86_64-pc-windows-msvc";
const LICENSE_FILE = /^(licen[cs]es?|copying|notice|copyright|unlicense)/i;

const read = (path) => readFileSync(path, "utf8").replace(/\r\n?/g, "\n");
const extra = (name) => read(join(ROOT, "scripts/licenses", `${name}.txt`));

const mit = (holder) => read(join(ROOT, "LICENSE")).replace(/^Copyright .*$/m, holder);

// Packages that are published without a licence file.
const MISSING = {
  "npm brotli": () => [
    mit("Copyright (c) Devon Govett"),
    "The decoder (dec/) is Copyright 2013 Google Inc., under the Apache License, Version 2.0.\n" +
      "The text of that licence is reproduced in this file.",
  ],
  "npm dfa": () => [mit("Copyright (c) Devon Govett")],
  "npm react-remove-scroll-bar": () => [extra("react-remove-scroll-bar")],
  // The same repository as alloc-no-stdlib.
  "crate alloc-stdlib": (all) => all.find((p) => p.name === "alloc-no-stdlib").texts,
  "crate webview2-com": () => [extra("webview2-rs")],
  "crate webview2-com-sys": () => [extra("webview2-rs")],
};

// Parts of the app that no package manager lists.
const OTHERS = [
  { name: "Roboto font (in pdfmake)", license: "OFL-1.1", texts: [extra("roboto")] },
  {
    name: "Microsoft WebView2 loader (in webview2-com-sys)",
    license: "BSD-3-Clause",
    texts: [extra("webview2-loader")],
  },
  {
    name: "Rust standard library",
    license: "MIT OR Apache-2.0",
    texts: [mit("Copyright (c) The Rust Project Contributors")],
  },
  {
    name: "SQLite (in libsqlite3-sys)",
    license: "Public domain",
    texts: ["SQLite is in the public domain: https://www.sqlite.org/copyright.html"],
  },
];

function licenseTexts(folder) {
  return readdirSync(folder)
    .filter((name) => LICENSE_FILE.test(name))
    .sort()
    .flatMap((name) => {
      const path = join(folder, name);
      if (!statSync(path).isDirectory()) return [read(path)];
      return readdirSync(path)
        .sort()
        .map((file) => read(join(path, file)));
    });
}

function npmPackages() {
  const { packages } = JSON.parse(read(join(ROOT, "package-lock.json")));
  return Object.entries(packages)
    .filter(([path, info]) => path !== "" && !info.dev && !info.devOptional)
    .filter(([path, info]) => !info.optional || existsSync(join(ROOT, path)))
    .map(([path]) => {
      const folder = join(ROOT, path);
      const { name, version, license, repository } = JSON.parse(read(join(folder, "package.json")));
      const source = typeof repository === "string" ? repository : repository?.url;
      return { kind: "npm", name, version, license, source, texts: licenseTexts(folder) };
    });
}

function crates() {
  const cargo = (...args) =>
    execFileSync("cargo", [...args, "--locked"], {
      cwd: join(ROOT, "src-tauri"),
      encoding: "utf8",
      maxBuffer: 1 << 28,
    });
  // Build scripts and procedural macros run at build time and are not in the app.
  const tree = cargo(
    ...["tree", "--target", TARGET, "-e", "normal,no-proc-macro"],
    ...["--prefix", "none", "--format", "{p}"],
  );
  const shipped = new Set(tree.split("\n").map((line) => line.split(" ").slice(0, 2).join(" ")));
  const metadata = JSON.parse(
    cargo("metadata", "--format-version", "1", "--filter-platform", TARGET),
  );
  return metadata.packages
    .filter((p) => p.source !== null && shipped.has(`${p.name} v${p.version}`))
    .map((p) => ({
      kind: "crate",
      name: p.name,
      version: p.version,
      license: p.license,
      source: p.repository,
      texts: licenseTexts(dirname(p.manifest_path)),
    }));
}

const byName = (a, b) => {
  const [x, y] = [`${a.name} ${a.version}`, `${b.name} ${b.version}`];
  return x < y ? -1 : x > y ? 1 : 0;
};
const npm = npmPackages().sort(byName);
const rust = crates().sort(byName);

for (const p of [...npm, ...rust]) {
  if (p.texts.length === 0) p.texts = MISSING[`${p.kind} ${p.name}`]?.([...npm, ...rust]) ?? [];
  if (p.texts.length === 0 || !p.license) {
    throw new Error(`No licence found for ${p.kind} ${p.name} ${p.version}: add it to MISSING`);
  }
}

// Packages with the same text share one copy of it.
const groups = new Map();
for (const p of [...OTHERS, ...npm, ...rust]) {
  for (const text of p.texts) {
    const key = text.replace(/\s+/g, " ").trim();
    const group = groups.get(key) ?? { text, names: new Set() };
    group.names.add(p.version ? `${p.name} ${p.version}` : p.name);
    groups.set(key, group);
  }
}

const cleanSource = (source) => source?.replace(/^git\+/, "").replace(/\.git$/, "");
const list = (packages) =>
  packages.map((p) =>
    [`- ${p.name}${p.version ? ` ${p.version}` : ""}: ${p.license}`, cleanSource(p.source)]
      .filter(Boolean)
      .join(", "),
  );
const line = "=".repeat(80);
const cleanText = (text) =>
  text
    .replace(/^\uFEFF/, "")
    .replace(/[^\S\n]+$/gm, "")
    .replace(/^\n+|\n+$/g, "");

const output = [
  "THIRD-PARTY NOTICES",
  "",
  "Dzhins is under the MIT licence (see LICENSE). The Windows app contains the software below,",
  "under its own licences. Where a package offers a choice of licences, all of them are here.",
  "",
  "This file is generated: npm run notices",
  "",
  "Fonts and native libraries",
  "",
  ...list(OTHERS),
  "",
  `npm packages (${npm.length})`,
  "",
  ...list(npm),
  "",
  `Rust crates (${rust.length})`,
  "",
  ...list(rust),
  ...[...groups.values()].flatMap(({ text, names }) => [
    "",
    line,
    ...[...names],
    line,
    "",
    cleanText(text),
  ]),
  "",
].join("\n");

writeFileSync(join(ROOT, "THIRD-PARTY-NOTICES.txt"), output);
console.log(`${npm.length} npm packages, ${rust.length} crates, ${groups.size} licence texts`);
