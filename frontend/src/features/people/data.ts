import type { Departments } from "@/components/omni/department-source";
import type { RegisteredPerson } from "@/components/omni/people-source";
export type Person = RegisteredPerson & {
  departmentId: string | null;
  managerId: string | null;
  title: string;
  location: string;
  employeeNumber: string;
  revision: number;
};
export type Directory = { departments: Departments; canEdit: boolean; people: Person[] };
export type Detail = {
  person: Person;
  departmentPath: string[];
  managerChain: string[];
  directReports: string[];
  allReports: string[];
};

export function indexDirectory(directory: Directory) {
  type Node = { key: string; title: string; children: Node[]; count: number };
  const nodes = new Map(
    directory.departments.nodes.map((d) => [d.id, { key: d.id, title: d.name, children: [], count: 0 } as Node]),
  );
  const departments = new Map(directory.departments.nodes.map((d) => [d.id, d]));
  const roots: Node[] = [];
  for (const node of directory.departments.nodes) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    (parent?.children ?? roots).push(nodes.get(node.id)!);
  }
  const accounts = new Map(directory.people.map((p) => [p.id, p]));
  const reports = new Map<string, string[]>();
  for (const p of directory.people) {
    if (p.departmentId) {
      for (const id of departments.get(p.departmentId)?.fullPath ?? []) {
        const node = nodes.get(id);
        if (node) node.count++;
      }
    }
    if (p.managerId) {
      if (!reports.has(p.managerId)) reports.set(p.managerId, []);
      reports.get(p.managerId)!.push(p.id);
    }
  }
  function details(person: Person): Detail {
    const managerChain: string[] = [];
    let manager = person.managerId;
    const seen = new Set([person.id]);
    while (manager && !seen.has(manager)) {
      seen.add(manager);
      managerChain.push(manager);
      manager = accounts.get(manager)?.managerId ?? null;
    }
    const directReports = reports.get(person.id) ?? [];
    const all = new Set(directReports);
    for (const id of all) for (const child of reports.get(id) ?? []) all.add(child);
    const departmentPath = person.departmentId ? (departments.get(person.departmentId)?.fullPath ?? []) : [];
    return { person, departmentPath, managerChain, directReports, allReports: [...all] };
  }
  return { accounts, departments, roots, details };
}
