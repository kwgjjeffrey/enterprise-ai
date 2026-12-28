import { Workbook } from "@/screens";
import { Link, useParams } from "react-router-dom";
import { DocumentLibrary } from "../docs/Library";
import { workbookPage } from "./schema";
import "./sheets.css";

export function Sheets({ userId }: { userId?: string }) {
  const { id } = useParams();
  if (!userId) return <div className="sheet-empty">Sign in to open Docs.</div>;
  if (id && !new RegExp(workbookPage.views.main.params.properties.id.pattern!).test(id))
    return (
      <div role="alert" className="sheet-empty">
        Invalid spreadsheet link.
        <Link className="underline" to="/docs">
          All documents
        </Link>
      </div>
    );
  return (
    <DocumentLibrary
      key={id ?? "library"}
      userId={userId}
      legacy
      active={id ? { id, kind: "spreadsheet" } : undefined}
    >
      {id && <Workbook key={id + userId} id={id} userId={userId} />}
    </DocumentLibrary>
  );
}
