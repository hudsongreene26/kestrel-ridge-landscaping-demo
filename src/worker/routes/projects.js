// GET /api/projects: STUB (Prompt 01). Still 501 after the gallery prompt (Prompt 04 kept it out of scope): the
// gallery is static (src/data/projects.json) and filters, empty and loading states run in the browser
// (src/scripts/gallery.js). This route stays for a later owner-managed project list.
import { notImplemented } from "../lib/respond.js";

/** @param {Request} request @param {Record<string, any>} env */
export async function handleProjects(request, env) {
  return notImplemented("GET /api/projects", "a later prompt (owner-managed projects)");
}
