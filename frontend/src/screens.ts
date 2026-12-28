import type { ScreenId } from "./screen-ids";
import { screen } from "./lib/screen";

// Route ownership stays in schema.ts. These imports only choose which UI
// module to load when that screen is actually requested.
export const screens = {
  messages: screen("Messages", () => import("./features/messages/Messages").then((m) => m.Messages)),
  people: screen("Directory", () => import("./features/people/People").then((m) => m.People)),
  docs: screen("Docs", () => {
    // Let the editor download alongside the library, before the catalog
    // returns. An editor failure must not delay or hide the file list.
    DocumentScreen.preload();
    return import("./features/docs/Docs").then((m) => m.Docs);
  }),
  "task-lists": screen("Tasks", () => import("./features/task-lists/TaskLists").then((m) => m.TaskLists)),
  sheets: screen("Sheets", () => import("./features/sheets/Sheets").then((m) => m.Sheets)),
  calendar: screen("Calendar", () => import("./features/calendar/Calendar").then((m) => m.Calendar)),
  semantics: screen("Semantics", () => import("./features/semantics/Semantics").then((m) => m.Semantics)),
  "agent-apps": screen("Agent Apps", () => import("./features/pages/AgentApps").then((m) => m.AgentApps)),
  settings: screen("settings", () => import("./features/settings/Settings").then((m) => m.Settings)),
  "settings-departments": screen("departments", () =>
    import("./features/settings/Departments").then((m) => m.Departments),
  ),
  "settings-channel-sources": screen("channel sources", () =>
    import("./features/settings/ChannelSources").then((m) => m.ChannelSources),
  ),
  "video-interview": screen("interview", () =>
    import("./features/video/VideoInterview").then((m) => m.VideoEntry),
  ),
  tasks: screen("tasks", () => import("./features/activity/Tasks").then((m) => m.MyTasks)),
  "talent-list": screen("talent", () => import("./features/talent/TalentList").then((m) => m.TalentList)),
  "talent-profile": screen("profile", () => import("./features/talent/TalentDetail").then((m) => m.TalentDetail)),
  "talent-editor": screen("profile", () => import("./features/talent/EditTalent").then((m) => m.EditTalent)),
  "application-list": screen("applications", () =>
    import("./features/application/Applications").then((m) => m.ApplicationList),
  ),
  "job-list": screen("jobs", () => import("./features/job/Jobs").then((m) => m.JobList)),
  "job-detail": screen("job", () => import("./features/job/Jobs").then((m) => m.JobDetail)),
  "job-editor": screen("job", () => import("./features/job/Jobs").then((m) => m.EditJob)),
  "lead-list": screen("leads", () => import("./features/lead/Leads").then((m) => m.LeadList)),
  "lead-profile": screen("lead", () => import("./features/lead/Leads").then((m) => m.LeadDetail)),
  "lead-editor": screen("lead", () => import("./features/lead/Leads").then((m) => m.EditLead)),
} satisfies Record<ScreenId, { preload(): void }>;

// The list and editor share the same application route. A direct link can
// fetch the editor in parallel with the list and shell, before mounting it.
export const DocumentScreen = screen("document", () => import("./features/docs/Document").then((m) => m.default));
export const TaskEditor = screen("taskList", () => import("./features/task-lists/Editor").then((m) => m.default));
export const Workbook = screen("spreadsheet", () => import("./features/sheets/Workbook").then((m) => m.default));
