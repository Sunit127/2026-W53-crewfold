const $ = (selector) => document.querySelector(selector);
const key = "crewfold";
if (location.hash) {
  sessionStorage.setItem(key, location.hash.slice(1));
  history.replaceState(null, "", location.pathname);
}

async function api(path, method = "GET", body) {
  const headers = {
    Authorization: "Bearer " + (sessionStorage.getItem(key) || ""),
  };
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch("/api/" + path, {
    method,
    headers,
    body: JSON.stringify(body),
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error);
  return result;
}

function escapeText(value) {
  const node = document.createElement("span");
  node.textContent = value;
  return node.innerHTML;
}

function report(error) {
  const out =
    document.querySelector("dialog[open] [role=alert]") || $("#error");
  out.textContent = error.message || "Check your local server and try again.";
}

function showDialog(id) {
  $(id + " [role=alert]").textContent = "";
  $(id).showModal();
}

document.querySelectorAll("[data-close]").forEach((button) => {
  button.onclick = () => button.closest("dialog").close();
});
const datePicker = $("#day");
const form = $("form");
const dialog = $("dialog");
const localDay = () => {
  const now = new Date();
  return new Date(now - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
};
const longDate = (day) =>
  new Date(day).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
let schedule;
let editing;
let gaps = false;
let busy = false;

function card(s) {
  const duration =
    (Date.parse(s.day + "T" + s.finish + "Z") -
      Date.parse(s.day + "T" + s.start + "Z")) /
    60000;
  const names = s.people
    .map((name) => '<span class="person">' + escapeText(name) + "</span>")
    .join("");
  return `<article class="card">
 <div class="time">${s.start} – ${s.finish}<small>${duration} min</small></div>
 <div class="role"><h3>${escapeText(s.role)}</h3><small>${escapeText(s.place)}</small></div>
 <div class="names">${names}${s.open ? '<span class="person vacant">＋ ' + s.open + " needed</span>" : ""}</div>
 <div class="badge ${s.open ? "open" : ""}">${s.people.length}/${s.slots} ${s.open ? "filled" : "covered"}</div>
 <button data-id="${s.id}">Edit shift</button></article>`;
}

function render() {
  const { day, slots, open, filled, shifts } = schedule;
  datePicker.value = day;
  $("#back").disabled = day === datePicker.min;
  $("#forward").disabled = day === datePicker.max;
  $("#add").disabled = false;
  $("#print").disabled = !slots;
  $("#all").setAttribute("aria-pressed", String(!gaps));
  $("#gaps").setAttribute("aria-pressed", String(gaps));
  const rows = shifts.filter((s) => !gaps || s.open);
  const summary = `<section class="stats">
 <div class="meter"><h2>${longDate(day)}</h2>
 ${slots ? '<progress aria-label="Filled places" value="' + filled + '" max="' + slots + '"></progress>' : ""}</div>
 <span><strong>${shifts.length}</strong> shifts</span>
 <span><strong>${filled}/${slots}</strong> filled</span>
 <span><strong>${open}</strong> open</span></section>`;
  const empty = slots
    ? "Every shift is covered."
    : 'No shifts on this date.<br><button id="demo">Try a sample roster</button>';
  $("#board").innerHTML =
    summary +
    (rows.map(card).join("") || '<div class="empty">' + empty + "</div>");
}

async function load(path, method, body) {
  if (busy) return;
  busy = true;
  $("#error").textContent = "";
  $("#board").setAttribute("aria-busy", "true");
  $(".tools").inert = true;
  $("#board").inert = true;
  $("#add").disabled = $("#print").disabled = true;
  try {
    schedule = await api(path, method, body);
    if (method) gaps = false;
    dialog.close();
    render();
  } catch (error) {
    if (schedule) render();
    else $("#board").textContent = "Choose a date to retry.";
    report(error);
  } finally {
    $(".tools").inert = false;
    $("#board").inert = false;
    $("#board").removeAttribute("aria-busy");
    busy = false;
  }
}

function choose(day) {
  if (
    !day ||
    day < datePicker.min ||
    day > datePicker.max ||
    day.length !== 10
  ) {
    datePicker.value = schedule?.day || localDay();
    report(Error("Choose a date from 1900 to 9999."));
    return;
  }
  load("shifts?day=" + day);
}
function move(offset) {
  const day = new Date(schedule?.day || localDay());
  day.setUTCDate(day.getUTCDate() + offset);
  choose(day.toISOString().slice(0, 10));
}

function edit(shift) {
  form.reset();
  editing = shift?.id;
  $("#title").textContent = shift ? "Edit shift" : "Add shift";
  $("#remove").hidden = !shift;
  form.elements.day.value = schedule.day;
  if (shift) {
    for (const name of ["role", "place", "start", "finish", "slots"])
      form.elements.namedItem(name).value = shift[name];
    form.elements.people.value = shift.people.join(", ");
  }
  showDialog("dialog");
}

$("#all").onclick = () => {
  gaps = false;
  render();
};
$("#gaps").onclick = () => {
  gaps = true;
  render();
};
$("#back").onclick = () => move(-1);
$("#forward").onclick = () => move(1);
$("#now").onclick = () => choose(localDay());
datePicker.onchange = () => choose(datePicker.value);
$("#add").onclick = () => edit();
$("#board").onclick = (event) => {
  const { id, dataset } = event.target;
  if (id === "demo") load("sample", "POST", { day: schedule.day });
  if (dataset.id)
    edit(schedule.shifts.find((s) => s.id === Number(dataset.id)));
};
$("#print").onclick = () => {
  const original = gaps;
  gaps = false;
  render();
  window.print();
  gaps = original;
  render();
};
$("#remove").onclick = () => {
  if (confirm("Delete this shift and its assignments?"))
    load("shifts/" + editing, "DELETE");
};
form.onsubmit = (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  data.slots = Number(data.slots);
  data.people = data.people.trim()
    ? data.people.split(",").map((x) => x.trim())
    : [];
  load(
    editing ? "shifts/" + editing : "shifts",
    editing ? "PUT" : "POST",
    data,
  );
};
choose(localDay());
