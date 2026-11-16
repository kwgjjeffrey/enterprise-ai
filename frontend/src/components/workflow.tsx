import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
export function WorkflowHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return <header className="workflow-heading">
    <div><h1>{title}</h1>{description && <p>{description}</p>}</div>
    {actions && <div className="workflow-actions">{actions}</div>}
  </header>;
}

export function WorkflowLink({ to, children }: { to: string; children: ReactNode }) {
  const { hash } = useLocation();
  return <Link to={to + hash} className={buttonVariants({ variant: "default" })}>
    {children}
  </Link>;
}

export function FormError({ message }: { message: string }) {
  return message ? <p role="alert" className="workflow-error">{message}</p> : null;
}

export function Status({ value, children }: { value: string; children: ReactNode }) {
  return <Badge variant="outline" className="workflow-status" data-status={value}>{children}</Badge>;
}

export const formatDate = (timestamp: number) => new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(timestamp);
