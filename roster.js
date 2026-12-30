import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function check(ok, error, statusCode = 400) {
  if (!ok)
    throw Object.assign(new Error(error), { statusCode, publicMessage: error });
}

export function validDay(day) {
  check(
    typeof day === "string" &&
      /^(19|[2-9]\d)\d\d-\d\d-\d\d$/.test(day) &&
      Number.isFinite(Date.parse(day)) &&
      new Date(day).toISOString().slice(0, 10) === day,
    "Choose a valid date from 1900 onwards.",
  );
  return day;
}

function field(value, max) {
  check(
    typeof value === "string" &&
      value.trim().length > 0 &&
      value.length <= max &&
      !/[\p{Cc},]/u.test(value),
    "Use short, nonempty labels without commas or control characters.",
  );
  return value.trim().replace(/\s+/g, " ");
}

export function validate(data) {
  check(data && typeof data === "object", "Send shift details.");
  const { day, start, finish, slots, people } = data;
  validDay(day);
  for (const t of [start, finish]) {
    check(
      typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t),
      "Use 24-hour times.",
    );
  }
  check(start < finish, "End after the start on the same day.");
  check(
    Number.isInteger(slots) && slots >= 1 && slots <= 40,
    "Choose 1–40 places.",
  );
  check(
    Array.isArray(people) && people.length <= slots,
    "Add more places or remove extra names.",
  );
  const names = people.map((name) => field(name, 32));
  check(
    new Set(names.map(normalize)).size === names.length,
    "Use each volunteer alias once per shift.",
    409,
  );
  return {
    day,
    start,
    finish,
    role: field(data.role, 60),
    place: field(data.place, 60),
    slots,
    people: names,
  };
}

const normalize = (name) => name.normalize("NFKC").toLowerCase();

export class Roster {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000");
    if (this.db.prepare("PRAGMA user_version").get().user_version === 0) {
      this.db.exec(readFileSync(new URL("./001.sql", import.meta.url), "utf8"));
    }
  }

  transaction(work) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const view = work();
      this.db.exec("COMMIT");
      return view;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  list(day) {
    validDay(day);
    const shifts = this.db
      .prepare("SELECT * FROM shifts WHERE day=? ORDER BY start,finish,id")
      .all(day);
    const names = this.db.prepare(
      "SELECT alias FROM assignments WHERE shift_id=? ORDER BY normalized",
    );
    let slots = 0,
      filled = 0;
    for (const shift of shifts) {
      shift.people = names.all(shift.id).map((a) => a.alias);
      shift.open = shift.slots - shift.people.length;
      slots += shift.slots;
      filled += shift.people.length;
    }
    return { day, shifts, slots, filled, open: slots - filled };
  }

  requireShift(id) {
    const row = this.db.prepare("SELECT * FROM shifts WHERE id=?").get(id);
    check(row, "Shift missing. Refresh the schedule.", 404);
    return row;
  }

  write(data, id = null) {
    const { role, place, day, start, finish, slots, people } = validate(data);
    const conflict = this.db.prepare(
      "SELECT role,start,finish FROM shifts JOIN assignments ON shifts.id=shift_id " +
        "WHERE day=? AND shifts.id<>? AND start<? AND finish>? AND normalized=?",
    );
    for (const name of people) {
      const clash = conflict.get(day, id ?? 0, finish, start, normalize(name));
      if (clash)
        check(
          false,
          name +
            " is already on " +
            clash.role +
            " (" +
            clash.start +
            "–" +
            clash.finish +
            ").",
          409,
        );
    }
    if (id === null) {
      id = this.db
        .prepare(
          "INSERT INTO shifts(day,role,place,start,finish,slots) VALUES(?,?,?,?,?,?)",
        )
        .run(day, role, place, start, finish, slots).lastInsertRowid;
    } else {
      this.requireShift(id);
      this.db
        .prepare(
          "UPDATE shifts SET day=?,role=?,place=?,start=?,finish=?,slots=? WHERE id=?",
        )
        .run(day, role, place, start, finish, slots, id);
      this.db.prepare("DELETE FROM assignments WHERE shift_id=?").run(id);
    }
    const insert = this.db.prepare("INSERT INTO assignments VALUES(?,?,?)");
    for (const name of people) insert.run(id, name, normalize(name));
  }

  save(data, id) {
    return this.transaction(() => {
      this.write(data, id);
      return this.list(data.day);
    });
  }

  remove(id) {
    return this.transaction(() => {
      const { day } = this.requireShift(id);
      this.db.prepare("DELETE FROM shifts WHERE id=?").run(id);
      return this.list(day);
    });
  }

  sample(day) {
    return this.transaction(() => {
      check(
        !this.list(day).shifts.length,
        "Pick an empty day for the example.",
        409,
      );
      for (const [role, place, start, finish, slots, people] of [
        [
          "Set up tables",
          "Main hall",
          "08:00",
          "09:00",
          3,
          ["Mina", "Alex", "Jess"],
        ],
        ["Welcome desk", "Entrance", "09:00", "11:00", 3, ["Mina", "Sam"]],
        ["Sort donations", "Room B", "09:30", "11:30", 4, ["Alex", "Kai"]],
        ["Pack down", "Main hall", "11:30", "12:30", 2, ["Jess", "Kai"]],
      ])
        this.write({ role, place, start, finish, slots, people, day });
      return this.list(day);
    });
  }
}
