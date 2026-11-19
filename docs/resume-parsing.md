# Resume upload and Talent prefill

The New Talent page accepts a document/image and calls authenticated `POST /api/talent/parse-resume`. ATS forwards the bounded multipart body to `ATS_RESUME_PARSER_URL/v1/resumes/parse` with its server-only `ATS_RESUME_PARSER_API_KEY`. The parser returns restored original text; ATS adapts unknown work starts to the existing empty-string form value and unknown graduation years to 0. Resume projects and education details use the shared resume schema and persist in the existing JSONB extensions. No database migration is required.

Parsing fills the same `usePageForm` draft observed and edited by the human and page bridge. It does not create Talent or change availability/tags. The user reviews the result and uses the existing Create Talent action. Inputs and saving are disabled while parsing; cancellation/navigation discard late replies. Errors preserve the current draft and allow manual entry or retry. Files are not retained as ATS attachments by this workflow.

The proxy admits at most two uploads before allocating request bodies. Maximum file size is 20 MiB, multipart allowance 128 KiB; the deployed parser also limits input to 10 pages and 40 million total pixels. ATS connects within 5 seconds and times out the complete call after 180 seconds. Only the upload request overrides the shared browser client's usual 15-second deadline. Upstream service-auth failures become gateway failures, never an ATS session-expired response. Responses are not cached. The server bounds chunked upstream JSON to 2 MiB.

If both parser settings are absent, the rest of ATS starts normally and upload parsing returns 503. Partial/invalid credentials fail startup so an incomplete deployment cannot silently use another service. Use HTTPS for remote services; loopback HTTP is accepted for local verification.

## Components and shared consumers

Omni Builder's common-component catalog was inspected; it has no suitable document-upload field. Upload uses the installed shadcn Input, Field and Button primitives. Existing SchemaForm/SchemaFields render parsed data through the same Omni-backed month controls. No custom picker or upload overlay was introduced. Resume schema consumers include Talent create/edit/detail, Lead forms/conversion, task review, application candidate details and shared ResumeEditor/grid editing; optional project/education extensions preserve compatibility with older stored resumes. Their generated page semantics are published from the committed schema.

A null work end retains the pre-existing ATS convention of Present; the parser contract cannot distinguish an absent end from an explicitly current job. Review dates before saving rather than interpreting null as independent evidence of employment status.
