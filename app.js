const $=s=>document.querySelector(s);
let pages=[],activeIndex=0,finalBlob=null,finalName="belge.pdf",cvReadyPromise=null,dragState=null,swipeState=null,activeCanvasImage=null,renderToken=0,suppressThumbClick=false;
const screens=["home","editor","done"];
function show(id){screens.forEach(x=>$("#"+x).classList.toggle("active",x===id));}
function toast(t){const e=$("#toast");e.textContent=t;e.style.display="block";clearTimeout(e._timer);e._timer=setTimeout(()=>e.style.display="none",3200);}
function setBusy(v){$("#loadingOverlay").classList.toggle("hidden",!v);}
function waitCV(){if(cvReadyPromise)return cvReadyPromise;cvReadyPromise=new Promise(resolve=>{const start=Date.now(),timer=setInterval(()=>{if(window.cv&&cv.Mat){clearInterval(timer);resolve(true);}else if(Date.now()-start>18000){clearInterval(timer);resolve(false);}},150);});return cvReadyPromise;}
function readFile(f){return new Promise((a,b)=>{const r=new FileReader();r.onload=()=>a(r.result);r.onerror=b;r.readAsDataURL(f);});}
function loadImage(u){return new Promise((a,b)=>{const im=new Image();im.onload=()=>a(im);im.onerror=b;im.src=u;});}
function distance(a,b){return Math.hypot(a.x-b.x,a.y-b.y);}
function orderPoints(p){const sums=p.map(x=>x.x+x.y),diffs=p.map(x=>x.y-x.x);return[p[sums.indexOf(Math.min(...sums))],p[diffs.indexOf(Math.min(...diffs))],p[sums.indexOf(Math.max(...sums))],p[diffs.indexOf(Math.max(...diffs))]];}
function fallbackCorners(w,h){return[{x:w*.025,y:h*.025},{x:w*.975,y:h*.025},{x:w*.975,y:h*.975},{x:w*.025,y:h*.975}];}

async function detectCorners(dataUrl){
 const ready=await waitCV();if(!ready)return{ok:false,corners:null,reason:"Görüntü işleme modülü yüklenemedi"};
 let mats=[];
 try{
  const im=await loadImage(dataUrl),scale=Math.min(1,1400/Math.max(im.width,im.height));
  const c=document.createElement("canvas");c.width=Math.max(1,Math.round(im.width*scale));c.height=Math.max(1,Math.round(im.height*scale));
  c.getContext("2d").drawImage(im,0,0,c.width,c.height);
  const src=cv.imread(c);mats.push(src);
  const gray=new cv.Mat(),blur=new cv.Mat();mats.push(gray,blur);
  cv.cvtColor(src,gray,cv.COLOR_RGBA2GRAY);cv.GaussianBlur(gray,blur,new cv.Size(5,5),0);
  const candidates=[];
  const passes=[
   (edge)=>cv.Canny(blur,edge,35,110),
   (edge)=>cv.Canny(blur,edge,60,160),
   (edge)=>cv.Canny(blur,edge,90,210)
  ];
  for(const pass of passes){
   const edge=new cv.Mat(),kernel=cv.getStructuringElement(cv.MORPH_RECT,new cv.Size(5,5)),contours=new cv.MatVector(),hier=new cv.Mat();
   mats.push(edge,kernel,contours,hier);
   pass(edge);cv.morphologyEx(edge,edge,cv.MORPH_CLOSE,kernel);cv.dilate(edge,edge,kernel);
   cv.findContours(edge,contours,hier,cv.RETR_LIST,cv.CHAIN_APPROX_SIMPLE);
   for(let i=0;i<contours.size();i++){
    const ct=contours.get(i),per=cv.arcLength(ct,true),area=Math.abs(cv.contourArea(ct));
    if(area>c.width*c.height*.012&&area<c.width*c.height*.985){
     for(const eps of [.018,.025,.032]){
      const ap=new cv.Mat();cv.approxPolyDP(ct,ap,eps*per,true);
      if(ap.rows===4&&cv.isContourConvex(ap)){
       const pts=[];for(let j=0;j<4;j++)pts.push({x:ap.intAt(j,0),y:ap.intAt(j,1)});
       const ordered=orderPoints(pts),top=distance(ordered[0],ordered[1]),bottom=distance(ordered[3],ordered[2]),left=distance(ordered[0],ordered[3]),right=distance(ordered[1],ordered[2]);
       const w=(top+bottom)/2,h=(left+right)/2,ratio=w/Math.max(1,h),quadArea=Math.abs(cv.contourArea(ap));
       if(ratio>.17&&ratio<5.8&&quadArea>c.width*c.height*.012){
        const edgePenalty=ordered.filter(p=>p.x<2||p.y<2||p.x>c.width-3||p.y>c.height-3).length*.055;
        const score=quadArea*(1-edgePenalty);
        candidates.push({pts:ordered,score,area:quadArea});
       }
      }
      ap.delete();
     }
    }
    ct.delete();
   }
  }
  if(!candidates.length)return{ok:false,corners:null,reason:"Otomatik köşe bulunamadı"};
  candidates.sort((a,b)=>b.score-a.score);
  const best=candidates[0],sx=im.width/c.width,sy=im.height/c.height;
  const corners=best.pts.map(p=>({x:p.x*sx,y:p.y*sy}));
  const ratio=best.area/(c.width*c.height);
  return{ok:true,corners,reason:ratio<.025?"Küçük belge algılandı":"Kenarlar algılandı"};
 }catch(err){console.error(err);return{ok:false,corners:null,reason:"Algılama tamamlanamadı"};}
 finally{mats.forEach(m=>{try{m.delete();}catch(e){}});}
}

async function warpFromCorners(dataUrl,corners){
 const ready=await waitCV();if(!ready)throw new Error("Görüntü işleme modülü hazır değil");
 let mats=[];
 try{
  const im=await loadImage(dataUrl),scale=Math.min(1,2200/Math.max(im.width,im.height));
  const c=document.createElement("canvas");c.width=Math.max(1,Math.round(im.width*scale));c.height=Math.max(1,Math.round(im.height*scale));
  c.getContext("2d").drawImage(im,0,0,c.width,c.height);
  const src=cv.imread(c);mats.push(src);
  const p=corners.map(q=>({x:q.x*scale,y:q.y*scale}));
  const [tl,tr,br,bl]=p;
  const w=Math.max(distance(br,bl),distance(tr,tl)),h=Math.max(distance(tr,br),distance(tl,bl));
  const outW=Math.max(120,Math.min(2400,Math.round(w))),outH=Math.max(120,Math.min(3200,Math.round(h)));
  const srcPts=cv.matFromArray(4,1,cv.CV_32FC2,[tl.x,tl.y,tr.x,tr.y,br.x,br.y,bl.x,bl.y]);
  const dstPts=cv.matFromArray(4,1,cv.CV_32FC2,[0,0,outW-1,0,outW-1,outH-1,0,outH-1]);
  const matrix=cv.getPerspectiveTransform(srcPts,dstPts),dst=new cv.Mat();mats.push(srcPts,dstPts,matrix,dst);
  cv.warpPerspective(src,dst,matrix,new cv.Size(outW,outH),cv.INTER_CUBIC,cv.BORDER_REPLICATE);
  const out=document.createElement("canvas");cv.imshow(out,dst);return out.toDataURL("image/jpeg",.93);
 }finally{mats.forEach(m=>{try{m.delete();}catch(e){}});}
}
async function applyFilter(dataUrl,mode="auto"){
 const im=await loadImage(dataUrl),scale=Math.min(1,2600/Math.max(im.width,im.height)),c=document.createElement("canvas");
 c.width=Math.max(1,Math.round(im.width*scale));c.height=Math.max(1,Math.round(im.height*scale));
 const ctx=c.getContext("2d",{willReadFrequently:true});ctx.drawImage(im,0,0,c.width,c.height);
 const image=ctx.getImageData(0,0,c.width,c.height),d=image.data;
 let sum=0,n=0;for(let i=0;i<d.length;i+=16){sum+=(d[i]+d[i+1]+d[i+2])/3;n++;}
 const avg=sum/Math.max(1,n),gain=avg<112?1.10:avg>210?.97:1.045;
 for(let i=0;i<d.length;i+=4){
  if(mode==="bw"){const y=.299*d[i]+.587*d[i+1]+.114*d[i+2],v=y>174?255:y<90?0:Math.round((y-90)*3.04);d[i]=d[i+1]=d[i+2]=v;}
  else if(mode==="gray"){const y=.299*d[i]+.587*d[i+1]+.114*d[i+2];d[i]=d[i+1]=d[i+2]=y;}
  else if(mode==="auto"){for(let k=0;k<3;k++)d[i+k]=Math.max(0,Math.min(255,(d[i+k]-avg)*gain+avg+2));}
 }
 ctx.putImageData(image,0,0);return c.toDataURL("image/jpeg",.92);
}

async function preparePage(page){
 setBusy(true);
 try{
  const warped=await warpFromCorners(page.original,page.corners);
  page.base=warped;page.processed=await applyFilter(warped,page.filter||"auto");
  page.needsManual=false;renderThumbs();renderActive();
 }catch(e){console.error(e);toast("Kırpma uygulanamadı. Köşeleri yeniden kontrol et.");}
 finally{setBusy(false);}
}
async function addFiles(fileList){
 const files=[...fileList].filter(f=>f.type.startsWith("image/"));if(!files.length)return;
 for(const f of files){
  try{
   setBusy(true);const original=await readFile(f),im=await loadImage(original),d=await detectCorners(original);
   const corners=d.ok?d.corners:fallbackCorners(im.width,im.height);
   const page={original,originalNaturalWidth:im.naturalWidth,originalNaturalHeight:im.naturalHeight,corners,filter:"auto",detected:d.ok,reason:d.reason,base:original,processed:original,needsManual:!d.ok};
   pages.push(page);activeIndex=pages.length-1;
   try{const warped=await warpFromCorners(original,corners);page.base=warped;page.processed=await applyFilter(warped,"auto");}
   catch(e){console.warn(e);page.base=original;page.processed=await applyFilter(original,"auto");}
  }catch(e){console.error(e);toast("Bir fotoğraf okunamadı.");}
  finally{setBusy(false);}
 }
 renderAll();show("editor");
}
function renderAll(){renderActive();renderThumbs();}
function drawCanvasOverlay(){
 const p=pages[activeIndex],canvas=$("#previewCanvas");
 if(!p||!activeCanvasImage)return;
 const ctx=canvas.getContext("2d");ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(activeCanvasImage,0,0,canvas.width,canvas.height);
 const sx=canvas.width/(p.originalNaturalWidth||canvas.width),sy=canvas.height/(p.originalNaturalHeight||canvas.height);
 const pts=p.corners.map(q=>({x:q.x*sx,y:q.y*sy}));
 ctx.save();ctx.beginPath();pts.forEach((q,i)=>i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y));ctx.closePath();
 ctx.fillStyle="rgba(32,132,220,.12)";ctx.fill();ctx.strokeStyle="#1687e8";ctx.lineWidth=Math.max(3,canvas.width/330);ctx.setLineDash([canvas.width/130,canvas.width/210]);ctx.stroke();ctx.setLineDash([]);
 pts.forEach((q,i)=>{ctx.beginPath();ctx.arc(q.x,q.y,Math.max(10,canvas.width/48),0,Math.PI*2);ctx.fillStyle="#1687e8";ctx.fill();ctx.lineWidth=3;ctx.strokeStyle="#fff";ctx.stroke();ctx.fillStyle="#fff";ctx.font=`bold ${Math.max(11,canvas.width/75)}px sans-serif`;ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(String(i+1),q.x,q.y);});ctx.restore();
}
function renderActive(){
 if(!pages.length){show("home");return;}
 activeIndex=Math.max(0,Math.min(activeIndex,pages.length-1));
 const p=pages[activeIndex],canvas=$("#previewCanvas"),im=new Image(),token=++renderToken;
 $("#pageCount").textContent=(activeIndex+1)+" / "+pages.length;
 $("#activeLabel").textContent=`Sayfa ${activeIndex+1} · ${p.detected?"Köşeleri kontrol et":"Elle ayar önerilir"}`;
 $("#detectStatus").textContent=p.detected?"Otomatik kenar algılandı. Gerekirse mavi köşeleri düzelt.":(p.reason||"Otomatik algılama başarısız; köşeleri elle belirle.");
 $("#filterSelect").value=p.filter||"auto";
 im.onload=()=>{
  if(token!==renderToken||pages[activeIndex]!==p)return;
  const s=Math.min(1,1450/Math.max(im.naturalWidth,im.naturalHeight));
  canvas.width=Math.max(1,Math.round(im.naturalWidth*s));canvas.height=Math.max(1,Math.round(im.naturalHeight*s));
  activeCanvasImage=im;drawCanvasOverlay();
 };
 im.src=p.original;
 $("#prevPage").disabled=activeIndex===0;$("#nextPage").disabled=activeIndex===pages.length-1;
}
function renderThumbs(){
 const strip=$("#thumbs");strip.innerHTML="";
 pages.forEach((p,i)=>{
  const el=document.createElement("div");el.className="thumb"+(i===activeIndex?" active":"");el.dataset.index=i;
  const im=document.createElement("img");im.src=p.processed;im.alt=`Sayfa ${i+1}`;
  const num=document.createElement("div");num.className="num";num.textContent=`Sayfa ${i+1}`;
  const grip=document.createElement("div");grip.className="grip";grip.textContent="⠿";grip.setAttribute("aria-label","Sıralamak için tut");
  el.append(im,num,grip);
  el.addEventListener("click",()=>{if(!suppressThumbClick){activeIndex=i;renderAll();}});
  grip.addEventListener("pointerdown",thumbDown);
  strip.append(el);
 });
}
function thumbDown(e){
 if(e.button!==undefined&&e.button!==0)return;
 const el=e.currentTarget.closest(".thumb"),index=Number(el.dataset.index);
 dragState={start:index,target:index,x:e.clientX,y:e.clientY,moved:false,element:el};
 document.addEventListener("pointermove",thumbMove);document.addEventListener("pointerup",thumbUp,{once:true});
}
function thumbMove(e){
 if(!dragState)return;
 if(Math.hypot(e.clientX-dragState.x,e.clientY-dragState.y)>12)dragState.moved=true;
 if(dragState.moved){
  dragState.element.classList.add("dragging");
  const target=document.elementFromPoint(e.clientX,e.clientY)?.closest(".thumb");
  if(target)dragState.target=Number(target.dataset.index);
 }
}
function thumbUp(e){
 document.removeEventListener("pointermove",thumbMove);
 if(!dragState)return;
 const d=dragState;d.element.classList.remove("dragging");
 if(d.moved){suppressThumbClick=true;setTimeout(()=>suppressThumbClick=false,180);}
 if(d.moved&&d.target!==d.start){
  const [item]=pages.splice(d.start,1);pages.splice(d.target,0,item);
  if(activeIndex===d.start)activeIndex=d.target;
  else if(d.start<activeIndex&&d.target>=activeIndex)activeIndex--;
  else if(d.start>activeIndex&&d.target<=activeIndex)activeIndex++;
  renderAll();toast("Sayfa sırası değiştirildi.");
 }else if(!d.moved){activeIndex=d.start;renderAll();}
 dragState=null;
}
function canvasPoint(e){
 const c=$("#previewCanvas"),r=c.getBoundingClientRect();
 return{x:(e.clientX-r.left)*c.width/r.width,y:(e.clientY-r.top)*c.height/r.height};
}
$("#previewCanvas").addEventListener("pointerdown",e=>{
 if(!pages.length)return;
 const p=pages[activeIndex],pt=canvasPoint(e),im=$("#previewCanvas");
 const sx=im.width/(p.originalNaturalWidth||im.width),sy=im.height/(p.originalNaturalHeight||im.height);
 const pts=p.corners.map(q=>({x:q.x*sx,y:q.y*sy}));
 let nearest=-1,best=Infinity;pts.forEach((q,i)=>{const d=distance(q,pt);if(d<best){best=d;nearest=i;}});
 if(best<Math.max(28,im.width*.055)){
  e.preventDefault();im.setPointerCapture(e.pointerId);swipeState={type:"corner",index:nearest};
 }else{swipeState={type:"swipe",x:e.clientX,y:e.clientY};}
});
$("#previewCanvas").addEventListener("pointermove",e=>{
 if(!swipeState||swipeState.type!=="corner")return;
 const p=pages[activeIndex],pt=canvasPoint(e),canvas=$("#previewCanvas"),sx=canvas.width/(p.originalNaturalWidth||canvas.width),sy=canvas.height/(p.originalNaturalHeight||canvas.height);
 p.corners[swipeState.index]={x:Math.max(0,Math.min(p.originalNaturalWidth,pt.x/sx)),y:Math.max(0,Math.min(p.originalNaturalHeight,pt.y/sy))};
 drawCanvasOverlay();
});
$("#previewCanvas").addEventListener("pointerup",async e=>{
 if(!swipeState)return;const st=swipeState;swipeState=null;
 if(st.type==="corner"){await preparePage(pages[activeIndex]);toast("Köşe ayarı uygulandı.");}
 else{const dx=e.clientX-st.x;if(Math.abs(dx)>55){activeIndex=Math.max(0,Math.min(pages.length-1,activeIndex+(dx<0?1:-1)));renderAll();}}
});
$("#previewCanvas").addEventListener("pointercancel",()=>{swipeState=null;});
$("#prevPage").onclick=()=>{if(activeIndex>0){activeIndex--;renderAll();}};
$("#nextPage").onclick=()=>{if(activeIndex<pages.length-1){activeIndex++;renderAll();}};
$("#autoDetect").onclick=async()=>{const p=pages[activeIndex];setBusy(true);const d=await detectCorners(p.original);setBusy(false);if(d.ok){p.corners=d.corners;p.detected=true;p.reason=d.reason;await preparePage(p);toast("Belge kenarları yeniden algılandı.");}else{p.detected=false;p.reason=d.reason;renderActive();toast("Otomatik algılama bulamadı. Köşeleri elle sürükleyebilirsin.");}};
$("#resetCorners").onclick=async()=>{const p=pages[activeIndex],im=await loadImage(p.original);p.corners=fallbackCorners(im.naturalWidth,im.naturalHeight);p.originalNaturalWidth=im.naturalWidth;p.originalNaturalHeight=im.naturalHeight;p.detected=false;p.reason="Köşeler varsayılan alana sıfırlandı";await preparePage(p);};
$("#filterSelect").onchange=async e=>{const p=pages[activeIndex];p.filter=e.target.value;p.processed=await applyFilter(p.base,p.filter);renderThumbs();};
$("#cameraInput").onchange=e=>{addFiles(e.target.files);e.target.value="";};
$("#pickInput").onclick=()=>$("#galleryInput").click();
$("#galleryInput").onchange=e=>{addFiles(e.target.files);e.target.value="";};
$("#addMore").onclick=()=>$("#cameraInput").click();
$("#addAnother").onclick=()=>$("#cameraInput").click();
$("#backBtn").onclick=()=>show("home");
$("#makePdf").onclick=async()=>{
 if(!pages.length)return toast("Önce sayfa ekle.");
 if(!window.PDFLib)return toast("PDF kütüphanesi yüklenemedi. İnternet bağlantını kontrol et.");
 try{
  $("#makePdf").disabled=true;$("#makePdf").textContent="PDF hazırlanıyor…";const pdf=await PDFLib.PDFDocument.create();
  for(const p of pages){const imgBytes=await(await fetch(p.processed)).arrayBuffer(),jpg=await pdf.embedJpg(imgBytes),land=jpg.width>jpg.height,pw=land?841.89:595.28,ph=land?595.28:841.89,page=pdf.addPage([pw,ph]),s=Math.min((pw-36)/jpg.width,(ph-36)/jpg.height),w=jpg.width*s,h=jpg.height*s;page.drawImage(jpg,{x:(pw-w)/2,y:(ph-h)/2,width:w,height:h});}
  const bytes=await pdf.save();finalBlob=new Blob([bytes],{type:"application/pdf"});finalName="Belge_"+new Date().toISOString().slice(0,10)+".pdf";$("#pdfInfo").textContent=pages.length+" sayfa • "+(finalBlob.size/1024).toFixed(0)+" KB";show("done");
 }catch(err){console.error(err);toast("PDF oluşturulamadı.");}
 finally{$("#makePdf").disabled=false;$("#makePdf").textContent="PDF oluştur";}
};
$("#downloadPdf").onclick=()=>{if(!finalBlob)return;const a=document.createElement("a"),u=URL.createObjectURL(finalBlob);a.href=u;a.download=finalName;a.click();setTimeout(()=>URL.revokeObjectURL(u),3000);};
$("#sharePdf").onclick=async()=>{if(!finalBlob)return;const f=new File([finalBlob],finalName,{type:"application/pdf"});if(navigator.canShare?.({files:[f]})){try{await navigator.share({files:[f],title:"Taranan belge"});}catch(e){}}else{$("#downloadPdf").click();toast("PDF indirildi. Dosyalar'dan paylaşabilirsin.");}};
$("#newDoc").onclick=()=>{pages=[];activeIndex=0;finalBlob=null;renderAll();show("home");};
if("serviceWorker"in navigator&&location.protocol.startsWith("http"))window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));
