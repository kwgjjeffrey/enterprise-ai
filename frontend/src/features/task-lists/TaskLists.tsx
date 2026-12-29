import { TaskEditor } from "@/screens";
import { Link, useParams } from "react-router-dom";
import { DocumentLibrary } from "../docs/Library";
import { taskListPage } from "./schema";

export function TaskLists({ userId }: { userId?: string }) {
  const { id } = useParams();
  if (!userId) return <div>Sign in to open Docs.</div>;
  if (id && !new RegExp(taskListPage.views.main.params.properties.id.pattern!).test(id))
    return (
      <div role="alert">
        Invalid task list link. <Link to="/docs">All documents</Link>
      </div>
    );
  return (
    <DocumentLibrary
      key={id ?? "library"}
      userId={userId}
      tasks
      active={id ? { id, kind: "taskList" } : undefined}
    >
      {id && <TaskEditor key={id + userId} id={id} userId={userId} />}
    </DocumentLibrary>
  );
}
