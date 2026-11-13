export function wallTime(timestamp:number, zone:string) {
  const parts = new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(timestamp);
  const get=(type:string)=>parts.find(p=>p.type===type)!.value;
  return {date:`${get("year")}-${get("month")}-${get("day")}`,time:`${get("hour")}:${get("minute")}`};
}
export function instant(date:string,time:string,zone:string) {
  const target=Date.parse(`${date}T${time}:00Z`);
  if(!Number.isFinite(target)) throw new Error("Enter a valid date and time.");
  let value=target;
  for(let i=0;i<4;i++) { const wall=wallTime(value,zone); const delta=target-Date.parse(`${wall.date}T${wall.time}:00Z`); if(!delta) return value; value+=delta; }
  throw new Error("This time does not exist in the selected time zone. Choose another time.");
}
