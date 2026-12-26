import { readFileSync } from "node:fs";

// Keep high fan-out imports together. In particular, one tiny module per
// shared icon causes many round trips on the HTTP/1.1 production origin.
// Static dependencies of the login screen take priority over the shell.
// Libraries specific to an editor stay behind their own dynamic imports.
export const screenChunks = {
  includeDependenciesRecursively: false,
  groups: [
    // Large dependencies must not inherit a new URL from the build revision
    // or the dynamic import map of every other product in the application.
    { name: "react", test: /\/node_modules\/(?:react|react-dom|scheduler)\//, priority: 70 },
    { name: "router", test: /\/node_modules\/react-router(?:-dom)?\//, priority: 69 },
    { name: "tracing", test: /\/node_modules\/@opentelemetry\//, priority: 68, includeDependenciesRecursively: true },
    { name: "validation", test: /\/node_modules\/ajv\//, priority: 67, includeDependenciesRecursively: true },
    { name: "prosemirror", test: /\/node_modules\/(?:prosemirror-(?:model|state|view|transform|commands|history|keymap|inputrules)|orderedmap|rope-sequence|w3c-keyname)\//, priority: 66 },
    { name: "collaboration", test: /\/node_modules\/(?:yjs|lib0|y-protocols)\//, priority: 65 },
    // Keep shared UI libraries, calendars and the rich-text engine independent
    // of the route import map. A deployment must not invalidate these files.
    { name: "primitives", test: /\/node_modules\/(?:@floating-ui\/|@base-ui\/(?:utils|react\/button)\/|use-sync-external-store\/)/, priority: 64, includeDependenciesRecursively: true },
    { name: "editor-collab", test: /\/node_modules\/(?:@tiptap\/y-tiptap\/|prosemirror-tables\/)/, priority: 64 },
    { name: "editor", test: /\/node_modules\/(?:@tiptap\/|prosemirror-[^/]+\/|linkifyjs\/|fast-equals\/)/, priority: 63, includeDependenciesRecursively: true },
    { name: "field-vendors", test: /\/node_modules\/(?:react-day-picker\/|date-fns\/|@date-fns\/|@radix-ui\/|react-remove-scroll[^/]*\/|tailwind-merge\/)/, priority: 60, includeDependenciesRecursively: true },
    { name: "foundation", test: /\/node_modules\/@base-ui\/react\/(?:menu|dialog|avatar|popover)\//, priority: 49, includeDependenciesRecursively: true },
    { name: "bootstrap", test: /\/src\/main\.tsx$/, priority: 50, includeDependenciesRecursively: true },
    { name: "Workspace", test: /\/src\/Workspace\.tsx$/, priority: 40, includeDependenciesRecursively: true },
    { name: "icons", test: /\/node_modules\/lucide-react\/dist\/esm\/icons\//, priority: 25, minShareCount: 2 },
    {
      name: "forms",
      test: /\/src\/(?:features\/workspace\/PersonAvatar|lib\/pages\/(?:use-form|use-binding)|components\/(?:semantic-control|omni\/navigation|ui\/(?:input|textarea)))\./,
      priority: 15,
      includeDependenciesRecursively: true,
    },
  ],
};

// Check emitted imports, including shared chunks. The catalog of data contracts
// is common to every Page. Screen implementations should remain independent.
export function checkScreenChunks() {
  return {
    name: "enterprise-screen-boundaries",
    apply: "build",
    // Expand release-specific imports only in an authenticated Docs
    // response. The browser can transfer the shell, styles and editor
    // concurrently without executing product code before AuthGate.
    transformIndexHtml: {
      order: "post",
      handler(html, { bundle }) {
        const chunks = Object.values(bundle).filter((item) => item.type === "chunk");
        const seen = new Set();
        const links = (name) => {
          const entry = chunks.find((chunk) => chunk.moduleIds.some((id) => id.endsWith(name)));
          if (!entry) throw new Error("Missing preload entry " + name);
          const files = [];
          function collect(chunk) {
            if (seen.has(chunk.fileName)) return;
            seen.add(chunk.fileName);
            files.push(chunk.fileName);
            for (const css of chunk.viteMetadata?.importedCss ?? []) {
              if (!seen.has(css)) files.push(css);
              seen.add(css);
            }
            for (const dependency of chunk.imports) collect(bundle[dependency]);
          }
          collect(entry);
          return files.map((path) =>
            '<link rel="' + (path.endsWith(".css") ? "stylesheet" : "modulepreload") + '" crossorigin href="/' + path + '">'
          ).join("");
        };
        links("/src/main.tsx"); // Already in the static entry.
        const list = links("/src/Workspace.tsx") + links("/src/features/docs/Docs.tsx");
        const editor = links("/src/features/docs/Document.tsx");
        const style = readFileSync(new URL("../src/features/docs/opening.css", import.meta.url), "utf8")
          .replace(/\/\*.*?\*\//gs, "").replace(/\s+/g, " ");
        if (style.includes("-->") || /<\/style/i.test(style)) throw new Error("Invalid opening CSS");
        return html.replace("</head>", "<!--docs-preload:<style>" + style + "</style>" + list +
          "--><!--editor-preload:" + editor + "--></head>");
      },
    },
    generateBundle(_, bundle) {
      const chunks = Object.values(bundle).filter((output) => output.type === "chunk");
      const closure = (file) => {
        const entry = chunks.find((c) => c.moduleIds.some((id) => id.endsWith(file)));
        if (!entry) this.error("Missing built screen " + file);
        const seen = new Set();
        function visit(c) {
          if (!c || seen.has(c)) return;
          seen.add(c);
          for (const path of c.imports) visit(bundle[path]);
        }
        visit(entry);
        return new Set([...seen].flatMap((c) => c.moduleIds));
      };
      const boot = closure("/src/main.tsx");
      const shell = closure("/src/Workspace.tsx");
      const apps = ["messages/Messages", "docs/Docs", "sheets/Sheets", "calendar/Calendar", "people/People"];
      for (const id of boot) {
        if (id.endsWith("/src/Workspace.tsx") || /\/src\/features\/(?!auth\/).+\.[jt]sx$/.test(id))
          this.error("Sign-in imports a product screen " + id);
      }
      for (const app of apps) {
        const modules = closure("/src/features/" + app + ".tsx");
        for (const id of [...shell, ...modules]) {
          if (/\/src\/features\/(?:activity|application|job|lead|settings|talent|tasks)\/.+\.[jt]sx$/.test(id))
            this.error(app + " imports recruiting UI " + id);
          if (apps.some((other) => other !== app && id.endsWith("/src/features/" + other + ".tsx")))
            this.error(app + " loads an unrelated application " + id);
        }
      }
    },
  };
}
