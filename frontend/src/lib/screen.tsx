import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { WorkspaceSkeleton } from "@/components/workspace-skeleton";

// Share an in-flight import with navigation, including a direct deep link.
// A transient module failure must leave the shell and other apps usable.
export function screen<Props extends object>(
  label: string,
  load: () => Promise<ComponentType<Props>>,
  header?: (props: Props, failed: boolean) => ReactNode,
) {
  let pending: Promise<ComponentType<Props>> | undefined;
  let loaded: ComponentType<Props> | undefined;

  function start() {
    return (pending ??= load().then(
      (component) => (loaded = component),
      (error) => {
        pending = undefined;
        throw error;
      },
    ));
  }

  function Deferred(props: Props) {
    const [View, setView] = useState(() => loaded);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (View || failed) return;
      let active = true;
      start().then(
        (component) => {
          if (active) setView(() => component);
        },
        () => {
          if (active) setFailed(true);
        },
      );
      return () => {
        active = false;
      };
    }, [View, failed]);
    if (View) return <View {...props} />;
    return (
      <>
        {header?.(props, failed)}
        {failed ? (
          <div role="alert" className="flex items-center gap-3 p-5">
            Could not load {label}.
            <Button variant="outline" onClick={() => setFailed(false)}>
              Retry
            </Button>
          </div>
        ) : (
          !header && <WorkspaceSkeleton label={"Loading " + label} />
        )}
      </>
    );
  }

  Deferred.preload = () => {
    void start().catch(() => {});
  };
  Deferred.ready = start;
  return Deferred;
}
