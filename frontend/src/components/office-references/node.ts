import { Node } from "@tiptap/core";
import type { Node as ProseNode } from "@tiptap/pm/model";

export function leafText(node: ProseNode) {
  if (node.type.name === "officeReference") return "@" + node.attrs.label;
  return node.type.name === "hardBreak" ? "\n" : "";
}

// An atomic inline node in both editors. Plain text and pasted HTML cannot
// mint references. The clipboard's text/plain projection retains the label.
export const OfficeReference = Node.create({
  name: "officeReference",
  inline: true,
  group: "inline",
  atom: true,
  selectable: false,
  draggable: false,
  addAttributes: () => ({
    path: { default: null, rendered: false },
    label: { default: null, rendered: false },
  }),
  parseHTML: () => [],
  renderText: ({ node }) => leafText(node),
  extendNodeSchema: (extension) => (extension.name === "officeReference" ? { leafText } : {}),
  renderHTML: ({ node }) => [
    "span",
    {
      class: "office-ref",
      "data-office-ref": node.attrs.path,
      role: "button",
      tabindex: "0",
      contenteditable: "false",
      dir: "auto",
    },
    leafText(node),
  ],
});
