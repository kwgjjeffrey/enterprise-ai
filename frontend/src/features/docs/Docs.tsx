import { DocumentScreen } from "@/screens";
import { useParams } from "react-router-dom";
import { DocumentLibrary } from "./Library";
import "./docs.css";

export function Docs({ userId }: { userId?: string }) {
  const { id } = useParams();
  if (!userId) return <p className="docs-empty">Sign in to open Docs.</p>;
  return (
    <DocumentLibrary
      key={id ?? "library"}
      userId={userId}
      active={id && id.length ? { id, kind: "document" } : undefined}
    >
      {id && <DocumentScreen key={userId + "/" + id} id={id} userId={userId} />}
    </DocumentLibrary>
  );
}
