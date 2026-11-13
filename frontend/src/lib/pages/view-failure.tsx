import { usePageForm } from "./use-form";
import type { PageSchema } from "./schema";
/** Keep failed views observable; a 404 must not masquerade as a transport timeout. */
export function ViewFailure({page,view,error}:{page:PageSchema;view:string;error:string}) {
  usePageForm({page,view,error,ready:false,actions:{}});
  return null;
}
