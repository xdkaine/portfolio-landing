import assert from "node:assert/strict";
import test from "node:test";
import { nextProjectNumber } from "./projectNumber";

test("automatic numbers follow the largest decimal identifier exactly", () => {
  assert.equal(nextProjectNumber([]), "1");
  assert.equal(nextProjectNumber([{ number: "0009" }, { number: "v12" }]), "10");
  assert.equal(nextProjectNumber([{ number: "9007199254740992" }]), "9007199254740993");
  assert.equal(nextProjectNumber([{ number: "9".repeat(31) }]), "1" + "0".repeat(31));
  assert.equal(nextProjectNumber([{ number: "9".repeat(32) }]), null);
});
