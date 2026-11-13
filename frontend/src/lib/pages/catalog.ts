import { jobPage } from "../../features/job/schema";
import { talentPage } from "../../features/talent/schema";

/** Application composition only. Identity, bindings and contracts stay with each feature. */
export const pages = [talentPage, jobPage] as const;
