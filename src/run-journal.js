import { journalPages } from "./journal-pages.js";
import { saveRunJournal } from "./save-run-journal.js";

export function bindRunJournal(details) {
  const element = id => details.querySelector("#" + id);
  const select = element("journal-chapter"), stats = element("journal-stats");
  const still = element("journal-still"), events = element("journal-events"), note = element("journal-note");
  let pages = [], key = "", locale = false, latest = 0;

  function renderPage() {
    const page = pages.find(p => p.chapter === Number(select.value));
    if (!page || !details.open || details.hidden) return;
    const path = "assets/debrief/chapter-" + page.chapter + ".webp";
    if (still.getAttribute("src") !== path) {
      still.hidden = false;
      still.src = path;
    }
    element("journal-outcome").textContent = page.outcome;
    element("journal-elapsed").textContent = page.elapsed;
    stats.hidden = !page.rows.length;
    const header = stats.tHead.rows[0], body = stats.tBodies[0];
    header.replaceChildren();
    body.replaceChildren();
    for (const text of page.headers) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = text;
      header.append(th);
    }
    for (const [label, ...values] of page.rows) {
      const row = body.insertRow(), th = document.createElement("th");
      th.scope = "row";
      th.textContent = label;
      row.append(th);
      for (const value of values) row.insertCell().textContent = value;
    }
    events.replaceChildren(...page.events.map(text => {
      const li = document.createElement("li");
      li.textContent = text;
      return li;
    }));
    events.hidden = !page.events.length;
    note.textContent = page.note;
    note.hidden = !page.note;
  }
  still.addEventListener("error", () => { still.hidden = true; });
  select.addEventListener("change", renderPage);
  details.addEventListener("toggle", renderPage);
  element("save-run-journal").addEventListener("click", () => saveRunJournal(pages, locale));
  return (campaign, seat, en, waiting) => {
    details.hidden = !campaign?.report;
    if (details.hidden) {
      if (!waiting) { details.open = false; key = ""; latest = 0; pages = []; }
      return;
    }
    const signature = JSON.stringify([campaign.report, campaign.history, campaign.stage, seat, en]);
    if (signature === key) return pages.at(-1);
    key = signature;
    locale = en;
    pages = journalPages(campaign, seat, en);
    const selected = latest === campaign.report.chapter ? Number(select.value) : campaign.report.chapter;
    latest = campaign.report.chapter;
    select.replaceChildren(...pages.map(page => {
      const option = document.createElement("option");
      option.value = page.chapter;
      option.textContent = page.title;
      return option;
    }));
    select.value = selected;
    renderPage();
    return pages.at(-1);
  };
}
