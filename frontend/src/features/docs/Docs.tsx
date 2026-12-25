import { DocumentScreen } from "@/screens";
import { useParams } from "react-router-dom";
import { DocumentLibrary } from "./Library";
import "./docs.css";

export function Docs({ userId }: { userId?: string }) {
  const { id } = useParams();
  if (!userId) return <p className="docs-empty">Sign in to open Docs.</p>;
  if (!id) return <DocumentLibrary userId={userId} />;
  return <DocumentScreen key={userId + "/" + id} id={id} userId={userId} />;
}
