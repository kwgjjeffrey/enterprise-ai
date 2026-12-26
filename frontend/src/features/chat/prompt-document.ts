import type { JSONContent } from "@tiptap/core";
import { assetObject, literal, type PositionedObject, type SemanticObject } from "./semantic-objects";

export type PromptProjection = { text: string; fields: PositionedObject[]; document: JSONContent };

/** The editor owns object provenance. Only typed, in-memory nodes can become UserInput mentions. */
export function projectPrompt(document: JSONContent): PromptProjection {
  let text = "";
  const fields: PositionedObject[] = [];
  function visit(node: JSONContent) {
    if (node.type === "text") {
      text += node.text ?? "";
      return;
    }
    if (node.type === "hardBreak") {
      text += "\n";
      return;
    }
    if (node.type === "promptField") {
      const attrs = node.attrs ?? {};
      const object: SemanticObject | undefined =
        attrs.kind === "object"
          ? attrs.object
          : attrs.kind === "semantic"
            ? assetObject({ type: "asset", asset_path: attrs.value, display_name: attrs.label })
            : undefined;
      if (object) {
        fields.push({ offset: text.length, object });
        text += literal(object);
      } else text += String(attrs.value ?? "");
      return;
    }
    node.content?.forEach((child, index) => {
      if (index && node.type === "doc") text += "\n";
      visit(child);
    });
  }
  visit(document);
  return { text, fields, document };
}
export function promptText(document: JSONContent) {
  return projectPrompt(document).text;
}
