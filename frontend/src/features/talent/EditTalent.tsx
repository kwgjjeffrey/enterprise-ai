import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { SchemaForm } from "@/components/schema-fields";
import { WorkflowHeader } from "@/components/workflow";
import { request, send, useApi } from "@/lib/api";
import { usePageForm } from "@/lib/pages/use-form";
import { PageError } from "./shared";
import type { TalentDetail } from "./api";
import { talentCreatePage,talentEditPage } from "./schema";
export function EditTalent() {
  const { id } = useParams();
  const profile = useApi<TalentDetail>(id ? "/api/talent/" + id : null);
  const navigate = useNavigate();
  const { hash } = useLocation();
  const form = usePageForm({page:id?talentEditPage:talentCreatePage,view:"main", initial:profile.data?{...profile.data}: {},ready:!profile.loading,error:profile.error,
    actions:{save:async values=>{
      const {id:_id,...draft}=values;
      const result=await send<TalentDetail>(id?"/api/talent/"+id:"/api/talent",id?"PUT":"POST",draft);
      await request("/api/talent/"+result.id);
      navigate("/talent/"+result.id+window.location.hash,{replace:true});
      return {id:result.id};
    }},
  });
  return <div className="talent-content workflow-page"><WorkflowHeader title={id?"Edit Talent":"New Talent"} />
    {profile.loading?<p role="status">Loading Talent…</p>:profile.error?<PageError message={profile.error} retry={profile.retry}/>:<Card><CardContent>
      <SchemaForm controller={form} label={id?"Save changes":"Create Talent"}/>
    </CardContent></Card>}
  </div>;
}
