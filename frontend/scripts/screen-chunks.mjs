// Keep high fan-out imports together. In particular, one tiny module per
// shared icon causes many round trips on the HTTP/1.1 production origin.
// Static dependencies of the login screen take priority over the shell.
// Libraries specific to an editor stay behind their own dynamic imports.
export const screenChunks = {
  includeDependenciesRecursively: false,
  groups: [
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
