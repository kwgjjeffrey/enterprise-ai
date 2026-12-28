import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";
import { SchemaForm } from "@/components/schema-fields";
import { WorkflowHeader } from "@/components/workflow";
import { request, send, useApi } from "@/lib/api";
import { usePageForm } from "@/lib/pages/use-form";
import { accept } from "@/lib/pages/contract";
import { PageError } from "./shared";
import type { TalentDetail } from "./api";
import { talentCreatePage,talentEditPage } from "./schema";
export function EditTalent() {
  const { id } = useParams();
  const profile = useApi<TalentDetail>(id ? "/api/talent/" + id : null);
  const navigate = useNavigate();
  const { hash } = useLocation();
  const upload = useRef<AbortController | null>(null);
  const [parsing,setParsing] = useState(false);
  const [parseError,setParseError] = useState("");
  const [parseStatus,setParseStatus] = useState("");
  useEffect(()=>()=>{upload.current?.abort();upload.current=null;},[]);
  const form = usePageForm({page:id?talentEditPage:talentCreatePage,view:"main", initial:profile.data?{...profile.data}: {},ready:!profile.loading,error:profile.error,
    actions:{save:async values=>{
      if(upload.current)throw new Error("Wait for resume parsing to finish.");
      const {id:_id,...draft}=values;
      const result=await send<TalentDetail>(id?"/api/talent/"+id:"/api/talent",id?"PUT":"POST",draft);
      await request("/api/talent/"+result.id);
      navigate("/recruitment/talent/"+result.id+window.location.hash,{replace:true});
      return {id:result.id};
    }},
    preparePatch:patch=>{if(upload.current)throw new Error("Wait for resume parsing to finish.");return patch;},
  });
  async function parseResume(file:File) {
    if(upload.current||form.pending)return;
    setParseError("");setParseStatus("");
    if(file.size>20*1024*1024){setParseError("Choose a resume up to 20 MB.");return;}
    const controller=new AbortController();upload.current=controller;setParsing(true);
    try {
      const body=new FormData();body.append("file",file);
      const parsed=await request<{name:string;phoneE164:string;email:string;location:string;resume:TalentDetail["resume"]}>("/api/talent/parse-resume",{method:"POST",body,signal:controller.signal,timeoutMs:180000,invalidate:false});
      if(upload.current!==controller||controller.signal.aborted)return;
      upload.current=null;
      const contacts=Object.fromEntries(Object.entries(parsed).filter(([key,value])=>key!=="resume"&&typeof value==="string"&&value.trim()));
      const patch={...contacts,resume:parsed.resume};
      accept(form.view,form.values,patch);
      form.change(patch);
      setParseStatus("Resume parsed. Review the details below before creating Talent.");
    } catch(error) {
      if(!controller.signal.aborted)setParseError(error instanceof Error?error.message:"Unable to parse this resume.");
    } finally {
      if(upload.current===controller)upload.current=null;
      if(!controller.signal.aborted)setParsing(false);
    }
  }
  return <div className="talent-content workflow-page"><WorkflowHeader title={id?"Edit Talent":"New Talent"} />
    {!id&&<Card><CardContent className="workflow-form workflow-inset">
      <Field><FieldLabel htmlFor="talent-resume-upload">Upload resume</FieldLabel>
        <Input id="talent-resume-upload" type="file" accept=".pdf,.doc,.docx,.odt,.rtf,.txt,.html,.htm,.png,.jpg,.jpeg,.webp,.bmp,.tif,.tiff" disabled={parsing||form.pending} aria-describedby="talent-resume-upload-help" onChange={event=>{const file=event.target.files?.[0];event.target.value="";if(file)void parseResume(file);}}/>
      </Field>
      <p id="talent-resume-upload-help" className="text-sm text-muted-foreground">Upload a document or image to fill this form. Up to 20 MB and 10 pages.</p>
      {parsing&&<div className="workflow-actions"><p role="status" aria-live="polite">Parsing resume…</p><Button type="button" variant="ghost" onClick={()=>{upload.current?.abort();upload.current=null;setParsing(false);setParseStatus("You can continue entering details.");}}>Cancel upload</Button></div>}
      {parseStatus&&<p role="status" aria-live="polite">{parseStatus}</p>}
      {parseError&&<p role="alert" className="workflow-error">{parseError}</p>}
    </CardContent></Card>}
    {profile.loading?<p role="status">Loading Talent…</p>:profile.error?<PageError message={profile.error} retry={profile.retry}/>:<Card><CardContent>
      <fieldset disabled={parsing} className="contents"><SchemaForm controller={form} label={id?"Save changes":"Create Talent"}/></fieldset>
    </CardContent></Card>}
  </div>;
}
import { useEffect, useRef, useState } from "react";
