import test from "node:test";
import assert from "node:assert/strict";
import "../public/js/components/account-split.js";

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

test("selected item split excludes unselected lines and supports partial line quantities", () => {
  const items = [
    { id: 1, quantity: 2, unitPriceCents: 2000 },
    { id: 2, quantity: 3, unitPriceCents: 1000 }
  ];
  const selectedTotal = globalThis.calculateSelectedSubtotalCents(items, { 1: 2, 2: 0 });
  assert.equal(selectedTotal, 4000);
  assert.deepEqual(globalThis.calculateAccountShares(selectedTotal, 2), [2000, 2000]);
  assert.equal(globalThis.calculateSelectedSubtotalCents(items, { 1: 1, 2: 0 }), 2000);
  assert.throws(() => globalThis.calculateSelectedSubtotalCents(items, { 1: 3 }), RangeError);
});
