import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Check, ChevronDown, ChevronRight, CircleMinus, Minus, Pencil, Plus, Search, X } from "lucide-react";
import { Switch } from "@/components/omni/ui";
import { SemanticControl } from "@/components/semantic-control";
import { Button } from "@/components/ui/button";
import { PersonAvatar } from "@/features/workspace/PersonAvatar";
import { useAction } from "@/lib/api";
import { useOfficeDraft } from "@/lib/office-draft";
import { GroupDialog } from "./GroupDialog";
import { avatarFor } from "./avatars";
import { useMessaging } from "./mailbox";
import { address, type Member, type Room, write } from "./model";
import { groupName, search } from "./schema";
import { searchNames } from "./search";
import "./group-settings.css";

const lookup = { ...search, ui: { ...search.ui, label: "Search members", placeholder: "Search members" } };
type Edit = { mode: "name" | "add" | "remove"; name: string; memberIds: string[]; expectedRevision: number };
type Props = {
  room: Room;
  members: Member[];
  owner: boolean;
  testOnly: boolean;
  loading: boolean;
  close: () => void;
  refresh: () => void;
  find: () => void;
};

export function GroupSettings({ room, members, owner, testOnly, loading, close, refresh, find }: Props) {
  const { directory, updatePreference, updating } = useMessaging();
  const { hash } = useLocation();
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [edit, setEdit] = useState<Edit>();
  const [saved, setSaved] = useState<{ name: string; revision: number }>();
  const panel = useRef<HTMLElement>(null);
  const save = useAction();
  const filter = useMemo(
    () =>
      searchNames(
        members,
        (p) => p.displayName,
        directory.aliases,
        (p) => [p.id, directory.lookup.get(p.id)?.email ?? ""],
      ),
    [members, directory.aliases, directory.lookup],
  );
  const filtered = filter(query);
  const disabled = loading || save.pending || Boolean(saved && room.membersRevision < saved.revision);
  const recentName = saved && saved.revision > room.membersRevision ? saved.name : room.name;
  const removing = edit?.mode === "remove";
  const selecting = edit?.mode === "add";
  const renaming = edit?.mode === "name";
  const capacity = owner ? 6 : 8;
  const showAll = expanded || removing || Boolean(query.trim());
  const others = members.filter((member) => member.id !== room.ownerId);
  const removed = removing ? others.length - edit.memberIds.length : 0;
  const changed = edit && edit.expectedRevision !== room.membersRevision;
  useOfficeDraft(Boolean(edit && (edit.name !== room.name || edit.memberIds.length !== others.length)));
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    if (renaming) panel.current?.querySelector<HTMLInputElement>("#im-group-title")?.select();
  }, [renaming]);
  const begin = (mode: Edit["mode"]) => {
    if (disabled || !owner) return;
    setEdit({
      name: room.name,
      memberIds: others.map((person) => person.id),
      expectedRevision: room.membersRevision,
      mode,
    });
  };
  const submit = (name: string) => {
    if (!edit || disabled || changed || !edit.memberIds.length || !name.trim()) return;
    void save.run(async () => {
      const receipt = await write<{ membersRevision: number }>(
        address(room.id),
        {
          name: name.trim(),
          memberIds: edit.memberIds,
          expectedRevision: edit.expectedRevision,
        },
        "PUT",
      );
      setSaved({ name: name.trim(), revision: receipt.membersRevision });
      setEdit(undefined);
      setQuery("");
      refresh();
    });
  };
  const message = changed
    ? "Group details changed. Cancel and try again with the new member list."
    : save.error;
  const tiles = showAll ? filtered : filtered.slice(0, capacity);
  return (
    <aside
      ref={panel}
      tabIndex={-1}
      id="im-group-settings"
      className="im-room-settings"
      aria-label="Group settings"
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.nativeEvent.isComposing ||
          selecting ||
          save.pending ||
          event.defaultPrevented
        )
          return;
        event.stopPropagation();
        event.preventDefault();
        if (edit) setEdit(undefined);
        else if (query) setQuery("");
        else close();
      }}
    >
      <div className="im-member-tools">
        <div className="im-member-lookup">
          <Search aria-hidden="true" />
          <SemanticControl
            id="im-roster-query"
            field={lookup}
            value={query}
            change={(value) => setQuery(String(value))}
          />
          {query && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Clear member search"
              onClick={() => setQuery("")}
            >
              <X />
            </Button>
          )}
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close group settings" onClick={close}>
          <X />
        </Button>
      </div>
      <section className="im-member-section" aria-label="Group members">
        <div className="im-member-grid">
          {tiles.map((member) => {
            const { id, displayName, avatarUrl } = member;
            const title = displayName + " @" + id + (id === room.ownerId ? " · Owner" : "");
            const removedHere = removing && !edit.memberIds.includes(id);
            const face = (
              <>
                <PersonAvatar name={displayName} src={avatarFor(id, avatarUrl)} size={38} />
                <span className="im-tile-name">{displayName.split(" · ")[0]}</span>
              </>
            );
            if (removing && id !== room.ownerId)
              return (
                <Button
                  key={id}
                  variant="ghost"
                  className="im-member-tile"
                  title={title}
                  disabled={disabled}
                  aria-pressed={removedHere}
                  aria-label={(removedHere ? "Keep " : "Remove ") + displayName}
                  onClick={() =>
                    setEdit({
                      ...edit,
                      memberIds: removedHere
                        ? [...edit.memberIds, id]
                        : edit.memberIds.filter((value) => value !== id),
                    })
                  }
                >
                  {face}
                  <CircleMinus className="im-remove-mark" />
                </Button>
              );
            return (testOnly && id !== room.ownerId) || removing ? (
              <div key={id} className="im-member-tile" title={title}>
                {face}
              </div>
            ) : (
              <Link
                key={id}
                className="im-member-tile"
                title={title}
                to={"/people/" + encodeURIComponent(id) + hash}
              >
                {face}
              </Link>
            );
          })}
          {owner && !removing && !query.trim() && (
            <>
              <Button
                className="im-member-tile im-change-members"
                variant="ghost"
                disabled={disabled || renaming || others.length >= 99}
                onClick={() => begin("add")}
                aria-label="Add members"
              >
                <span>
                  <Plus />
                </span>
                Add
              </Button>
              <Button
                className="im-member-tile im-change-members"
                variant="ghost"
                disabled={disabled || renaming || others.length < 2}
                onClick={() => begin("remove")}
                aria-label="Remove members"
              >
                <span>
                  <Minus />
                </span>
                Remove
              </Button>
            </>
          )}
        </div>
        {query && filtered.length === 0 && <p className="im-no-members">No members found</p>}
        {!query && !removing && members.length > capacity && (
          <Button
            className="im-show-members"
            size="sm"
            variant="ghost"
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
          >
            {expanded ? "Show less" : "Show all (" + members.length + ")"}
            <ChevronDown />
          </Button>
        )}
        {removing && (
          <div className="im-removal-actions">
            <Button size="sm" variant="secondary" onClick={() => setEdit(undefined)} disabled={save.pending}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={disabled || !removed || !edit.memberIds.length || changed}
              onClick={() => submit(edit.name)}
            >
              {removed > 0 ? "Remove (" + removed + ")" : "Remove"}
            </Button>
          </div>
        )}
      </section>
      {message && edit && !selecting && <p role="alert">{message}</p>}
      <section className="im-group-field">
        <h3>Group name</h3>
        {renaming ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submit(edit.name);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.nativeEvent.isComposing || event.keyCode === 229))
                event.preventDefault();
            }}
          >
            <SemanticControl
              id="im-group-title"
              field={groupName}
              value={edit.name}
              change={(value) => setEdit({ ...edit, name: String(value) })}
              disabled={save.pending}
            />
            <Button
              variant="ghost"
              type="button"
              size="icon-sm"
              disabled={save.pending}
              aria-label="Cancel rename"
              onClick={() => setEdit(undefined)}
            >
              <X />
            </Button>
            <Button
              size="icon-sm"
              type="submit"
              aria-label="Save group name"
              disabled={disabled || changed || !edit.name.trim() || edit.name.trim() === room.name}
            >
              <Check />
            </Button>
          </form>
        ) : owner ? (
          <Button
            variant="ghost"
            className="im-rename"
            aria-label="Edit group name"
            disabled={disabled || removing}
            onClick={() => begin("name")}
          >
            <span>{recentName}</span>
            <Pencil />
          </Button>
        ) : (
          <p>{recentName}</p>
        )}
      </section>
      <Button
        variant="ghost"
        className="im-settings-row"
        onClick={() => {
          close();
          find();
        }}
      >
        Search chat history <ChevronRight />
      </Button>
      <section className="im-settings-options">
        {(["muted", "pinned"] as const).map((key) => (
          <label key={key} className="im-settings-row">
            <span id={"im-room-" + key}>{key === "muted" ? "Mute notifications" : "Pin to top"}</span>
            <Switch
              checked={room[key]}
              aria-labelledby={"im-room-" + key}
              disabled={updating}
              onChange={() => updatePreference(room, key)}
            />
          </label>
        ))}
      </section>
      {selecting && (
        <GroupDialog
          editing
          testOnly={testOnly}
          name={edit.name}
          members={edit.memberIds}
          pending={save.pending}
          blocked={changed}
          error={message}
          change={(patch) => setEdit({ ...edit, ...patch })}
          cancel={() => setEdit(undefined)}
          submit={submit}
        />
      )}
    </aside>
  );
}
