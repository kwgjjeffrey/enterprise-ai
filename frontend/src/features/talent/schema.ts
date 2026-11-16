export {talentListPage as talentListPage} from "./pages/list/schema";
export {talentCreatePage as talentCreatePage} from "./pages/create/schema";
export {talentEditPage as talentEditPage} from "./pages/edit/schema";
export {talentDetailPage as candidatePage} from "./pages/detail/schema";
export const availabilityLabel={open:"Open to work",in_conversation:"In conversation",unavailable:"Unavailable"};
export type Availability=keyof typeof availabilityLabel;
