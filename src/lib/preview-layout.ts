import tokens from "@/lib/server-tokens.generated.json" with { type: "json" };
import { config } from "@/lib/config";
import { PREVIEW_HTML_CSP, THUMBNAIL_HEIGHT, THUMBNAIL_WIDTH } from "@/lib/thumbnails";

const CHECK_TIMEOUT_MS = 20_000; // Chromium may first have to start.
const MAX_PROBLEMS = 8;
const MIN_TEXT_PX = 24;
const HERO_TEXT_PX = 64;

export type PreviewLayout = { checked: true; problems: string[] } | { checked: false; reason: string };

function checkScript(): string {
  return `(function(){
var W=${THUMBNAIL_WIDTH},H=${THUMBNAIL_HEIGHT},MIN=${MIN_TEXT_PX},HERO=${HERO_TEXT_PX},out=[],boxes=[],small=0;
function add(s){if(out.indexOf(s)<0)out.push(s);}
function core(b){var h=b.bottom-b.top;return{left:b.left,right:b.right,top:b.top+h*0.2,bottom:b.bottom-h*0.2};}
function run(){
var walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
while(walker.nextNode()){
var n=walker.currentNode,t=n.textContent.trim();if(!t)continue;
var el=n.parentElement,s=getComputedStyle(el);
if(s.visibility==="hidden"||Number(s.opacity)===0||s.display==="none")continue;
var r=document.createRange();r.selectNodeContents(n);
var rects=Array.prototype.filter.call(r.getClientRects(),function(x){return x.width>1&&x.height>1;});
if(!rects.length)continue;
var box=rects.reduce(function(a,b){return{left:Math.min(a.left,b.left),top:Math.min(a.top,b.top),right:Math.max(a.right,b.right),bottom:Math.max(a.bottom,b.bottom)};});
var label=JSON.stringify(t.slice(0,28));
if(box.left<-1||box.top<-1||box.right>W+1||box.bottom>H+1)add("text leaves the frame: "+label);
if(parseFloat(s.fontSize)<MIN)small++;
if(parseFloat(s.fontSize)>=HERO){var lines={};rects.forEach(function(x){var k=Math.round(x.top);lines[k]=(lines[k]||0)+x.width;});
var keys=Object.keys(lines).map(Number).sort(function(a,b){return a-b;}),widths=keys.map(function(k){return lines[k];});
if(keys.length>1&&widths[widths.length-1]<0.25*Math.max.apply(null,widths))add("large text wraps onto a stray short line: "+label);}
for(var a=el;a&&a!==document.body&&a!==document.documentElement;a=a.parentElement){
var as=getComputedStyle(a),clips=/hidden|clip/.test(as.overflow+as.overflowX+as.overflowY),
boxed=as.backgroundColor!==${JSON.stringify(tokens.clearPixel)}||as.backgroundImage!=="none"||parseFloat(as.borderTopWidth)>0;
if(!clips&&!boxed)continue;
var ar=a.getBoundingClientRect();if(ar.width>=W-1&&ar.height>=H-1)break;
if(box.left<ar.left-1||box.right>ar.right+1||box.top<ar.top-1||box.bottom>ar.bottom+1)add("text "+(clips?"is clipped":"spills out of its box")+": "+label);
break;}
var y=(box.top+box.bottom)/2,covered=0,pts=0;
[0.2,0.5,0.8].forEach(function(f){var x=box.left+(box.right-box.left)*f;if(x<=0||y<=0||x>=W||y>=H)return;pts++;
var top=document.elementFromPoint(x,y);if(top&&top!==el&&!el.contains(top)&&!top.contains(el)&&top.textContent.trim()==="")covered++;});
if(pts&&covered>=2)add("a shape covers text: "+label);
boxes.push({box:box,label:label,el:el});}
for(var i=0;i<boxes.length;i++)for(var j=i+1;j<boxes.length;j++){
if(boxes[i].el.contains(boxes[j].el)||boxes[j].el.contains(boxes[i].el))continue;
var p=core(boxes[i].box),q=core(boxes[j].box),ix=Math.min(p.right,q.right)-Math.max(p.left,q.left),iy=Math.min(p.bottom,q.bottom)-Math.max(p.top,q.top);
if(ix>2&&iy>2){var area=Math.min((p.right-p.left)*(p.bottom-p.top),(q.right-q.left)*(q.bottom-q.top));
if(ix*iy/area>0.15)add("text overlaps text: "+boxes[i].label+" / "+boxes[j].label);}}
if(small)add(small+" text "+(small===1?"run is":"runs are")+" under "+MIN+"px and will be unreadable on a feed card");
}
try{run();}catch(e){add("check failed: "+e.message);}
document.title="layout:"+JSON.stringify(out.slice(0,${MAX_PROBLEMS}));
window.__previewLayoutChecked=true;
})();`;
}

export function pdfTitle(pdf: Uint8Array): string | null {
  const text = new TextDecoder("latin1").decode(pdf);
  const hex = /\/Title\s*<FEFF([0-9A-Fa-f]*)>/.exec(text);
  if (hex) {
    const bytes = hex[1].match(/.{4}/g) ?? [];
    return String.fromCharCode(...bytes.map(unit => parseInt(unit, 16)));
  }
  const literal = /\/Title\s*\(((?:\\.|[^\\)])*)\)/.exec(text);
  return literal ? literal[1].replace(/\\(.)/g, "$1") : null;
}

export async function checkPreviewLayout(html: string): Promise<PreviewLayout> {
  if (!config.gotenbergUrl) return { checked: false, reason: "no renderer is configured on this server" };
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const csp = `${PREVIEW_HTML_CSP}; script-src 'nonce-${nonce}'`;
  const page = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}">${html.replace(/^﻿?\s*(<!doctype[^>]*>)?/i, "")}<script nonce="${nonce}">${checkScript()}</script>`;
  const form = new FormData();
  form.append("files", new Blob([page], { type: "text/html" }), "index.html");
  form.set("paperWidth", String(THUMBNAIL_WIDTH / 96));
  form.set("paperHeight", String(THUMBNAIL_HEIGHT / 96));
  for (const side of ["marginTop", "marginBottom", "marginLeft", "marginRight"]) form.set(side, "0");
  form.set("printBackground", "true");
  form.set("waitForExpression", "window.__previewLayoutChecked === true");
  try {
    const response = await fetch(`${config.gotenbergUrl}/forms/chromium/convert/html`, { method: "POST", body: form, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
    if (!response.ok) return { checked: false, reason: `renderer answered ${response.status}` };
    const title = pdfTitle(new Uint8Array(await response.arrayBuffer()));
    if (!title?.startsWith("layout:")) return { checked: false, reason: "the check did not report" };
    const problems = JSON.parse(title.slice("layout:".length)) as unknown;
    return Array.isArray(problems) ? { checked: true, problems: problems.map(String) } : { checked: false, reason: "the check did not report" };
  } catch (error) {
    return { checked: false, reason: (error as Error).name === "TimeoutError" ? "the check timed out" : "the renderer could not be reached" };
  }
}
