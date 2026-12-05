// Demo email preview copy (Prompt 07; Figma Modules 28:142 desktop, 28:182 phone). Its own file so the form module
// can import it without the rest of the site copy. The emails themselves are composed by src/worker/lib/messages.js;
// only the panel's own words and the ?demo=success sample lead live here.

/** Success card line, shown only when the response carries a demo preview. */
export const demoNote = "Demo: no email was sent. The emails it would send are shown below.";

export const preview = {
  eyebrow: "DEMO PREVIEW",
  heading: "What the owner and the customer would receive",
  intro: "In demo mode these emails are shown here and never sent. In live mode the owner email goes to the business and the customer email goes to the person who filled in the form.",
  owner: "OWNER NOTIFICATION",
  customer: "CUSTOMER ACKNOWLEDGMENT",
  from: "From: ",
  to: "To: ",
  subject: "Subject: ",
};

/** Fixed sample lead for the ?demo=success preview (the Figma 28:142 sample). Composed by the same functions. */
export const previewSample = {
  reference: "KR-1042", season: "winter", services: ["seasonal-contract"], size: "About 60 feet", town: "Lakeview",
  notes: "Long gravel driveway, two steps to the porch.", name: "Jordan Lee", email: "jordan@example.com", phone: "",
  contactMethod: "email", photoCount: 1,
};
