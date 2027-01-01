import tokens from "@/lib/server-tokens.generated.json" with { type: "json" };
export const FRAME_CONTROL = "__artifact_frame";
export const FRAMED_EXPRESSION = "window.__artifactFramed === true";

const SCRIPT = String.raw`(function(){
var VW=1280,VH=800,MAX_Y=5000,done=false;
function finish(){if(done)return;done=true;window.__artifactFramed=true;}
setTimeout(finish,8000);
function sleep(ms){return new Promise(function(r){setTimeout(r,ms);});}
function clear(c){return c===${JSON.stringify(tokens.clearPixel)}||c==="transparent";}
function styled(s){return !clear(s.backgroundColor)||s.borderTopWidth!=="0px"||s.boxShadow!=="none";}
function visible(el){var s=getComputedStyle(el);return s.visibility!=="hidden"&&s.display!=="none"&&Number(s.opacity)>0.05;}
function box(el){var r=el.getBoundingClientRect();return{x:r.left+scrollX,y:r.top+scrollY,w:r.width,h:r.height};}
function chrome(el){return !!el.closest("nav,footer,aside,[role=navigation],header[role=banner]");}
function pick(){
  var cands=[],all=document.querySelectorAll("body *");
  function add(el,kind,weight){
    if(!visible(el)||chrome(el))return;var b=box(el);
    if(b.w<120||b.h<90||b.y>MAX_Y)return;
    b.el=el;b.kind=kind;b.score=weight*Math.sqrt(Math.min(b.w,VW)*Math.min(b.h,VH*1.5))/(1+b.y/2600);cands.push(b);
  }
  document.querySelectorAll("svg").forEach(function(el){var m=el.querySelectorAll("path,rect,circle,line,polyline,polygon,text").length;if(m>=8)add(el,"chart",3+Math.min(m,200)/100);});
  document.querySelectorAll("canvas").forEach(function(el){add(el,"chart",3.2);});
  document.querySelectorAll("img,picture,video").forEach(function(el){var i=el.tagName==="IMG"?el:el.querySelector("img");if(i&&i.naturalWidth&&i.naturalWidth<64)return;add(el,"image",3);});
  document.querySelectorAll("iframe").forEach(function(el){add(el,"image",2.2);});
  document.querySelectorAll("table").forEach(function(el){var n=el.querySelectorAll("tr").length;if(n>=3)add(el,"table",1.6+Math.min(n,12)/20);});
  all.forEach(function(el){
    var r=el.getBoundingClientRect();
    if(r.width>=160&&r.width<=460&&r.height/r.width>=1.7&&r.height/r.width<=2.4){var s=getComputedStyle(el);if(parseFloat(s.borderTopLeftRadius)>=18&&styled(s))add(el,"device",3.5);}
    var kids=[].filter.call(el.children,function(k){return k.getBoundingClientRect().width>80&&visible(k);});
    if(kids.length<3||kids.length>24)return;
    var w0=Math.round(kids[0].getBoundingClientRect().width/10),same=0,tops={},rows=0,num=0,look=false;
    kids.forEach(function(k){var kr=k.getBoundingClientRect();if(Math.abs(Math.round(kr.width/10)-w0)<=2)same++;var t=Math.round(kr.top/20);if(!tops[t]){tops[t]=1;rows++;}if(/[\d%$€£₽]/.test((k.innerText||"").slice(0,40)))num++;if(!look&&styled(getComputedStyle(k)))look=true;});
    if(same/kids.length<0.75||rows===kids.length||!look)return;
    if(num/kids.length>0.6)add(el,"stats",2.4);else add(el,"grid",2);
  });
  cands.sort(function(a,b){return b.score-a.score;});
  var kept=[];
  cands.forEach(function(c){if(!kept.some(function(p){return p.el.contains(c.el)||c.el.contains(p.el);}))kept.push(c);});
  var pageH=Math.max(document.documentElement.scrollHeight,VH),best=null,best1=0,wins=[];
  [1,1.33,1.6].forEach(function(z){
    var ww=VW/z,wh=VH/z,xs=z===1?[0]:[0,(VW-ww)/2,VW-ww];
    for(var wy=0;wy<=Math.min(pageH-wh,MAX_Y);wy+=100)xs.forEach(function(wx){
      var v=0;
      kept.forEach(function(c){var ix=Math.max(0,Math.min(wx+ww,c.x+c.w)-Math.max(wx,c.x)),iy=Math.max(0,Math.min(wy+wh,c.y+c.h)-Math.max(wy,c.y)),shown=ix*iy/(c.w*Math.min(c.h,wh)||1);if(shown>0.15)v+=c.score*Math.pow(Math.min(1,shown),1.5);});
      v*=wy===0?1.3:1/(1+wy/6000);
      wins.push({x:wx,y:wy,z:z,v:v});if(z===1&&v>best1)best1=v;
    });
  });
  if(best1<=900)return null;
  wins.forEach(function(w){if(w.v>=best1*0.8&&(!best||w.z>best.z||(w.z===best.z&&w.v>best.v)))best=w;});
  return best;
}
function frame(){
  var f=pick();
  document.documentElement.setAttribute("data-artifact-frame",f?[Math.round(f.x),Math.round(f.y),f.z].join(","):"top");
  if(!f||(f.y===0&&f.z===1))return Promise.resolve();
  // Scroll there first so scroll-reveal content appears, then zoom the page onto the window.
  scrollTo(0,f.y);
  return sleep(700).then(function(){
    document.querySelectorAll("body *").forEach(function(el){var p=getComputedStyle(el).position;if(p==="fixed")el.style.position="absolute";else if(p==="sticky")el.style.position="static";});
    scrollTo(0,0);
    var h=document.documentElement;
    h.style.overflow="hidden";document.body.style.overflow="hidden";
    h.style.transformOrigin="0 0";
    h.style.transform="scale("+f.z+") translate("+(-f.x)+"px,"+(-f.y)+"px)";
  });
}
function start(){
  var fonts=document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve();
  Promise.race([fonts,sleep(3000)]).then(function(){return sleep(800);}).then(frame).catch(function(){}).then(function(){return sleep(150);}).then(finish);
}
if(document.readyState==="complete")start();else addEventListener("load",start);
})();`;

export function thumbnailFrameScript(parentOrigin?: string): string {
  const script = parentOrigin ? SCRIPT.replace("window.__artifactFramed=true;",
    `window.__artifactFramed=true;parent.postMessage("artifact-thumbnail-framed",${JSON.stringify(parentOrigin)});`) : SCRIPT;
  return `<script data-artifact-frame>${script}</script>`;
}
