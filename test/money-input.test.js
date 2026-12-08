import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const script = await readFile(new URL("../public/js/core/money-input.js", import.meta.url), "utf8");
const window = {};
vm.runInNewContext(script, { window, Number, String, Math, RegExp });

test("Brazilian money input parses comma decimals and grouped thousands into cents", () => {
  assert.equal(window.parseBrazilianMoneyCents("12,34"), 1234);
  assert.equal(window.parseBrazilianMoneyCents("R$ 1.234,56"), 123456);
  assert.equal(window.parseBrazilianMoneyCents("1234.56"), 123456);
  assert.equal(window.parseBrazilianMoneyCents("1.234.567"), 123456700);
  assert.equal(window.parseBrazilianMoneyCents("1.234.56"), 123456);
});

test("Brazilian money input rejects blank, malformed and over-precision values", () => {
  for (const value of ["", ".", ",", "abc", "1,234", "-1,00", "1.2.3"]) {
    assert.equal(window.parseBrazilianMoneyCents(value), null);
  }
});
