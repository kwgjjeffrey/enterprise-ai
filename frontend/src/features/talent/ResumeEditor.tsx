import type { TalentDetail } from "./api";
import { SchemaFields } from "@/components/schema-fields";
import { resumeSchema } from "./resume.schema";
import type { ObjectSchema } from "@/lib/pages/schema";
export type StructuredResume = TalentDetail["resume"];
export const emptyResume = (): StructuredResume => structuredClone(resumeSchema.default) as StructuredResume;
/** The same nested schema drives Talent, Lead, grid editing and published form semantics. */
export function ResumeEditor({ value, onChange }: { value: StructuredResume; onChange: (value: StructuredResume) => void }) {
  return <div className="workflow-form resume-editor"><SchemaFields schema={resumeSchema as ObjectSchema} values={value}
    change={patch => onChange({ ...value, ...patch } as StructuredResume)} /></div>;
}
