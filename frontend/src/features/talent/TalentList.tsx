import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ChevronLeft, ChevronRight, ListFilter, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useApi, type TalentFacets, type TalentPage } from "./api";
import { availabilityLabel, availabilityValues, listQuery, readListParams, talentPage } from "./page-contract";
import { CandidateAvatar, PageError } from "./shared";
import { useTalentPageBridge } from "./use-page-bridge";

type Filters = ReturnType<typeof readListParams>;
type Option = { value: string; label: string };

function Filter({ label, value, options, change }: {
  label: string; value: string; options: Option[]; change: (value: string) => void;
}) {
  return <Select value={value || "all"} onValueChange={(next: string | null) => change(next === "all" ? "" : next ?? "")}>
    <SelectTrigger aria-label={label} className="filter-control w-auto min-w-28">
      <SelectValue>{options.find((option) => option.value === value)?.label ?? label}</SelectValue>
    </SelectTrigger>
    <SelectContent>
      <SelectItem value="all">Any {label.toLowerCase()}</SelectItem>
      {options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
    </SelectContent>
  </Select>;
}

const availabilityOptions = availabilityValues
  .map((value) => ({ value, label: availabilityLabel[value] }));
const experienceOptions = [3, 5, 8, 10].map((years) => ({ value: String(years), label: years + "+ years" }));

export function TalentList() {
  const { search, hash } = useLocation();
  const navigate = useNavigate();
  const filters = readListParams(new URLSearchParams(search));
  const [draft, setDraft] = useState(filters.q);
  const timer = useRef<number | undefined>(undefined);
  const searchInput = useRef<HTMLInputElement>(null);
  const page = useApi<TalentPage>("/api/talent?" + listQuery(filters));
  const facets = useApi<TalentFacets>("/api/talent/facets");
  useTalentPageBridge({
    filters, data: page.data, error: page.error,
    apply: (query) => {
      window.clearTimeout(timer.current);
      setDraft(readListParams(query).q);
      updateQuery(query);
    },
  });
  const hasFilters = Boolean(filters.q || filters.location || filters.availability || filters.minExperience !== null);

  useEffect(() => setDraft(filters.q), [filters.q]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey
        || !(event.target instanceof Element) || event.target.closest("input, textarea, select, [contenteditable=true]")) return;
      event.preventDefault();
      searchInput.current?.focus();
    }
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  function apply(patch: Partial<Filters>, replace = false) {
    window.clearTimeout(timer.current);
    updateQuery(listQuery({ ...filters, q: draft.trim(), page: 1, ...patch }), replace);
  }

  function updateQuery(query: URLSearchParams, replace = false) {
    // The chat selection is independent of the list query, including during a pending search.
    navigate({ pathname: "/talent", search: query.toString(), hash: window.location.hash }, { replace });
  }

  function searchFor(value: string) {
    setDraft(value);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const previous = readListParams(new URLSearchParams(window.location.search));
      updateQuery(listQuery({ ...previous, q: value.trim(), page: 1 }), true);
    }, 220);
  }

  function clear() {
    window.clearTimeout(timer.current);
    setDraft("");
    updateQuery(new URLSearchParams());
  }

  const data = page.data;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 10)));
  const start = data?.items.length ? (data.page - 1) * data.pageSize + 1 : 0;
  const end = data?.items.length ? start + data.items.length - 1 : 0;

  return <div className="talent-content">
    <Card className="directory-card" aria-label="Candidate directory">
      <div className="directory-heading">
        <h1>All candidates</h1>
        {data && <Badge variant="secondary" aria-live="polite">{data.total} {data.total === 1 ? "profile" : "profiles"}</Badge>}
      </div>
      <div className="directory-toolbar">
        <form className="talent-search" role="search" onSubmit={(event) => { event.preventDefault(); apply({ q: draft.trim() }, true); }}>
          <Search size={17} aria-hidden="true" />
          <Input ref={searchInput} value={draft} onChange={(event) => searchFor(event.target.value)}
            maxLength={talentPage.views.list.params.q.maxLength} aria-label="Search candidates"
            placeholder="Search candidates…" />
          {draft
            ? <Button type="button" size="icon-sm" variant="ghost" aria-label="Clear search" onClick={() => { setDraft(""); apply({ q: "" }, true); }}>
                <X aria-hidden="true" />
              </Button>
            : <kbd aria-hidden="true">/</kbd>}
        </form>
        <div className="filter-row">
          <ListFilter size={16} className="filter-glyph" aria-hidden="true" />
          <Filter label="Availability" value={filters.availability} options={availabilityOptions}
            change={(value) => apply({ availability: availabilityOptions.find((option) => option.value === value)?.value ?? "" })} />
          <Filter label="Location" value={filters.location}
            options={(facets.data?.locations ?? (filters.location ? [filters.location] : [])).map((value) => ({ value, label: value }))}
            change={(location) => apply({ location })} />
          <Filter label="Experience" value={filters.minExperience?.toString() ?? ""} options={experienceOptions}
            change={(value) => apply({ minExperience: value ? Number(value) : null })} />
          {hasFilters && <Button variant="ghost" size="sm" onClick={clear}>Clear filters</Button>}
        </div>
      </div>

      <div aria-busy={page.loading}>
        {page.error ? <PageError message={page.error} retry={page.retry} />
          : !page.loading && !data?.items.length ? (
            <div className="state-panel">
              <span className="state-icon"><Search size={20} aria-hidden="true" /></span>
              <strong>{hasFilters ? "No matching candidates" : data?.total ? "No candidates on this page" : "No candidates yet"}</strong>
              <p>{hasFilters ? "Try a different search or remove a filter." : data?.total
                ? "Return to the first page to browse profiles." : "Profiles will appear here when they are added to the talent pool."}</p>
              {(hasFilters || Boolean(data?.total)) && <Button variant="outline" onClick={clear}>
                {hasFilters ? "Clear filters" : "Back to first page"}
              </Button>}
            </div>
          ) : (
            <Table className="candidate-table" role="table" aria-label="Candidates">
              <TableHeader role="rowgroup"><TableRow role="row">
                <TableHead scope="col" role="columnheader" className="candidate-overview-col">Name &amp; overview</TableHead>
                <TableHead scope="col" role="columnheader" className="candidate-work-col">Work experience</TableHead>
                <TableHead scope="col" role="columnheader">Education</TableHead>
              </TableRow></TableHeader>
              <TableBody role="rowgroup">
                {page.loading ? Array.from({ length: 6 }, (_, index) => <TableRow key={index} role="row" aria-hidden="true">
                  <TableCell role="cell"><div className="person-cell"><Skeleton className="size-10 shrink-0 rounded-full" /><Skeleton className="h-4 w-28 max-w-full" /></div></TableCell>
                  <TableCell role="cell"><Skeleton className="h-4 w-32 max-w-full" /></TableCell>
                  <TableCell role="cell"><Skeleton className="h-4 w-28 max-w-full" /></TableCell>
                </TableRow>) : data?.items.map((candidate) => {
                  const href = { pathname: "/talent/" + candidate.id, search, hash };
                  return <TableRow key={candidate.id} role="row">
                    <TableCell role="cell"><div className="person-cell">
                      <CandidateAvatar name={candidate.name} />
                      <div className="min-w-0">
                        <Link to={href} className="candidate-name">{candidate.name}</Link>
                        <p>{candidate.experienceYears} {candidate.experienceYears === 1 ? "year" : "years"} of experience</p>
                        {candidate.tags.length > 0 && <div className="candidate-tags" role="group" aria-label="Tags">
                          {candidate.tags.map((tag, index) => <Badge key={index} variant="outline">{tag}</Badge>)}
                        </div>}
                      </div>
                    </div></TableCell>
                    <TableCell role="cell">
                      <span className="candidate-cell-label" aria-hidden="true">Work experience</span>
                      {candidate.recentWork.length > 0 ? <ul className="candidate-history">
                        {candidate.recentWork.map(({ company, role }) => <li key={company}>
                          <strong>{company}</strong>{role && <p>{role}</p>}
                        </li>)}
                      </ul> : <p>No work history listed</p>}
                    </TableCell>
                    <TableCell role="cell">
                      <span className="candidate-cell-label" aria-hidden="true">Education</span>
                      {candidate.education.length > 0 ? <ul className="candidate-history">
                        {candidate.education.map(({ school, field }, index) => <li key={index}>
                          {school && <strong>{school}</strong>}{field && <p>{field}</p>}
                        </li>)}
                      </ul> : <p>No education listed</p>}
                    </TableCell>
                  </TableRow>;
                })}
              </TableBody>
            </Table>
          )}
      </div>
      {data && data.items.length > 0 && <div className="directory-footer">
        <p>Showing {start}–{end} of {data.total} profiles</p>
        <div className="pagination">
          <Button variant="outline" size="icon-sm" aria-label="Previous page" disabled={data.page <= 1}
            onClick={() => apply({ page: data.page - 1 })}><ChevronLeft aria-hidden="true" /></Button>
          <span>Page {data.page} of {pages}</span>
          <Button variant="outline" size="icon-sm" aria-label="Next page" disabled={data.page >= pages}
            onClick={() => apply({ page: data.page + 1 })}><ChevronRight aria-hidden="true" /></Button>
        </div>
      </div>}
    </Card>
  </div>;
}
