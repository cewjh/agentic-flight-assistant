import { expect, test } from "vitest";

test("Turkish casing works in this runtime", () => {
  expect("IĞDIR".toLocaleLowerCase("tr")).toBe("ığdır");
  expect("izmir".toLocaleUpperCase("tr")).toBe("İZMİR");
});
