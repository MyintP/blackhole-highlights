import * as L from "../lib.js";
import * as A from "../app.js";
const { $ } = A, { esc } = L;

A.initChrome();
A.runPage($("page-error"), async () => {
  const site = await A.loadJSON("site");
  const rows = Object.entries(site.sources || {}).sort(([a], [b]) => a.localeCompare(b));
  $("src-status").innerHTML = `<table><thead><tr><th scope="col">Feed</th><th scope="col">Last result</th><th scope="col">Checked (PT)</th></tr></thead><tbody>${rows.map(([k, s]) =>
    `<tr><td>${esc(k)}</td><td>${s.ok ? '<span class="is-win">OK</span>' : '<span class="is-loss">Failed</span> <small>(earlier data where available)</small>'}</td><td>${s.at ? `<time datetime="${esc(s.at)}">${esc(L.dateTime(s.at))}</time>` : "Unknown"}</td></tr>`).join("")}</tbody></table>
    <p class="note">Latest published check <span data-checked>${esc(L.dateTime(site.checked || site.updated))}</span>.</p>`;
  A.dataNotice(site); // after render so it can fill the data-checked span above
});
