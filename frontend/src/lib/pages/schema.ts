/** Pure page declarations. Imported by React and the metadata compiler; no platform runtime. */
export type FieldSchema = {
  type: "string" | "integer" | "number" | "boolean" | "object" | "array" | readonly string[];
  description: string;
  enum?: readonly (string | number | null)[];
  default?: string | number | boolean | null;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  properties?: Readonly<Record<string, FieldSchema>>;
  items?: FieldSchema;
  required?: readonly string[];
  additionalProperties?: false;
  /** Rendering hints stay in the application and are removed from published semantics. */
  ui?: {
    label: string;
    widget?: "search" | "select" | "hidden";
    placeholder?: string;
    labels?: Readonly<Record<string, string>>;
    options?: readonly { value: string | number; label: string }[];
    optionsFrom?: string;
  };
};
export type ObjectSchema = FieldSchema & { type: "object"; properties: Readonly<Record<string, FieldSchema>>; required: readonly string[]; additionalProperties: false };
export type PageView = {
  description: string;
  params: ObjectSchema;
  returns: ObjectSchema;
  /** A filter edit resets pagination; an explicit pagination edit does not. */
  resetOnChange?: readonly string[];
};
export type PageSchema = {
  asset_path: string;
  display_name: string;
  description: string;
  default_view: string;
  invocation: { kind: "page"; target: string; route: string; handler: string };
  views: Readonly<Record<string, PageView>>;
};

type Scalar<T> = T extends "string" ? string : T extends "integer" | "number" ? number : T extends "boolean" ? boolean : T extends "null" ? null : never;
type Value<S> = S extends { enum: readonly (infer E)[] } ? E
  : S extends { type: readonly (infer T)[] } ? Scalar<T>
  : S extends { type: infer T } ? Scalar<T> : never;
export type Params<V extends PageView> = { -readonly [K in keyof V["params"]["properties"]]: Value<V["params"]["properties"][K]> };

/** Only schema keywords cross the service boundary; presentation hints do not. */
export function semanticSchema(schema: FieldSchema): Record<string, unknown> {
  const { ui: _ui, properties, items, ...node } = schema;
  return { ...node,
    ...(properties ? { properties: Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, semanticSchema(value)])) } : {}),
    ...(items ? { items: semanticSchema(items) } : {}),
  };
}

export function pageMetadata(page: PageSchema) {
  return {
    type: "page", display_name: page.display_name, description: page.description, default_view: page.default_view,
    views: Object.entries(page.views).map(([view, definition]) => ({
      view, description: definition.description, params: semanticSchema(definition.params), returns: semanticSchema(definition.returns),
    })),
    invocation: page.invocation,
  };
}
