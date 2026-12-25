import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { noticesIn, unwrap } from "../scripts/licenses.mjs";
import LicensePage from "../src/app/licenses/[name].tsx";
import LicensesPage from "../src/app/licenses/index.tsx";
import android from "../src/licenses/android.json";
import { readLicenses } from "../src/licenses/index.ts";
import ios from "../src/licenses/ios.json";

let root: Root;
beforeEach(() => { phone.went.length = 0; root = createRoot(document.body.appendChild(document.createElement("main"))); });
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/");
});

it("has a text for every part, and each text once", () => {
  for (const { parts, texts } of [ios, android]) {
    assert.equal(new Set(texts).size, texts.length);
    assert.equal(new Set(parts.map(({ name }) => name)).size, parts.length);
    assert.deepEqual([...new Set(parts.flatMap(part => part.texts))].sort((a, b) => a - b), texts.map((_, place) => place));
    for (const { name, license, texts: places } of parts) assert.ok(license && places.length && places.every(place => texts[place]!.length > 100 || places.length > 1), name);
  }
});

it("lists the parts, and shows all of the texts of the one that is tapped", async () => {
  const { parts, texts } = readLicenses();
  await act(async () => root.render(<LicensesPage />));
  const [first] = document.querySelectorAll<HTMLElement>("[role=button]");
  assert.equal(first!.getAttribute("aria-label"), `${parts[0]!.name}, ${parts[0]!.license}`);
  await act(async () => first!.click());
  assert.deepEqual(phone.went, [`navigate ${JSON.stringify({ pathname: "/licenses/[name]", params: { name: parts[0]!.name } })}`]);
  const several = parts.find(part => part.texts.length > 1 && part.name.includes("/"))!;
  window.history.replaceState(null, "", `?name=${encodeURIComponent(several.name)}`);
  await act(async () => root.render(<LicensePage />));
  const plain = (text: string) => text.replace(/\s/g, "");
  assert.ok(plain(document.body.textContent!).endsWith(several.texts.map(place => plain(texts[place]!)).join("")));
});

it("goes to the list from an address with an unknown name", async () => {
  window.history.replaceState(null, "", "?name=x");
  await act(async () => root.render(<LicensePage />));
  assert.deepEqual(phone.went, ["redirect /licenses"]);
});

it("finds a notice in the code whose holder the package does not name", () => {
  const known = "/**\n * Copyright (c) Meta Platforms, Inc. and affiliates.\n */", short = "// Copyright 2018 the Deno authors. MIT license.", full = "/*\n * Copyright (c) 2017 Toru Nagashima\n *\n * Permission is hereby granted\n */";
  assert.deepEqual(noticesIn([`${known}\nconst a = 1;\n${short}\n`, `/* by Toru Nagashima, Copyright 2017 */\n${full}`, "// says nothing of rights"], ["Copyright (c) Meta Platforms, Inc."]),
    ["Copyright (c) 2017 Toru Nagashima\n\nPermission is hereby granted", "Copyright 2018 the Deno authors. MIT license."]);
  assert.deepEqual(noticesIn(["/**\n * @license\n * Copyright (c) Nicolas Gallagher.\n *\n * @flow strict\n * @format\n */", "/** @copyright 2014 Gaëtan Renaudeau. MIT License. */"], []),
    ["@copyright 2014 Gaëtan Renaudeau. MIT License.", "Copyright (c) Nicolas Gallagher."]);
});

it("joins only the lines that were broken to fit, and changes no word", () => {
  const text = "MIT License\r\n\r\nCopyright (c) 2024 A person with a rather long name, and others\nCopyright (c) 2025 Another\n\n  Permission is hereby granted, free of charge, to any person\n  obtaining a copy.\n\n\n\n * Redistributions of source code must retain the above notice, and\n   this list.\n * Neither the name";
  assert.equal(unwrap(text), "MIT License\n\nCopyright (c) 2024 A person with a rather long name, and others\nCopyright (c) 2025 Another\n\nPermission is hereby granted, free of charge, to any person obtaining a copy.\n\n* Redistributions of source code must retain the above notice, and this list.\n* Neither the name");
  assert.equal(unwrap(text).replace(/\s/g, ""), text.replace(/\s/g, ""));
  const apart = `Copyright 2006-2011, the V8 project authors. All rights reserved.\nRedistribution and use\n\n${"=".repeat(60)}\nThe LLVM Project\n${"=".repeat(60)}\nApache License`;
  assert.equal(unwrap(apart), apart);
});
