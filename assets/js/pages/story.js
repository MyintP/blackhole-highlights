import { $, initChrome } from "../app.js";

const id = new URLSearchParams(location.search).get("id");
if (id) {
  const article = [...document.querySelectorAll("[data-desk-id]")].find(a => a.dataset.deskId === id);
  if (article) location.replace(article.href);
  else $("missing-story").hidden = false;
}
initChrome();
