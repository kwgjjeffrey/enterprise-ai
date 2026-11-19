/** Keep transport items intact; only adjacent tool-only messages share a disclosure. */
export function groupToolMessages<T extends {id:string;role:string;content:readonly {type:string}[]}>(messages:readonly T[]):T[] {
  const output:T[]=[];
  const tools=(message:T)=>message.role==='assistant'&&message.content.length>0&&message.content.every(part=>part.type==='tool-call');
  for(const message of messages){
    const previous=output.at(-1);
    if(previous&&tools(previous)&&tools(message))output[output.length-1]={...previous,content:[...previous.content,...message.content]};
    else output.push(message);
  }
  return output;
}

export const IMAGE_TYPES=['image/png','image/jpeg','image/gif','image/webp'];
export const IMAGE_BYTES=8*1024*1024;
export const IMAGE_TOTAL_BYTES=20*1024*1024;
export const IMAGE_COUNT=4;
export function assertImageFile(file:Pick<File,'type'|'size'>){
  if(!IMAGE_TYPES.includes(file.type))throw new Error('Choose a PNG, JPEG, GIF or WebP image.');
  if(file.size>IMAGE_BYTES)throw new Error('Each image must be 8 MB or smaller.');
}
export function imageInput(message:{attachments?:readonly {content?:readonly {type:string;image?:string;filename?:string}[]}[];content:readonly {type:string;text?:string;image?:string;filename?:string}[]}){
  const parts=[...message.content,...(message.attachments??[]).flatMap(attachment=>attachment.content??[])];
  const images=parts.filter(part=>part.type==='image').map(part=>({url:part.image??'',name:part.filename??'Pasted image'}));
  let bytes=0;
  if(images.length>IMAGE_COUNT)throw new Error('Send up to 4 images at a time.');
  for(const {url} of images){
    if(!/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]*={0,2}$/.test(url))throw new Error('This image could not be prepared. Remove it and paste it again.');
    const encoded=url.slice(url.indexOf(',')+1),size=Math.floor(encoded.length*3/4)-(encoded.endsWith('==')?2:encoded.endsWith('=')?1:0);
    if(!size)throw new Error('This image is empty. Remove it and paste it again.');
    if(size>IMAGE_BYTES)throw new Error('Each image must be 8 MB or smaller.');
    bytes+=size;
  }
  if(bytes>IMAGE_TOTAL_BYTES)throw new Error('Images must total 20 MB or less.');
  return images;
}
