import { address, type InitialTab, type Style, type Template } from "./model";

export const templateTitles: Record<Template, string> = {
  blank: "Blank spreadsheet",
  budget: "Team budget",
  tracker: "Project tracker",
  pipeline: "Hiring plan",
};
export function templateData(template: Template): InitialTab[] | undefined {
  if (template === "blank") return undefined;
  const budget = template === "budget";
  const tracker = template === "tracker";
  const rows = budget
    ? [
        ["Category", "Planned", "Actual", "Remaining", "Used"],
        ["Software", "2400", "1690", "=B2-C2", "=IFERROR(C2/B2,0)"],
        ["Events", "4200", "3800", "=B3-C3", "=IFERROR(C3/B3,0)"],
        ["Travel", "3200", "1480", "=B4-C4", "=IFERROR(C4/B4,0)"],
        ["Training", "1500", "820", "=B5-C5", "=IFERROR(C5/B5,0)"],
        ["Total", "=SUM(B2:B5)", "=SUM(C2:C5)", "=B6-C6", "=IFERROR(C6/B6,0)"],
      ]
    : tracker
      ? [
          ["Project", "Owner", "Status", "Complete", "Next step"],
          ["Research", "", "Done", "100%", "Share findings"],
          ["Design", "", "In progress", "60%", "Review concepts"],
          ["Development", "", "Planned", "0%", "Confirm scope"],
          ["Launch", "", "Planned", "0%", "Plan milestones"],
          ["Overall", "", '=COUNTIF(C2:C5,"Done")&" done"', "=AVERAGE(D2:D5)", ""],
        ]
      : [
          ["Department", "Open roles", "In review", "Interviews", "Offers", "Hired", "Remaining"],
          ["Engineering", "6", "12", "8", "3", "2", "=MAX(0,B2-F2)"],
          ["Design", "2", "10", "7", "2", "1", "=MAX(0,B3-F3)"],
          ["Operations", "3", "7", "4", "1", "1", "=MAX(0,B4-F4)"],
          ["Total", "=SUM(B2:B4)", "=SUM(C2:C4)", "=SUM(D2:D4)", "=SUM(E2:E4)", "=SUM(F2:F4)", "=SUM(G2:G4)"],
        ];
  return [
    {
      name: templateTitles[template],
      cells: rows.flatMap((row, i) =>
        row.map((input, j) => {
          const style: Style = {};
          if (i === 0)
            Object.assign(style, {
              bold: true,
              fill: budget ? "#236442" : tracker ? "#32578B" : "#805238",
              color: "#FFFFFF",
            });
          if (i === rows.length - 1)
            Object.assign(style, { bold: true, fill: budget ? "#E3F3EA" : tracker ? "#E7EFFA" : "#FFF0E3" });
          if (budget && i > 0 && j > 0) style.format = j === 4 ? "percent" : "currency";
          if (tracker && i > 0 && j === 3) style.format = "percent";
          if (tracker && i > 0 && i < rows.length - 1 && j === 2)
            style.fill = i === 1 ? "#E0F5E7" : i === 2 ? "#FFF1C7" : "#EBEFF5";
          return { address: address(i + 1, j + 1), input, style };
        }),
      ),
    },
  ];
}
