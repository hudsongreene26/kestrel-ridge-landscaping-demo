// Image registry. Every photo is an AI-generated sample from the brief's imagery table (see PLACEHOLDERS.md).
// Originals: brief folder design/exports/images/, copied here unchanged. Astro builds AVIF/WebP/JPEG sizes from them.
// Alt text describes what is visible in each file (checked by eye, Prompt 02) and never calls it a real project.
import winter from "../assets/images/kestrel-winter.jpg";
import spring from "../assets/images/kestrel-spring.jpg";
import summer from "../assets/images/kestrel-summer.jpg"; // hero season set since Prompt 03
import fall from "../assets/images/kestrel-fall.jpg";
import driveway from "../assets/images/kestrel-driveway.jpg";
import patio from "../assets/images/kestrel-patio.jpg";
import tools from "../assets/images/kestrel-tools.jpg";
import lawn from "../assets/images/kestrel-lawn.jpg";   // Prompt 04b
import wall from "../assets/images/kestrel-wall.jpg";   // Prompt 04b

const SAMPLE_LABEL = "Sample image (AI-generated)";
const SOURCE = "Figma AI, gemini-3.1-flash-lite-image";
const TERMS = "Open item H: verify commercial-use terms";

export const images = {
  heroWinter: {
    file: winter,
    figmaNode: "2:51",
    exportName: "kestrel-winter.jpg",
    alt: "Sample image: a shoveled stone walkway through fresh snow, leading to a navy two-story house with a covered porch",
    role: "Hero (default season); gallery tile Winter · Walkway and steps",
  },
  heroSpring: {
    file: spring,
    figmaNode: "2:52",
    exportName: "kestrel-spring.jpg",
    alt: "Sample image: a brick ranch house in spring with a flowering pink tree, a green lawn and a curved paver path",
    role: "Gallery tile Spring · Mulch and planting; hero season set (Spring)",
  },
  heroSummer: {
    file: summer,
    figmaNode: "2:53",
    exportName: "kestrel-summer.jpg",
    alt: "Sample image: a craftsman house in summer with a striped lawn and a stone retaining wall planted with flowers",
    role: "Hero season set (Summer)",
  },
  heroFall: {
    file: fall,
    figmaNode: "2:54",
    exportName: "kestrel-fall.jpg",
    alt: "Sample image: a white farmhouse in fall with a red maple, raked leaf piles and a rake on the lawn",
    role: "Gallery tile Fall · Cleanup and beds; hero season set (Fall)",
  },
  driveway: {
    file: driveway,
    figmaNode: "6:198",
    exportName: "kestrel-driveway.jpg",
    alt: "Sample image: a plowed asphalt driveway between snowbanks, leading to a gray house with a two-car garage",
    role: "Gallery tile Winter · Driveway plowing",
  },
  patio: {
    file: patio,
    figmaNode: "6:199",
    exportName: "kestrel-patio.jpg",
    alt: "Sample image: a round stone patio with a fire pit and a low stone seat wall, edged by grasses and trees",
    role: "Gallery tile Summer · Patio and fire pit",
  },
  tools: {
    file: tools,
    figmaNode: "6:200",
    exportName: "kestrel-tools.jpg",
    alt: "Sample image: two snow shovels, work gloves and a bag of salt on a snowy truck tailgate outside an open garage",
    role: "About",
  },
  lawn: {
    file: lawn,
    figmaNode: "26:95",
    exportName: "kestrel-lawn.jpg",
    alt: "Sample image: a mown lawn with light and dark stripes beside a curved concrete walk, an edged bed of hostas and daylilies, and a tan split-level house behind",
    role: "Gallery tile Summer · Striped lawn and edged walk (lawn care)",
  },
  wall: {
    file: wall,
    figmaNode: "26:96",
    exportName: "kestrel-wall.jpg",
    alt: "Sample image: a two-tier retaining wall of gray blocks with stone steps up the middle and planted beds on each tier, a gravel strip at its base, and a brick ranch house behind with trees turning orange",
    role: "Gallery tile Fall · Two-tier block wall with steps (retaining walls)",
  },
};

for (const img of Object.values(images)) {
  Object.assign(img, { label: SAMPLE_LABEL, source: SOURCE, terms: TERMS });
}

export default images;
