/** Application component wiring names. Routes and contracts remain in feature schemas. */
export const screenIds = ["talent-list", "talent-profile", "talent-editor", "job-list", "job-detail", "job-editor", "application-list", "lead-list", "lead-profile", "lead-editor", "tasks", "video-interview", "settings", "settings-departments","settings-channel-sources", "semantics", "agent-apps",
  "docs", "sheets", "task-lists", "calendar", "people", "messages",
] as const;
export type ScreenId = typeof screenIds[number];
