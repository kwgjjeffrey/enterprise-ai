export {jobsListPage as jobListPage} from "./pages/list/schema";
export {jobsCreatePage as jobCreatePage} from "./pages/create/schema";
export {jobsEditPage as jobEditPage} from "./pages/edit/schema";
export {jobsDetailPage as jobDetailPage} from "./pages/detail/schema";
export const jobStatuses=[{value:"draft",label:"Draft"},{value:"open",label:"Open"},{value:"closed",label:"Closed"}]as const;
export type JobStatus=typeof jobStatuses[number]["value"];
