import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { bar, change, sparkline } from "../lib/charts.mjs";

test("a sparkline scales from zero to the largest value", () => {
  assert.equal(sparkline([0, 1, 4, 7]), "▁▂▅█");
  assert.equal(sparkline([0, 1, 4, 7], { ascii: true }), "_.=#");
});

test("a small value never looks like zero", () => {
  assert.equal(sparkline([0, 1, 100000]), "▁▂█");
});

test("a sparkline survives empty, zero, single and huge input", () => {
  assert.equal(sparkline([]), "");
  assert.equal(sparkline([0, 0, 0]), "▁▁▁");
  assert.equal(sparkline([5]), "█");
  assert.equal(sparkline([Number.MAX_VALUE, Number.MAX_VALUE / 2]), "█▅");
  assert.equal(sparkline([null, undefined, Number.NaN, -3, Infinity, 7]), "▁▁▁▁▁█");
});

test("a bar is in proportion to the largest value", () => {
  assert.equal(bar(10, 10, 8), "████████");
  assert.equal(bar(5, 10, 8), "████");
  assert.equal(bar(5, 10, 8, { ascii: true }), "####");
});

test("a bar survives zero, tiny, oversized and unusable input", () => {
  assert.equal(bar(0, 10, 8), "");
  assert.equal(bar(1, 1e9, 8), "█");
  assert.equal(bar(20, 10, 8), "████████");
  assert.equal(bar(5, 0, 8), "");
  assert.equal(bar(null, 10, 8), "");
  assert.equal(bar(5, 10, 0), "");
  assert.equal(bar(5, 10, -4), "");
});

test("a change says its direction without colour", () => {
  assert.equal(change(18), "▲ 18%");
  assert.equal(change(-7.4), "▼ 7%");
  assert.equal(change(0), "0%");
  assert.equal(change(0.3), "0%");
  assert.equal(change(-0.3), "0%");
  assert.equal(change(18, { ascii: true }), "+18%");
  assert.equal(change(-7.4, { ascii: true }), "-7%");
  assert.equal(change(1234567), "▲ 1,234,567%");
});

test("no change is claimed without a number", () => {
  for (const value of [null, undefined, Number.NaN, Infinity]) assert.equal(change(value), "");
});
