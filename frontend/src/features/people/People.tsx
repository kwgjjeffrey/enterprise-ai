import { useSemanticObject } from "@/features/chat/object-context";
import { recordObject } from "@/features/chat/semantic-objects";
import { calendarLabel } from "@/features/chat/object-search";
import { useOpenReference } from "@/components/office-references/preview";
import { useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import Tree from "@rc-component/tree";
import "@rc-component/tree/assets/index.css";
import {
  ArrowLeft,
  ArrowUpRight,
  Building2,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ContactRound,
  Mail,
  MapPin,
  MessageCircle,
  Network,
  Pencil,
  Search,
  Settings2,
  UserRoundMinus,
  UsersRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { departmentChoices } from "@/components/omni/department-source";
import { personOptions } from "@/components/omni/people-source";
import { SchemaForm } from "@/components/schema-fields";
import { SemanticControl } from "@/components/semantic-control";
import { PersonAvatar } from "@/features/workspace/PersonAvatar";
import { send, useAction } from "@/lib/api";
import { useOfficeDraft } from "@/lib/office-draft";
import { useOfficeEvents } from "@/lib/office-events";
import { useOfficeResource } from "@/lib/office-resource";
import { usePageForm } from "@/lib/pages/use-form";
import { usePageObservation, usePageParams } from "@/lib/pages/use-page";
import { type Directory, type Detail, type Person, indexDirectory } from "./data";
import { peoplePage, personPage } from "./schema";
import "./people.css";

type Index = ReturnType<typeof indexDirectory>;
type Props = { directory: Directory; index: Index; userId: string };
const pageSize = 60;
const scopes = [
  { key: "all", label: "Everyone", Icon: UsersRound },
  { key: "team", label: "My team", Icon: Network },
  { key: "unassigned", label: "No department", Icon: UserRoundMinus },
] as const;
const url = (id: string) => "/people/" + encodeURIComponent(id);
const personName = (person: Person) => person.displayName || person.email || person.id;

export function People({ userId = "" }: { userId?: string }) {
  const { personId } = useParams();
  const { hash } = useLocation();
  const { data, error, refresh } = useOfficeResource<Directory>("/api/people");
  useOfficeEvents("people", refresh);
  const index = useMemo(() => data && indexDirectory(data), [data]);
  if (!data || !index)
    return (
      <div className="directory-status">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <Button variant="outline" onClick={refresh}>
              Retry
            </Button>
          </>
        ) : (
          <p role="status">Loading people…</p>
        )}
      </div>
    );
  const person = personId ? index.accounts.get(personId) : null;
  const props = { directory: data, index, userId };
  return (
    <div className="directory-shell">
      {error && (
        <div role="alert">
          {error}{" "}
          <Button variant="ghost" onClick={refresh}>
            Retry
          </Button>
        </div>
      )}
      {personId ? (
        person ? (
          <Profile key={person.id} {...props} person={person} refresh={refresh} />
        ) : (
          <div className="directory-status">
            <p role="alert">No matching employee.</p>
            <Link to={"/people" + hash}>Back to directory</Link>
          </div>
        )
      ) : (
        <DirectoryView {...props} />
      )}
    </div>
  );
}

function DirectoryView({ directory, index, userId }: Props) {
  const { hash, search } = useLocation();
  const controls = usePageParams(peoplePage, "main");
  const { q, scope, departmentId, page } = controls.params as {
    q: string;
    scope: string;
    departmentId: string | null;
    page: number;
  };
  const { people, departments, canEdit } = directory;
  const self = index.accounts.get(userId);
  const team = useMemo(() => new Set(self ? index.details(self).allReports : []), [index, self]);
  const counts = { all: people.length, team: team.size, unassigned: people.filter((p) => !p.departmentId).length };
  const branch = departmentId && index.departments.get(departmentId);
  const query = q.trim().toLocaleLowerCase().split(/\s+/);
  const filtered = people.filter((p) => {
    if (scope === "team" && !team.has(p.id)) return false;
    if (scope === "unassigned" && p.departmentId) return false;
    if (departmentId && !(p.departmentId && index.departments.get(p.departmentId)?.fullPath.includes(departmentId)))
      return false;
    const haystack = [p.displayName, p.email, p.title, p.location, p.employeeNumber, p.id]
      .join(" ")
      .toLocaleLowerCase();
    return query.every((word) => haystack.includes(word));
  });
  const first = (page - 1) * pageSize;
  const items = filtered.slice(first, first + pageSize);
  const choices = departmentChoices(departments);
  usePageObservation(peoplePage, "main", controls, {
    items,
    total: filtered.length,
    canEdit,
    departments,
    options: { departments: choices },
  });
  const heading = branch ? branch.name : scopes.find((s) => s.key === scope)?.label;
  const select = (departmentId: unknown) => controls.change({ departmentId, scope: "all" });
  return (
    <div className="directory-list">
      <aside className="directory-sidebar">
        <h1>Directory</h1>
        <div className="directory-scopes">
          {scopes.map(({ key, label, Icon }) => (
            <Button
              key={key}
              variant="ghost"
              aria-pressed={scope === key && !departmentId}
              onClick={() => controls.change({ scope: key, departmentId: null })}
            >
              <Icon />
              {label}
              <small>{counts[key]}</small>
            </Button>
          ))}
        </div>
        <div className="directory-divide">
          <h2>Departments</h2>
          {canEdit && (
            <Link to={"/recruitment/settings/departments" + hash} title="Manage departments" aria-label="Manage departments">
              <Settings2 size={16} />
            </Link>
          )}
        </div>
        {index.roots.length ? (
          <>
            <div className="directory-tree">
              <Tree
                aria-label="Departments"
                showIcon={false}
                treeData={index.roots}
                defaultExpandedKeys={branch ? branch.fullPath : index.roots.slice(0, 5).map((n) => n.key)}
                selectedKeys={departmentId ? [departmentId] : []}
                onSelect={(_, { node }) => select(node.key === departmentId ? null : node.key)}
                switcherIcon={(node) =>
                  !node.isLeaf && (
                    <ChevronRight size={14} style={{ transform: node.expanded ? "rotate(90deg)" : undefined }} />
                  )
                }
                titleRender={(node) => (
                  <span className="directory-node">
                    <span>{node.title}</span>
                    <small>{node.count}</small>
                  </span>
                )}
              />
            </div>
            <div className="directory-picker">
              <SemanticControl
                field={controls.view.params.properties.departmentId}
                value={departmentId}
                choices={choices}
                change={select}
              />
            </div>
          </>
        ) : (
          <p className="directory-muted">
            {canEdit ? <Link to={"/recruitment/settings/departments" + hash}>Add a department</Link> : "No departments yet"}
          </p>
        )}
        {self && (
          <Link className="directory-me" to={url(userId) + hash} state={{ search }}>
            <PersonAvatar name={personName(self)} src={self.avatarUrl} size={28} />
            My profile
            <ArrowUpRight size={15} />
          </Link>
        )}
      </aside>
      <section className="directory-results" aria-label="People">
        <header>
          <h2>
            {heading}
            <small>{filtered.length}</small>
          </h2>
          <div className="directory-search">
            <Search size={16} />
            <SemanticControl
              field={controls.view.params.properties.q}
              value={q}
              change={(value) => controls.change({ q: value })}
            />
          </div>
        </header>
        {branch && branch.fullPath.length > 1 && (
          <p className="directory-path">
            {branch.fullPath.map((id) => index.departments.get(id)?.name).join(" / ")}
          </p>
        )}
        {scope === "team" && <p className="directory-path">All direct and indirect reports</p>}
        {items.length > 0 ? (
          <div className="directory-rows">
            <div className="directory-grid directory-labels">
              <span>Person</span>
              <span>Department</span>
              <span>Reports to</span>
              <span>Location</span>
            </div>
            {items.map((p) => (
              <Link className="directory-grid directory-row" key={p.id} to={url(p.id) + hash} state={{ search }}>
                <div>
                  <PersonAvatar name={personName(p)} src={p.avatarUrl} size={38} />
                  <div>
                    <strong>{personName(p)}</strong>
                    <small>{p.title || p.email}</small>
                  </div>
                </div>
                <span>{p.departmentId ? index.departments.get(p.departmentId)?.name : "—"}</span>
                <span>{p.managerId ? index.accounts.get(p.managerId)?.displayName : "—"}</span>
                <span>{p.location || "—"}</span>
                <ChevronRight size={15} />
              </Link>
            ))}
          </div>
        ) : (
          <div className="directory-empty">
            <ContactRound size={32} strokeWidth={1.45} />
            <h3>{scope === "team" && !team.size ? "No reports assigned" : "No matches"}</h3>
            <Button variant="outline" onClick={controls.reset}>
              Show everyone
            </Button>
          </div>
        )}
        {(filtered.length > pageSize || page > 1) && (
          <footer>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Previous page"
              disabled={page === 1}
              onClick={() => controls.change({ page: page - 1 })}
            >
              <ChevronLeft />
            </Button>
            <span>Page {page}</span>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Next page"
              disabled={first + pageSize >= filtered.length}
              onClick={() => controls.change({ page: page + 1 })}
            >
              <ChevronRight />
            </Button>
          </footer>
        )}
      </section>
    </div>
  );
}

function assignment({ title, departmentId, managerId, employeeNumber, location }: Person) {
  return { title, departmentId, managerId, employeeNumber, location };
}
function Profile({ directory, index, person, userId, refresh }: Props & { person: Person; refresh: () => void }) {
  useSemanticObject(() => recordObject("person", person.id, person.displayName, person.revision));
  const preview = useOpenReference();
  const { hash, state } = useLocation();
  const navigate = useNavigate();
  const message = useAction();
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [original, setOriginal] = useState(person);
  const [expanded, setExpanded] = useState(false);
  const { canEdit, people } = directory;
  const detail = index.details(person);
  const { departmentPath, managerChain, directReports, allReports } = detail;
  const form = usePageForm({
    page: personPage,
    view: "main",
    initial: assignment(original),
    loaded: { ...detail, canEdit },
    options: () => ({
      departments: departmentChoices(directory.departments),
      people: personOptions(people.filter((p) => p.id !== person.id)),
    }),
    actions: {
      save: async (values) => {
        if (!canEdit) throw new Error("Only workspace administrators can change profiles.");
        const { title, departmentId, managerId, employeeNumber, location } = values;
        const result = await send<Detail>("/api" + url(person.id), "PUT", {
          title,
          departmentId,
          managerId,
          employeeNumber,
          location,
          expectedRevision: original.revision,
        });
        setOriginal(result.person);
        form.change(assignment(result.person));
        setEditing(false);
        setSaved(true);
        refresh();
        return { id: result.person.id, revision: result.person.revision };
      },
    },
  });
  const dirty = Object.entries(assignment(original)).some(([key, value]) => form.values[key] !== value);
  useOfficeDraft(canEdit && (dirty || form.pending));
  const outdated = original.revision < person.revision;
  function discard() {
    setOriginal(person);
    form.change(assignment(person));
    setEditing(false);
    setSaved(false);
  }
  const directoryUrl = "/people" + (typeof state?.search === "string" ? state.search : "") + hash;
  function link(id: string) {
    const other = index.accounts.get(id);
    if (!other) return null;
    return (
      <Link className="person-peer" key={id} to={url(id) + hash} state={state}>
        <PersonAvatar name={personName(other)} src={other.avatarUrl} size={34} />
        <div>
          <strong>{personName(other)}</strong>
          <small>{other.title || other.email}</small>
        </div>
        <ChevronRight size={16} />
      </Link>
    );
  }
  return (
    <article className="person-detail">
      <Link to={directoryUrl} className="person-back">
        <ArrowLeft size={16} />
        Directory
      </Link>
      <header>
        <PersonAvatar name={personName(person)} src={person.avatarUrl} size={72} />
        <div>
          <h1>{personName(person)}</h1>
          <p>{person.title || person.email}</p>
        </div>
        <div className="person-actions">
          <Button variant="outline" aria-haspopup="dialog" onClick={e => {
            const label = calendarLabel(personName(person));
            preview({label, path:recordObject("calendar", person.id, label).path, trigger:e.currentTarget});
          }}><CalendarDays />Calendar</Button>
          {canEdit && !editing && !dirty && (
            <Button
              variant="outline"
              onClick={() => {
                discard();
                setEditing(true);
              }}
            >
              <Pencil />
              Edit profile
            </Button>
          )}
          {person.id !== userId && (
            <Button
              disabled={message.pending}
              onClick={() =>
                void message.run(async () => {
                  const result = await send<{ id: string }>("/api/messages", "POST", {
                    kind: "direct",
                    clientId: crypto.randomUUID(),
                    memberIds: [person.id],
                  });
                  navigate("/messages/" + result.id + hash);
                })
              }
            >
              <MessageCircle />
              Message
            </Button>
          )}
        </div>
      </header>
      {message.error && <p role="alert">{message.error}</p>}
      {saved && !dirty && <p role="status">Profile saved.</p>}
      {canEdit && outdated && (
        <div role="status">
          This profile has changed.{" "}
          <Button size="sm" variant="outline" onClick={discard}>
            Reload profile
          </Button>
        </div>
      )}
      <div className="person-columns">
        <section>
          <h2>Work details</h2>
          {canEdit && (editing || dirty || form.error) ? (
            <SchemaForm controller={form} label="Save changes" onCancel={discard} />
          ) : (
            <dl>
              <dt>
                <Mail />
                Work email
              </dt>
              <dd>
                <a href={"mailto:" + person.email}>{person.email}</a>
              </dd>
              <dt>
                <Building2 />
                Department
              </dt>
              <dd>
                {departmentPath.length
                  ? departmentPath.map((id) => (
                      <Link key={id} to={"/people?departmentId=" + id + hash}>
                        {index.departments.get(id)?.name}
                      </Link>
                    ))
                  : "Unassigned"}
              </dd>
              <dt>
                <MapPin />
                Location
              </dt>
              <dd>{person.location || "Not set"}</dd>
              <dt>
                <ContactRound />
                Employee number
              </dt>
              <dd>{person.employeeNumber || "Not set"}</dd>
            </dl>
          )}
        </section>
        <section>
          <h2>Reporting line</h2>
          {managerChain.length ? (
            <div className="person-chain">{managerChain.slice().reverse().map(link)}</div>
          ) : (
            <p className="directory-muted">No manager assigned</p>
          )}
          <div className="person-peer current">
            <PersonAvatar name={personName(person)} src={person.avatarUrl} />
            <strong>{personName(person)}</strong>
          </div>
          <div className="person-reports">
            <h2>
              {expanded ? "All reports" : "Direct reports"}{" "}
              <small>{expanded ? allReports.length : directReports.length}</small>
            </h2>
            {allReports.length > directReports.length && (
              <Button variant="ghost" size="sm" onClick={() => setExpanded(!expanded)}>
                {expanded ? "Direct only" : "Show all " + allReports.length}
              </Button>
            )}
          </div>
          {directReports.length ? (
            (expanded ? allReports : directReports).map(link)
          ) : (
            <p className="directory-muted">No direct reports</p>
          )}
        </section>
      </div>
    </article>
  );
}
