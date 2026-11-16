/** Host adaptation of Omni temporal fields. Selection/focus are owned by Calendar/Select/Popover. */
import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "./select";
const pad=(value:number)=>String(value).padStart(2,"0");
const dateValue=(date:Date)=>`${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}`;
export function DatePicker({id,label,value,onChange,disabled=false}:{id?:string;label:string;value:string;onChange:(value:string)=>void;disabled?:boolean}) {
  const [open,setOpen]=useState(false);
  const parsed=/^\d{4}-\d{2}-\d{2}$/.test(value)?new Date(`${value}T12:00:00`):undefined;
  const selected=parsed&&Number.isFinite(parsed.getTime())?parsed:undefined;
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger render={<Button id={id} type="button" variant="outline" className="w-full justify-between" disabled={disabled} aria-label={label}/>}>{value||"Select date"}<CalendarDays data-icon="inline-end" aria-hidden="true"/></PopoverTrigger>
    <PopoverContent align="start" className="w-auto max-w-[calc(100vw-2rem)] p-2">
      <PopoverHeader className="sr-only"><PopoverTitle>{label}</PopoverTitle></PopoverHeader>
      <Calendar mode="single" selected={selected} defaultMonth={selected} onSelect={date=>{onChange(date?dateValue(date):"");setOpen(false);}} autoFocus disabled={disabled}/>
      <div className="flex items-center justify-between gap-2"><Button type="button" variant="ghost" onClick={()=>{onChange("");setOpen(false);}}>Clear</Button><Button type="button" variant="ghost" onClick={()=>{onChange(dateValue(new Date()));setOpen(false);}}>Today</Button></div>
    </PopoverContent>
  </Popover>;
}
function Part({id,label,value,values,onChange,disabled,placeholder}:{id?:string;label:string;placeholder?:string;value:string;values:{value:string;label:string}[];onChange:(value:string)=>void;disabled?:boolean}) {
  return <Select value={value} onValueChange={onChange} disabled={disabled}><SelectTrigger id={id} aria-label={label}><SelectValue placeholder={placeholder??label}/></SelectTrigger><SelectContent position="popper"><SelectGroup>{values.map(option=><SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectGroup></SelectContent></Select>;
}
export function TimePicker({id,label,value,onChange,disabled}:{id?:string;label:string;value:string;onChange:(value:string)=>void;disabled?:boolean}) {
  const valid=/^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  const [hour,minute]=valid?value.split(":"):["",""];
  return <div role="group" aria-label={label} className="flex min-w-0 items-center gap-2" data-omni-control="time">
    <Part id={id} label={`${label} hour (24-hour)`} placeholder="Hour" value={hour} values={Array.from({length:24},(_,i)=>({value:pad(i),label:pad(i)}))} onChange={next=>onChange(`${next}:${minute||"00"}`)} disabled={disabled}/>
    <span aria-hidden="true">:</span>
    <Part label={`${label} minute`} placeholder="Minute" value={minute} values={Array.from({length:60},(_,i)=>({value:pad(i),label:pad(i)}))} onChange={next=>onChange(`${hour||"00"}:${next}`)} disabled={disabled}/>
  </div>;
}
export function MonthPicker({id,label,value,onChange,allowPresent=false,disabled}:{id?:string;label:string;value:string|null;onChange:(value:string|null)=>void;allowPresent?:boolean;disabled?:boolean}) {
  const match=value?.match(/^(\d{4})(?:-(\d{2}))?/);
  const year=match?.[1]??"",month=match?.[2]??"";
  const present=allowPresent&&value===null;
  const today=new Date().getFullYear();
  const years=Array.from({length:today+11-Math.min(1900,Number(year)||1900)},(_,i)=>today+10-i);
  return <div className="flex min-w-0 flex-col gap-2" data-omni-control="month">
    <div role="group" aria-label={label} className="flex min-w-0 gap-2">
      <Part id={id} label={label} placeholder="Month" value={present?"present":month} values={[...(allowPresent?[{value:"present",label:"Present"}]:[]),...Array.from({length:12},(_,i)=>({value:pad(i+1),label:new Intl.DateTimeFormat("en",{month:"long"}).format(new Date(2000,i,1))}))]} onChange={next=>onChange(next==="present"?null:`${year||today}-${next}`)} disabled={disabled}/>
      {!present&&<Part label={`${label} year`} placeholder="Year" value={year} values={years.map(y=>({value:String(y),label:String(y)}))} onChange={next=>onChange(`${next}-${month||"01"}`)} disabled={disabled}/>}
    </div>
    {value!==null&&value!==""&&<Button type="button" variant="ghost" className="self-start" disabled={disabled} onClick={()=>onChange("")}>Clear</Button>}
  </div>;
}
export function DateTimePicker({id,label,value,onChange}:{id?:string;label:string;value:string;onChange:(value:string)=>void}) {
  const [date,time]=value.split("T");
  return <div className="flex flex-col gap-2"><DatePicker id={id} label={`${label} date`} value={date||""} onChange={next=>onChange(next?`${next}T${time||"09:00"}`:"")}/><TimePicker label={`${label} time`} value={time||""} onChange={next=>onChange(`${date||dateValue(new Date())}T${next}`)}/></div>;
}
