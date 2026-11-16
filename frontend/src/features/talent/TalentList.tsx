import { Link, useLocation } from "react-router-dom";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useApi, type TalentFacets, type TalentPage } from "./api";
import { talentListPage } from "./schema";
import { PageFilters } from "@/components/page-filters";
import { usePageObservation, usePageParams } from "@/lib/pages/use-page";
import { CandidateAvatar, PageError } from "./shared";

export function TalentList() {
  const { search, hash } = useLocation();
  const controls = usePageParams(talentListPage, "main");
  const { params: filters } = controls;
  const page = useApi<TalentPage>("/api/talent?" + controls.query);
  const facets = useApi<TalentFacets>("/api/talent/facets");
  usePageObservation(talentListPage, "main", controls, page.data && {
    ...page.data, visibleCount: page.data.items.length,options:{locations:(facets.data?.locations??[]).map(value=>({value,label:value}))},
  }, page.error);
  const hasFilters = Boolean(filters.q || filters.location || filters.availability || filters.minExperience !== null);
  const clear = controls.reset;

  const data = page.data;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 10)));
  const start = data?.items.length ? (data.page - 1) * data.pageSize + 1 : 0;
  const end = data?.items.length ? start + data.items.length - 1 : 0;

  return <div className="talent-content">
    <Card className="directory-card" aria-label="Candidate directory">
      <PageFilters controls={controls} sources={{ locations: facets.data?.locations ?? [] }} clearFilters />

      <div aria-busy={page.loading}>
        {page.error ? <PageError message={page.error} retry={page.retry} />
          : !page.loading && !data?.items.length ? (
            <div className="state-panel">
              <span className="state-icon"><Search size={20} aria-hidden="true" /></span>
              <strong>{hasFilters ? "No matching candidates" : data?.total ? "No candidates on this page" : "No candidates yet"}</strong>
              <p>{hasFilters ? "Try a different search or remove a filter." : data?.total
                ? "Return to the first page to browse profiles." : "Profiles will appear here when they are added to the talent pool."}</p>
              {(hasFilters || Boolean(data?.total)) && <Button variant="outline" onClick={clear}>
                {hasFilters ? "Clear filters" : "First page"}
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
            onClick={() => controls.change({ page: data.page - 1 })}><ChevronLeft aria-hidden="true" /></Button>
          <span>Page {data.page} of {pages}</span>
          <Button variant="outline" size="icon-sm" aria-label="Next page" disabled={data.page >= pages}
            onClick={() => controls.change({ page: data.page + 1 })}><ChevronRight aria-hidden="true" /></Button>
        </div>
      </div>}
    </Card>
  </div>;
}
