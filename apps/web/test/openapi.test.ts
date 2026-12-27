import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const root = new URL("../../../", import.meta.url);
const methods = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "options",
  "head",
  "trace",
]);
const requiredOperations = [
  ["/api/schedules", "get"],
  ["/api/schedules", "post"],
  ["/api/schedules/{id}", "get"],
  ["/api/schedules/{id}", "patch"],
  ["/api/schedules/{id}", "delete"],
  ["/api/schedules/{id}/pause", "post"],
  ["/api/schedules/{id}/resume", "post"],
  ["/api/schedules/{id}/history", "get"],
  ["/api/schedules/pause-all", "post"],
  ["/api/schedules/test", "post"],
] as const;

// The spec is the public contract for /api/schedules only. Every other route is
// listed here with the reason it stays out, so that a new route has to be either
// documented or added to this list on purpose.
const outsideSpec: Record<string, string> = {
  "/api/account":
    "Account deletion form on the settings page: takes a form post and answers with a redirect.",
  "/api/events":
    "First-party analytics beacon for our own pages. Its events change with the UI and are no contract.",
  "/api/gmail/*":
    "Browser steps of the Gmail OAuth grant (connect, callback, disconnect): redirects, not JSON.",
  "/auth/*":
    "Browser steps of Google sign-in and the session cookie: redirects, not JSON.",
};

interface Operation {
  responses: Record<string, unknown>;
}
interface OpenApiDocument {
  openapi: string;
  info: { title: string; version: string; description: string };
  paths: Record<string, Record<string, unknown>>;
  components: {
    schemas: Record<
      string,
      { properties?: Record<string, unknown>; anyOf?: { required: string[] }[] }
    >;
  };
}

function document(): OpenApiDocument {
  // JSON syntax is valid YAML. Requiring this subset lets every client load the
  // OpenAPI document without adding a YAML parser dependency to the tests.
  return JSON.parse(readFileSync(new URL("docs/openapi.yaml", root), "utf8"));
}

/** Every route handler under apps/web/app, keyed by its OpenAPI-style path. */
function routeFiles(): { path: string; url: URL }[] {
  const app = new URL("apps/web/app/", root);
  return readdirSync(app, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith("/route.ts"))
    .sort()
    .map((file) => ({
      path: `/${file.slice(0, -"/route.ts".length)}`.replace(
        /\[([^\]]+)\]/g,
        "{$1}",
      ),
      url: new URL(file, app),
    }));
}

function isScheduleRoute(path: string): boolean {
  return path === "/api/schedules" || path.startsWith("/api/schedules/");
}

function exportedNames(source: string, filename: string) {
  const file = ts.createSourceFile(
    filename,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const names = new Set<string>();
  for (const statement of file.statements) {
    if (ts.isExportDeclaration(statement)) {
      if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) {
          if (!statement.isTypeOnly && !element.isTypeOnly)
            names.add(element.name.text);
        }
      }
      continue;
    }
    const exported =
      ts.canHaveModifiers(statement) &&
      ts
        .getModifiers(statement)
        ?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) continue;
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name &&
      statement.body
    ) {
      names.add(statement.name.text);
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer) {
          names.add(declaration.name.text);
        }
      }
    }
  }
  return names;
}

describe("root OpenAPI contract", () => {
  it("is a JSON-compatible YAML OpenAPI 3.1 document with API metadata", () => {
    const spec = document();
    expect(spec.openapi).toMatch(/^3\.1\.\d+$/);
    expect(spec.info.title).toEqual(expect.any(String));
    expect(spec.info.title.length).toBeGreaterThan(0);
    expect(spec.info.version).toEqual(expect.any(String));
    expect(spec.info.version.length).toBeGreaterThan(0);
    // Internal story IDs mean nothing to readers of the public API.
    expect(spec.info.description).not.toMatch(/\bUS-\d+/);
    expect(spec.paths).toEqual(expect.any(Object));
  });

  it.each(requiredOperations)("documents %s %s", (path, method) => {
    const operation = document().paths[path]?.[method] as Operation | undefined;
    expect(operation, `${method.toUpperCase()} ${path}`).toBeDefined();
    expect(operation?.responses).toEqual(expect.any(Object));
    expect(Object.keys(operation?.responses ?? {}).length).toBeGreaterThan(0);
  });

  it("accepts a patch that changes only the sending account, like every other SchedulePatch field", () => {
    const patch = document().components.schemas.SchedulePatch;
    const fields = Object.keys(patch.properties ?? {});
    expect(fields).toContain("gmail_connection_id");
    // The anyOf lists the single-field patches the route accepts. A field in
    // properties but missing here would be rejected on its own.
    const alternatives = (patch.anyOf ?? []).map((branch) => branch.required);
    expect(alternatives).toContainEqual(["gmail_connection_id"]);
    for (const field of fields) expect(alternatives).toContainEqual([field]);
    expect(alternatives.flat().sort()).toEqual([...fields].sort());
  });

  it("gives no patch field a default, because an omitted field is left unchanged", () => {
    const patch = document().components.schemas.SchedulePatch;
    const withDefault = Object.entries(patch.properties ?? {})
      .filter(([, schema]) => Object.hasOwn(schema as object, "default"))
      .map(([field]) => field);
    expect(withDefault).toEqual([]);
  });

  it("maps every documented HTTP operation to a route exporting its method", () => {
    let checked = 0;
    for (const [path, item] of Object.entries(document().paths)) {
      // Path-level parameters, descriptions and extensions are not operations.
      for (const method of Object.keys(item).filter((key) =>
        methods.has(key),
      )) {
        expect(path.startsWith("/")).toBe(true);
        const routePath = path.replace(/\{([^}]+)\}/g, "[$1]");
        const routeUrl = new URL(`apps/web/app${routePath}/route.ts`, root);
        const filename = fileURLToPath(routeUrl);
        const source = readFileSync(routeUrl, "utf8");
        expect(
          exportedNames(source, filename).has(method.toUpperCase()),
          `${method.toUpperCase()} ${path} must be exported by ${filename}`,
        ).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(requiredOperations.length);
  });

  it("documents every HTTP method the schedule routes export", () => {
    const { paths } = document();
    const undocumented: string[] = [];
    let checked = 0;
    for (const { path, url } of routeFiles()) {
      if (!isScheduleRoute(path)) continue;
      const names = exportedNames(
        readFileSync(url, "utf8"),
        fileURLToPath(url),
      );
      for (const method of methods) {
        if (!names.has(method.toUpperCase())) continue;
        checked++;
        if (!paths[path]?.[method])
          undocumented.push(`${method.toUpperCase()} ${path}`);
      }
    }
    expect(undocumented).toEqual([]);
    // Guards against the scan finding nothing and passing.
    expect(checked).toBeGreaterThanOrEqual(requiredOperations.length);
  });

  it("covers only the schedule routes and names every route left out", () => {
    expect(
      Object.keys(document().paths).filter((path) => !isScheduleRoute(path)),
    ).toEqual([]);
    const unlisted = routeFiles()
      .map(({ path }) => path)
      .filter((path) => !isScheduleRoute(path))
      .filter(
        (path) =>
          !Object.keys(outsideSpec).some((listed) =>
            listed.endsWith("/*")
              ? path.startsWith(listed.slice(0, -1))
              : path === listed,
          ),
      );
    expect(unlisted).toEqual([]);
  });
});
