// Mermaid diagrams in replies, drawn as pictures by merman-cli: a Mermaid
// renderer without a browser that follows Mermaid's own layout and themes.

// Where merman-cli is: on PATH, or where cargo and pip put programs.
export const FIND_MERMAN = 'command -v merman-cli || for d in "$HOME/.cargo/bin" "$HOME/.local/bin"; do [ -x "$d/merman-cli" ] && echo "$d/merman-cli" && break; done';
// Without it, how long until it is looked for again, so a later install shows
// diagrams without restarting Herdr.
export const MERMAN_RETRY = 30000;

// Mermaid's own theme for the chat's light or dark look. The picture has no
// background of its own, so a label on a line is backed by the chat's.
export const mermaidConfig = (dark, background) =>
  JSON.stringify({ theme: dark ? "dark" : "default", themeVariables: { edgeLabelBackground: background } });

// How merman-cli draws it as close to Mermaid as an image can be: labels made
// for an image renderer (resvg, which Herdr's images use) instead of a web
// page, text turned into shapes, measured and drawn in Recursive Sans Linear,
// the font Mermaid 12 embeds, and other scripts from the system's fonts, on
// the chat's own background.
export const mermaidArgs = (input, config, fonts) => [
  "render", input, "--config-file", config, "--svg-pipeline", "resvg-safe", "--svg-outlines",
  "--font-system", "on", "--font-file", `${fonts}/RecursiveSansLnrSt-Regular.ttf`, "--font-file", `${fonts}/RecursiveSansLnrSt-Bold.ttf`,
  "--font-family", '"Recursive Sans Linear Static", arial, sans-serif', "--background", "transparent", "--quiet", "--output", "-",
];

export const isMermaid = (lang) => String(lang ?? "").toLowerCase() === "mermaid";

// The SVG with its root sized in pixels from its viewBox, as an image needs,
// and that size. Null when it isn't an SVG with a viewBox.
export function sizedSvg(svg) {
  const root = /<svg\b[^>]*>/.exec(svg)?.[0];
  const box = root && /\bviewBox="\s*([-\d.e]+)[\s,]+([-\d.e]+)[\s,]+([\d.e]+)[\s,]+([\d.e]+)\s*"/.exec(root);
  if (!box) return null;
  const w = Math.ceil(Number(box[3])), h = Math.ceil(Number(box[4]));
  if (!(w > 0 && h > 0)) return null;
  const sized = root
    .replace(/\s(width|height)="[^"]*"/g, "")
    .replace(/\sstyle="[^"]*"/, "")
    .replace(/^<svg\b/, `<svg width="${w}" height="${h}"`);
  return { svg: svg.replace(root, sized), w, h };
}
