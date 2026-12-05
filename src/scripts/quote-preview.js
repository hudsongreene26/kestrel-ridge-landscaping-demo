// Demo email preview panel (Prompt 07; Figma 28:142 desktop, 28:182 phone). Loaded with the form module
// (src/scripts/quote.js imports it), so neither this code nor its CSS is on the first screen.
// Every node is built with createElement + textContent: response data is never parsed as HTML.
import "../styles/quote-preview.css";
import { preview as COPY } from "../data/quote-preview.js";

const make = (tag, className, text) => {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = String(text);
  return n;
};
const isMsg = (m) => m && typeof m === "object" && Array.isArray(m.lines);

function card(eyebrow, msg, id) {
  const c = make("article", "qpreview__card");
  c.setAttribute("aria-labelledby", id);
  const e = make("p", "qpreview__card-eyebrow", eyebrow);
  e.id = id;
  const headers = make("div", "qpreview__headers");
  headers.append(
    make("p", "qpreview__hdr", COPY.from + (msg.from ?? "")),
    make("p", "qpreview__hdr", COPY.to + (msg.to ?? "")),
    make("p", "qpreview__hdr qpreview__hdr--subject", COPY.subject + (msg.subject ?? "")),
  );
  const rule = make("div", "qpreview__rule");
  rule.setAttribute("aria-hidden", "true");
  const body = make("div", "qpreview__body");
  body.append(...msg.lines.map((l) => make("p", "qpreview__line", l)));
  c.append(e, headers, rule, body);
  return c;
}

/**
 * Render the panel into the slot (replacing any earlier one). Returns false when the preview is not usable.
 * @param {HTMLElement} slot @param {{ owner: object, customer: object }} data
 */
export function renderPreview(slot, data) {
  clearPreview(slot);
  if (!slot || !isMsg(data?.owner) || !isMsg(data?.customer)) return false;
  const panel = make("section", "qpreview");
  panel.setAttribute("aria-labelledby", "qpreview-title");
  panel.dataset.qPreview = "";
  panel.tabIndex = 0;   // one Tab stop after the card's buttons, so keyboard users reach the panel (it holds no controls)
  const header = make("div", "qpreview__header");
  const title = make("h3", "qpreview__title", COPY.heading);
  title.id = "qpreview-title";
  header.append(make("p", "qpreview__eyebrow", COPY.eyebrow), title, make("p", "qpreview__intro", COPY.intro));
  const cards = make("div", "qpreview__cards");
  cards.append(card(COPY.owner, data.owner, "qpreview-owner"), card(COPY.customer, data.customer, "qpreview-customer"));
  panel.append(header, cards);
  slot.append(panel);
  slot.hidden = false;
  return true;
}

/** Remove the panel ("Start over"). */
export function clearPreview(slot) {
  if (!slot) return;
  slot.replaceChildren();
  slot.hidden = true;
}
