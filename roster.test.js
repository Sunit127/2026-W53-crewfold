import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Roster, validate } from "./roster.js";
import { createApp } from "./server.js";

const shift = {
  day: "2026-12-31",
  role: "Welcome",
  place: "Gate",
  start: "09:00",
  finish: "10:00",
  slots: 2,
  people: ["Lee"],
};

test("strict calendar, slot, name and time boundaries", () => {
  for (const bad of [
    { day: "2026-02-29" },
    { slots: "2" },
    { slots: 41 },
    { role: " " },
    { start: "9:00" },
    { finish: "09:00" },
    { people: ["Lee", " LEE "] },
    { slots: 1, people: ["Lee", "Jo"] },
  ]) {
    assert.throws(() => validate({ ...shift, ...bad }));
  }
});

test("adjacent shifts work and conflicting edits roll back", (t) => {
  const roster = new Roster(":memory:");
  t.after(() => roster.db.close());
  roster.save(shift);
  const view = roster.save({ ...shift, start: "10:00", finish: "11:00" });
  assert.equal(view.open, 2);
  assert.throws(
    () =>
      roster.save(
        { ...shift, start: "09:59", people: ["lee"] },
        view.shifts[1].id,
      ),
    /already/,
  );
  assert.deepEqual(roster.list(shift.day), view);
  roster.remove(view.shifts[1].id);
  assert.equal(
    roster.db.prepare("SELECT count(*) AS n FROM assignments").get().n,
    1,
  );
});

test("API checks authorization, host, input and sample protection", async (t) => {
  const token = "a".repeat(40);
  const app = await createApp(":memory:", token);
  t.after(() => app.close());
  const url = "/api/shifts?day=" + shift.day;
  assert.equal((await app.inject({ url })).statusCode, 401);
  const headers = { authorization: "Bearer " + token };
  assert.equal(
    (await app.inject({ url, headers: { host: "bad.invalid" } })).statusCode,
    400,
  );
  assert.equal(
    (await app.inject({ url, headers })).headers["x-frame-options"],
    "DENY",
  );
  const post = (payload) =>
    app.inject({ method: "POST", url: "/api/sample", headers, payload });
  assert.equal((await post({ day: "wrong" })).statusCode, 400);
  assert.equal((await post({ day: "x".repeat(9000) })).statusCode, 413);
  assert.equal((await post(shift)).json().open, 3);
  assert.equal((await post(shift)).statusCode, 409);
});

test("real database persists and HTTP writes reject double bookings", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "crew-"));
  const file = join(folder, "test.sqlite");
  const token = "b".repeat(40);
  let app = await createApp(file, token);
  t.after(async () => {
    await app.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const headers = { authorization: "Bearer " + token };
  const call = (method, url, payload) =>
    app.inject({ method, url, headers, payload });
  const url = "/api/shifts";
  const response = await call("POST", url, shift);
  assert.equal(response.statusCode, 200);
  const id = response.json().shifts[0].id;
  assert.equal((await call("POST", url, shift)).statusCode, 409);
  assert.equal(
    (
      await call("PUT", url + "/" + id, { ...shift, people: ["Kai", "Jo"] })
    ).json().open,
    0,
  );
  await app.close();
  app = await createApp(file, token);
  assert.equal((await call("GET", url + "?day=" + shift.day)).json().filled, 2);
  assert.equal((await call("DELETE", url + "/" + id)).json().slots, 0);
  assert.equal((await call("DELETE", url + "/" + id)).statusCode, 404);
});
