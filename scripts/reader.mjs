import { build } from "esbuild";
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
const target = process.argv.includes("--dev") ? "public/reader" : "dist/reader";
await mkdir(target, { recursive: true });
const options = {
  bundle: true,
  minify: true,
  target: "es2022",
  platform: "browser",
  write: false,
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
};
const worker = (await build({ ...options, entryPoints: ["src/reader/worker.ts"] })).outputFiles[0].text;
const frame = (assets) =>
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="dark"><title>Casefile · Chat reader</title>' +
  assets +
  '</head><body style="margin:0"><div id="reader"></div>';
const local = {
  name: "reader-only",
  setup(b) {
    b.onResolve({ filter: /^\.\.\/cloud\/client$/ }, () => ({
      path: path.resolve("src/reader/local-client.ts"),
    }));
  },
};
for (const offline of [false, true]) {
  const result = await build({
    ...options,
    entryPoints: ["src/reader/main.tsx"],
    plugins: [local],
    outfile: "reader.js",
    loader: { ".woff2": "dataurl" },
    define: { ...options.define, OFFLINE_WORKER: JSON.stringify(offline ? worker : "") },
  });
  const get = (suffix) => result.outputFiles.find((f) => f.path.endsWith(suffix)).text;
  const code = get(".js"),
    css = get(".css");
  if (/supabase\.co|SUPABASE_ANON|\/auth\/v1|\/rest\/v1|\bfetch\(/.test(code + worker))
    throw Error("Unexpected network dependency in local reader");
  if (offline) {
    const policy =
      "default-src 'none'; connect-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; worker-src blob:; font-src data:; img-src data:; base-uri 'none'; form-action 'none'";
    const head = frame(
      '<meta http-equiv="Content-Security-Policy" content="' + policy + '"><style>' + css + "</style>",
    );
    const html = head + "<script>" + code.replace(/<\/script/gi, "<\\/script") + "</script></body></html>";
    await writeFile(target + "/Casefile-Reader.html", html);
  } else {
    await writeFile(
      target + "/index.html",
      frame(
        `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'none'; style-src 'self' 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'"><link href="./reader.css" rel="stylesheet">`,
      ) + '<script src="./reader.js"></script></body></html>',
    );
    for (const [file, body] of Object.entries({
      "read-worker.js": worker,
      "reader.js": code,
      "reader.css": css,
    }))
      await writeFile(target + "/" + file, body);
  }
}
