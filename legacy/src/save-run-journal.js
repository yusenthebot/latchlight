const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, ch => entities[ch]);

export function runJournalHTML(pages, english = false) {
  const title = english ? "Campaign action record" : "战役行动记录";
  const game = english ? "Latchlight" : "Latchlight";
  const sections = pages.map(page => {
    const table = page.rows.length ? `<table><caption>${english ? "Squad actions" : "小队行动"}</caption><thead><tr>${
      page.headers.map(item => `<th scope="col">${escapeHTML(item)}</th>`).join("")
    }</tr></thead><tbody>${page.rows.map(row => `<tr>${row.map((item, i) =>
      i ? `<td>${escapeHTML(item)}</td>` : `<th scope="row">${escapeHTML(item)}</th>`).join("")}</tr>`).join("")}</tbody></table>` : "";
    const events = page.events.length ? `<h3>${english ? "Field notes" : "现场记录"}</h3><ul>${
      page.events.map(item => `<li>${escapeHTML(item)}</li>`).join("")
    }</ul>` : "";
    return `<section><h2>${escapeHTML(page.title)}</h2>${
      [page.outcome, page.elapsed].filter(Boolean).map(item => `<p class="meta">${escapeHTML(item)}</p>`).join("")
    }${table}${events}${page.note ? `<p class="note">${escapeHTML(page.note)}</p>` : ""}</section>`;
  });
  return `<!doctype html><html lang="${english ? "en" : "zh-CN"}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${game} · ${title}</title>
<style>*{box-sizing:border-box}html{background:#eeede6;color:#222820;font:16px/1.55 system-ui,sans-serif}body{max-width:48rem;margin:0 auto;padding:clamp(1rem,5vw,3rem)}header{border-bottom:3px solid}header p{margin:0;font-weight:650}h1{font-size:clamp(1.65rem,5vw,2.6rem);margin:.2em 0 .5em}h2{margin:0;font-size:1.4rem}h3,caption{font-size:1rem;font-weight:650;text-align:start}section{padding:1.6rem 0;border-bottom:1px solid #969b91;overflow-wrap:anywhere}.meta{display:inline-block;margin:.35rem 1rem .65rem 0}table{border-collapse:collapse;width:100%;margin:.6rem 0 1rem}caption{margin-bottom:.35rem}th,td{text-align:start;padding:.5em .35em;border-bottom:1px solid #acb0a8}thead{background:#dde1d7}ul{padding-inline-start:1.4em}li{margin:.3em 0}.note{color:#485144}@media print{html{background:white}body{max-width:none;padding:0}section{break-inside:avoid}}</style></head>
<body><header><p>${game}</p><h1>${title}</h1></header><main>${sections.join("")}</main></body></html>`;
}

export function saveRunJournal(pages, english = false) {
  if (!pages.length) return;
  const url = URL.createObjectURL(new Blob([runJournalHTML(pages, english)], { type: "text/html;charset=utf-8" }));
  const anchor = document.createElement("a");
  try {
    anchor.href = url;
    anchor.download = english ? "Latchlight - Action record.html" : "Latchlight-行动记录.html";
    document.body.append(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
