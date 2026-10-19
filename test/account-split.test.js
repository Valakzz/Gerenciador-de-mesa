import test from "node:test";
import assert from "node:assert/strict";
import "../public/js/account-split.js";

test("account split calculates six equal shares", () => {
  assert.deepEqual(globalThis.calculateAccountShares(15000, 3), [5000, 5000, 5000]);
});

test("account split assigns remaining cents without changing the total", () => {
  const shares = globalThis.calculateAccountShares(10000, 3);
  assert.deepEqual(shares, [3334, 3333, 3333]);
  assert.equal(shares.reduce((sum, share) => sum + share, 0), 10000);
});

test("account split accepts only one to six people and nonnegative integer cents", () => {
  assert.throws(() => globalThis.calculateAccountShares(10000, 0), RangeError);
  assert.throws(() => globalThis.calculateAccountShares(10000, 7), RangeError);
  assert.throws(() => globalThis.calculateAccountShares(-1, 2), RangeError);
});
