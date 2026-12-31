import { hostPathName } from '../../../../packages/files/index.ts';
const extensions: Record<string, string> = {
  ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
  js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  json: "json", jsonc: "json", css: "css", scss: "scss", less: "less", html: "html", htm: "html",
  md: "markdown", markdown: "markdown", py: "python", rs: "rust", go: "go", sh: "shell", bash: "shell",
  zsh: "shell", yml: "yaml", yaml: "yaml", toml: "ini", ini: "ini", xml: "xml", svg: "xml",
  c: "c", h: "c", cpp: "cpp", hpp: "cpp", cc: "cpp", java: "java", cs: "csharp", rb: "ruby",
  php: "php", sql: "sql", swift: "swift", kt: "kotlin", lua: "lua", r: "r", dockerfile: "dockerfile",
};
export function languageForPath(path: string): string {
  const name = hostPathName(path).toLowerCase();
  if (name === "dockerfile" || name.startsWith("dockerfile.")) return "dockerfile";
  if ([".bashrc", ".bash_profile", ".zshrc", ".profile"].includes(name)) return "shell";
  if (name === ".env" || name.startsWith(".env.")) return "ini";
  return extensions[name.split(".").at(-1)!] ?? "plaintext";
}
/** Keep the filename extension at the end: Monaco workers infer TSX/JSX from the URI. */
export function modelPath(path: string, scope: string): string {
  return `/${encodeURIComponent(scope)}${path.startsWith("/") ? "" : "/"}${path}`;
}
