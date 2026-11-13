/** Pure page declarations. Imported by React and the metadata compiler; no platform runtime. */
export type FieldSchema = {
  type: "string" | "integer" | "number" | "boolean" | "object" | "array" | readonly string[];
  description: string;
  enum?: readonly (string | number | null)[];
  default?: unknown;
  minLength?: number;
  pattern?: string;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  properties?: Readonly<Record<string, FieldSchema>>;
  items?: FieldSchema;
  required?: readonly string[];
  additionalProperties?: boolean;
  /** Rendering hints stay in the application and are removed from published semantics. */
  ui?: {
    label: string;
    widget?: "search" | "select" | "hidden" | "text" | "textarea" | "tags" | "pills" | "multi-choice" | "datetime" | "tabs" | "radio" | "month";
    placeholder?: string;
    labels?: Readonly<Record<string, string>>;
    options?: readonly { value: string | number; label: string }[];
    optionsFrom?: string;
    inputType?: "email" | "tel" | "date" | "time";
    addLabel?: string;
    removeLabel?: string;
    separator?: string;
    readOnlyWhen?: readonly string[];
  };
};
export type ObjectSchema = FieldSchema & { type: "object"; properties: Readonly<Record<string, FieldSchema>>; required: readonly string[]; additionalProperties: false };
export type PageView = {
  description: string;
  screen?: string;
  route?: string;
  aliases?: readonly string[];
  /** Fixed visible UI selection, such as a profile tab or an open editor. */
  navigation?: Readonly<Record<string, string>>;
  /** URL-backed fields. Other values are in-memory drafts, never URL credentials or storage. */
  query?: readonly string[];
  mode?: "form";
  actions?: Readonly<Record<string, { description: string; label: string; returns: ObjectSchema }>>;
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
  screen?: string;
  invocation: { kind: "page"; target: string; route: string; handler: string };
  views: Readonly<Record<string, PageView>>;
};

type Scalar<T> = T extends "string" ? string : T extends "integer" | "number" ? number : T extends "boolean" ? boolean : T extends "null" ? null : never;
export type Value<S> = FieldSchema extends S ? unknown : S extends { enum: readonly (infer E)[] } ? E
  : S extends { type: "object"; properties: infer P } ? { -readonly [K in keyof P]: Value<P[K]> }
  : S extends { type: "array"; items: infer I } ? Value<I>[]
  : S extends { type: readonly (infer T)[] } ? Scalar<T>
  : S extends { type: infer T } ? Scalar<T> : never;
export type Params<V extends PageView> = { -readonly [K in keyof V["params"]["properties"]]: Value<V["params"]["properties"][K]> };

/** Only schema keywords cross the service boundary; presentation hints do not. */
export function semanticSchema(schema: FieldSchema): Record<string, unknown> {
  const { ui: _ui, properties, items, ...node } = schema;
  return { ...node,
    ...(_ui?.optionsFrom ? {description: `${node.description} Available choices are returned in state.options.${_ui.optionsFrom}.`} : {}),
    ...(properties ? { properties: Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, semanticSchema(value)])) } : {}),
    ...(items ? { items: semanticSchema(items) } : {}),
  };
}

export function pageMetadata(page: PageSchema) {
  return {
    type: "page", display_name: page.display_name, description: page.description, default_view: page.default_view,
    views: Object.entries(page.views).map(([view, definition]) => ({
      view, description: definition.description, params: invocationParams(definition), returns: semanticSchema(definition.returns),
      ...(definition.actions ? { actions: Object.fromEntries(Object.entries(definition.actions).map(([name, action]) => [name, { description: action.description, returns: semanticSchema(action.returns) }])) } : {}),
    })),
    invocation: { ...page.invocation, views: Object.fromEntries(Object.entries(page.views).map(([name, view]) => [name, {
      route: view.route ?? page.invocation.route, navigation: view.navigation ?? {},
    }])) },
  };
}

export function invocationParams(view: PageView): Record<string, unknown> {
  const schema = semanticSchema(view.params);
  return { ...schema, properties: { ...(schema.properties as object), ...(view.actions ? {
    action: { type: "string", enum: Object.keys(view.actions), description: "Explicit page action. Omit to only fill fields or read the view. Saving performs the same operation as the visible submit button." },
  } : {}) } };
}
