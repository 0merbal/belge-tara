const $=s=>document.querySelector(s);
let pages=[],activeIndex=0,finalBlob=null,finalName="belge.pdf",cvReadyPromise=null,dragState=null,swipeState=null,activeCanvasImage=null,renderToken=0,suppressThumbClick=false;
const screens=["home","editor","filterScreen","cropScreen","done"];
function show(id){screens.forEach(x=>$("#"+x).classList.toggle("active",x===id));document.body.classList.toggle("editor-mode",id==="editor");document.querySelector("main").classList.toggle("editor-mode",id==="editor");}
function toast(t){const e=$("#toast");e.textContent=t;e.style.display="block";clearTimeout(e._timer);e._timer=setTimeout(()=>e.style.display="none",3200);}
function setBusy(v){const el=$("#loadingOverlay");if(el)el.classList.toggle("hidden",!v);}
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
   (edge)=>cv.Canny(blur,edge,90,210),
   (edge)=>{cv.adaptiveThreshold(gray,edge,255,cv.ADAPTIVE_THRESH_GAUSSIAN_C,cv.THRESH_BINARY,31,11);cv.bitwise_not(edge,edge);}
  ];
  for(const pass of passes){
   const edge=new cv.Mat(),kernel=cv.getStructuringElement(cv.MORPH_RECT,new cv.Size(5,5)),contours=new cv.MatVector(),hier=new cv.Mat();
   mats.push(edge,kernel,contours,hier);
   pass(edge);cv.morphologyEx(edge,edge,cv.MORPH_CLOSE,kernel);cv.dilate(edge,edge,kernel);
   cv.findContours(edge,contours,hier,cv.RETR_LIST,cv.CHAIN_APPROX_SIMPLE);
   for(let i=0;i<contours.size();i++){
    const ct=contours.get(i),per=cv.arcLength(ct,true),area=Math.abs(cv.contourArea(ct));
    if(area>c.width*c.height*.006&&area<c.width*c.height*.985){
     for(const eps of [.018,.025,.032]){
      const ap=new cv.Mat();cv.approxPolyDP(ct,ap,eps*per,true);
      if(ap.rows===4&&cv.isContourConvex(ap)){
       const pts=[];for(let j=0;j<4;j++)pts.push({x:ap.intAt(j,0),y:ap.intAt(j,1)});
       const ordered=orderPoints(pts),top=distance(ordered[0],ordered[1]),bottom=distance(ordered[3],ordered[2]),left=distance(ordered[0],ordered[3]),right=distance(ordered[1],ordered[2]);
       const w=(top+bottom)/2,h=(left+right)/2,ratio=w/Math.max(1,h),quadArea=Math.abs(cv.contourArea(ap));
       if(ratio>.28&&ratio<3.6&&quadArea>c.width*c.height*.006){
        const nearFrame=ordered.filter(p=>p.x<c.width*.035||p.y<c.height*.035||p.x>c.width*.965||p.y>c.height*.965).length;
        const edgePenalty=nearFrame*.16;
        const expected=[.45,.55,.63,.707,1.414,1.586];
        const ratioFit=Math.max(...expected.map(r=>Math.exp(-Math.abs(Math.log(ratio/r))*1.15)));
        const score=Math.pow(quadArea,.78)*(0.62+0.38*ratioFit)*(1-edgePenalty);
        candidates.push({pts:ordered,score,area:quadArea,ratio});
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
 try{
  const warped=await warpFromCorners(page.original,page.corners);
  page.base=warped;page.processed=await applyFilter(warped,page.filter||"auto");
  page.needsManual=false;
 }catch(e){console.error(e);page.base=page.original;page.processed=await applyFilter(page.original,page.filter||"auto");toast("Kırpma uygulanamadı. Köşeleri yeniden kontrol et.");}
 renderAll();
}
async function addFiles(fileList){
 const files=[...fileList].filter(f=>f.type.startsWith("image/"));if(!files.length)return;
 for(const f of files){
  try{
   setBusy(true);const original=await readFile(f),im=await loadImage(original),d=await detectCorners(original);
   const corners=d.ok?d.corners:fallbackCorners(im.naturalWidth,im.naturalHeight);
   const page={id:crypto.randomUUID?crypto.randomUUID():String(Date.now()+Math.random()),original,originalNaturalWidth:im.naturalWidth,originalNaturalHeight:im.naturalHeight,corners,filter:"auto",detected:d.ok,reason:d.reason,base:original,processed:original,needsManual:!d.ok};
   pages.push(page);activeIndex=pages.length-1;
   try{const warped=await warpFromCorners(original,corners);page.base=warped;page.processed=await applyFilter(warped,"auto");}
   catch(e){console.warn(e);page.base=original;page.processed=await applyFilter(original,"auto");}
  }catch(e){console.error(e);toast("Bir fotoğraf okunamadı.");}
  finally{setBusy(false);}
 }
 renderAll();show("editor");
}
function renderAll(){
 renderGrid();renderThumbs();updateCount();
 requestAnimationFrame(()=>{
  const selected=$("#pageGrid .page-card.selected");
  if(selected)selected.scrollIntoView({behavior:"smooth",block:"nearest",inline:"nearest"});
  const activeThumb=$("#thumbs .thumb.active");
  if(activeThumb)activeThumb.scrollIntoView({behavior:"smooth",block:"nearest",inline:"nearest"});
 });
}
function updateCount(){
 const count=pages.length;$("#pageCount").textContent=count===1?"1 sayfa":`${count} sayfa`;
}
function renderGrid(){
 const grid=$("#pageGrid");grid.innerHTML="";
 pages.forEach((p,i)=>{
  const card=document.createElement("article");card.className="page-card"+(i===activeIndex?" selected":"");card.dataset.index=i;
  const top=document.createElement("div");top.className="card-top";
  const grip=document.createElement("button");grip.className="drag-grip";grip.textContent="⠿";grip.setAttribute("aria-label","Sayfayı sırala");grip.addEventListener("pointerdown",pageDragDown);
  const more=document.createElement("button");more.className="more-btn";more.textContent="···";more.setAttribute("aria-label","Sayfa seçenekleri");
  more.onclick=()=>{document.querySelectorAll(".card-menu").forEach(x=>x.remove());const menu=document.createElement("div");menu.className="card-menu";
   [["Köşeleri ayarla",()=>openCrop(i)],["Filtre",()=>openFilter(i)],["Sayfayı sil",()=>deletePage(i)]].forEach(([label,fn])=>{const b=document.createElement("button");b.textContent=label;b.onclick=()=>{menu.remove();fn();};menu.append(b);});card.append(menu);};
  top.append(grip,more);
  const imageButton=document.createElement("button");imageButton.className="page-image-button";imageButton.onclick=()=>openCrop(i);
  const im=document.createElement("img");im.src=p.processed;im.alt=`Sayfa ${i+1} ön izlemesi`;imageButton.append(im);
  const num=document.createElement("div");num.className="page-number";num.textContent=String(i+1);
  card.append(top,imageButton,num);grid.append(card);
 });
 updateCount();
}
function deletePage(i){
 if(!pages[i])return;
 pages.splice(i,1);if(activeIndex>i)activeIndex--;else if(activeIndex>=pages.length)activeIndex=Math.max(0,pages.length-1);
 if(!pages.length){renderAll();show("home");return;}renderAll();toast("Sayfa silindi.");
}
function renderThumbs(){
 const strip=$("#thumbs");strip.innerHTML="";
 pages.forEach((p,i)=>{
  const el=document.createElement("div");el.className="thumb"+(i===activeIndex?" active":"");el.dataset.index=i;
  const im=document.createElement("img");im.src=p.processed;im.alt=`Sayfa ${i+1}`;
  const num=document.createElement("div");num.className="num";num.textContent=String(i+1);
  const grip=document.createElement("div");grip.className="grip";grip.textContent="⠿";grip.setAttribute("aria-label","Sıralamak için tut");
  el.append(im,num,grip);el.addEventListener("click",()=>{activeIndex=i;renderAll();});grip.addEventListener("pointerdown",thumbDown);strip.append(el);
 });
}
let reorderState=null;
function pageDragDown(e){startReorder(e,e.currentTarget.closest(".page-card"));}
function thumbDown(e){startReorder(e,e.currentTarget.closest(".thumb"));}
function startReorder(e,el){
 if(e.button!==undefined&&e.button!==0)return;e.preventDefault();
 reorderState={start:Number(el.dataset.index),target:Number(el.dataset.index),x:e.clientX,y:e.clientY,moved:false,element:el};
 document.addEventListener("pointermove",reorderMove);document.addEventListener("pointerup",reorderUp,{once:true});
}
function reorderMove(e){if(!reorderState)return;const d=reorderState;if(Math.hypot(e.clientX-d.x,e.clientY-d.y)>10)d.moved=true;if(d.moved){d.element.classList.add("dragging");const target=document.elementFromPoint(e.clientX,e.clientY)?.closest("[data-index]");if(target)d.target=Number(target.dataset.index);}}
function reorderUp(){document.removeEventListener("pointermove",reorderMove);if(!reorderState)return;const d=reorderState;d.element.classList.remove("dragging");if(d.moved&&d.target!==d.start){const [item]=pages.splice(d.start,1);pages.splice(d.target,0,item);if(activeIndex===d.start)activeIndex=d.target;else if(d.start<activeIndex&&d.target>=activeIndex)activeIndex--;else if(d.start>activeIndex&&d.target<=activeIndex)activeIndex++;renderAll();toast("Sayfa sırası değiştirildi.");}reorderState=null;}
let cropIndex=0,filterIndex=0,cornerDrag=null,ratioMode=0;
function openCrop(i){cropIndex=i;activeIndex=i;show("cropScreen");renderCrop();}
function openFilter(i){filterIndex=i;activeIndex=i;$("#applyAllFilters").checked=false;renderFilter();show("filterScreen");}
function renderFilter(){const p=pages[filterIndex];if(!p)return;$("#filterPreview").src=p.processed;document.querySelectorAll(".filter-option").forEach(b=>b.classList.toggle("active",b.dataset.filter===(p.filter||"auto")));}
function renderCrop(){
 const p=pages[cropIndex];if(!p)return;const canvas=$("#previewCanvas"),im=new Image(),token=++renderToken;
 $("#detectStatus").textContent=p.detected?"Otomatik köşe algılandı · Gerekirse noktaları sürükleyerek düzelt.":(p.reason||"Köşeleri elle ayarlayabilirsin.");
 im.onload=()=>{if(token!==renderToken||pages[cropIndex]!==p)return;const maxW=Math.max(260,$("#cropStage").clientWidth-20),maxH=Math.max(300,$("#cropStage").clientHeight-20),scale=Math.min(maxW/im.naturalWidth,maxH/im.naturalHeight,1);canvas.width=Math.round(im.naturalWidth*scale);canvas.height=Math.round(im.naturalHeight*scale);canvas.style.width=canvas.width+"px";canvas.style.height=canvas.height+"px";activeCanvasImage=im;drawCropOverlay();};im.src=p.original;
}
function drawCropOverlay(){const p=pages[cropIndex],canvas=$("#previewCanvas");if(!p||!activeCanvasImage)return;const ctx=canvas.getContext("2d");ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(activeCanvasImage,0,0,canvas.width,canvas.height);const sx=canvas.width/p.originalNaturalWidth,sy=canvas.height/p.originalNaturalHeight,pts=p.corners.map(q=>({x:q.x*sx,y:q.y*sy}));ctx.save();ctx.beginPath();pts.forEach((q,i)=>i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y));ctx.closePath();ctx.fillStyle="rgba(30,126,226,.13)";ctx.fill();ctx.strokeStyle="#1687e8";ctx.lineWidth=Math.max(2,canvas.width/420);ctx.stroke();pts.forEach((q,i)=>{ctx.beginPath();ctx.arc(q.x,q.y,Math.max(9,canvas.width/55),0,Math.PI*2);ctx.fillStyle="#1687e8";ctx.fill();ctx.lineWidth=3;ctx.strokeStyle="#fff";ctx.stroke();});ctx.restore();}
function canvasPoint(e){const c=$("#previewCanvas"),r=c.getBoundingClientRect();return{x:(e.clientX-r.left)*c.width/r.width,y:(e.clientY-r.top)*c.height/r.height};}
$("#previewCanvas").addEventListener("pointerdown",e=>{const p=pages[cropIndex];if(!p)return;const pt=canvasPoint(e),c=$("#previewCanvas"),sx=c.width/p.originalNaturalWidth,sy=c.height/p.originalNaturalHeight,pts=p.corners.map(q=>({x:q.x*sx,y:q.y*sy}));let nearest=-1,best=Infinity;pts.forEach((q,i)=>{const d=distance(q,pt);if(d<best){best=d;nearest=i;}});if(best<Math.max(35,c.width*.075)){e.preventDefault();c.setPointerCapture(e.pointerId);cornerDrag=nearest;}});
$("#previewCanvas").addEventListener("pointermove",e=>{if(cornerDrag===null)return;const p=pages[cropIndex],pt=canvasPoint(e),c=$("#previewCanvas"),sx=c.width/p.originalNaturalWidth,sy=c.height/p.originalNaturalHeight;p.corners[cornerDrag]={x:Math.max(0,Math.min(p.originalNaturalWidth,pt.x/sx)),y:Math.max(0,Math.min(p.originalNaturalHeight,pt.y/sy))};drawCropOverlay();});
$("#previewCanvas").addEventListener("pointerup",()=>{cornerDrag=null;});$("#previewCanvas").addEventListener("pointercancel",()=>{cornerDrag=null;});
async function applyCrop(){const p=pages[cropIndex];if(!p)return;setBusy(true);await preparePage(p);setBusy(false);}
$("#cropApply").onclick=async()=>{await applyCrop();show("editor");};
$("#cropCancel").onclick=()=>show("editor");
$("#autoDetect").onclick=async()=>{const p=pages[cropIndex];setBusy(true);const d=await detectCorners(p.original);setBusy(false);if(d.ok){p.corners=d.corners;p.detected=true;p.reason=d.reason;drawCropOverlay();$("#detectStatus").textContent="Köşeler yeniden algılandı. Kontrol edip uygula.";toast("Belge kenarları algılandı.");}else{$("#detectStatus").textContent="Otomatik algılama bulamadı. Köşeleri elle sürükleyebilirsin.";toast("Köşeler bulunamadı; elle ayarlayabilirsin.");}};
$("#resetCorners").onclick=async()=>{const p=pages[cropIndex];p.corners=fallbackCorners(p.originalNaturalWidth,p.originalNaturalHeight);p.detected=false;p.reason="Köşeler sıfırlandı";drawCropOverlay();$("#detectStatus").textContent="Köşeler sıfırlandı. Mavi noktaları sürükleyebilirsin.";};
$("#rotatePage").onclick=async()=>{const p=pages[cropIndex],im=await loadImage(p.original),c=document.createElement("canvas");c.width=im.naturalHeight;c.height=im.naturalWidth;const ctx=c.getContext("2d");ctx.translate(c.width/2,c.height/2);ctx.rotate(Math.PI/2);ctx.drawImage(im,-im.naturalWidth/2,-im.naturalHeight/2);p.original=c.toDataURL("image/jpeg",.94);p.originalNaturalWidth=c.width;p.originalNaturalHeight=c.height;p.corners=fallbackCorners(c.width,c.height);p.detected=false;renderCrop();};
$("#ratioPage").onclick=()=>{ratioMode=(ratioMode+1)%3;const p=pages[cropIndex];if(!p)return;const labels=["Serbest oran","A4 oranı","Kimlik kartı oranı"];if(ratioMode===0){p.corners=fallbackCorners(p.originalNaturalWidth,p.originalNaturalHeight);}else{const W=p.originalNaturalWidth,H=p.originalNaturalHeight,ratio=ratioMode===1?0.707:1.586;let w=W*.88,h=w/ratio;if(h>H*.88){h=H*.88;w=h*ratio;}const x=(W-w)/2,y=(H-h)/2;p.corners=[{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h}];}p.detected=false;drawCropOverlay();toast(labels[ratioMode]+" uygulandı; köşeleri gerekirse düzelt.");};

document.querySelectorAll(".filter-option").forEach(btn=>btn.addEventListener("click",async()=>{const mode=btn.dataset.filter,p=pages[filterIndex];if(!p)return;document.querySelectorAll(".filter-option").forEach(b=>b.classList.toggle("active",b===btn));p.filter=mode;p.processed=await applyFilter(p.base,mode);$("#filterPreview").src=p.processed;}));
$("#filterCancel").onclick=()=>show("editor");
$("#filterApply").onclick=async()=>{const selected=pages[filterIndex]?.filter||"auto";if($("#applyAllFilters").checked){for(const p of pages){p.filter=selected;p.processed=await applyFilter(p.base,selected);}}renderAll();show("editor");};

$("#cameraInput").onchange=e=>{addFiles(e.target.files);e.target.value="";};$("#pickInput").onclick=()=>$("#galleryInput").click();$("#galleryInput").onchange=e=>{addFiles(e.target.files);e.target.value="";};
$("#addMore").onclick=()=>$("#cameraInput").click();$("#addAnother").onclick=()=>$("#cameraInput").click();$("#backBtn").onclick=()=>show("home");
$("#makePdf").onclick=async()=>{if(!pages.length)return toast("Önce sayfa ekle.");if(!window.PDFLib)return toast("PDF kütüphanesi yüklenemedi. İnternet bağlantını kontrol et.");try{$("#makePdf").disabled=true;$("#makePdf").textContent="PDF hazırlanıyor…";const pdf=await PDFLib.PDFDocument.create();for(const p of pages){const imgBytes=await(await fetch(p.processed)).arrayBuffer(),jpg=await pdf.embedJpg(imgBytes),land=jpg.width>jpg.height,pw=land?841.89:595.28,ph=land?595.28:841.89,page=pdf.addPage([pw,ph]),s=Math.min((pw-36)/jpg.width,(ph-36)/jpg.height),w=jpg.width*s,h=jpg.height*s;page.drawImage(jpg,{x:(pw-w)/2,y:(ph-h)/2,width:w,height:h});}const bytes=await pdf.save();finalBlob=new Blob([bytes],{type:"application/pdf"});finalName="Belge_"+new Date().toISOString().slice(0,10)+".pdf";$("#pdfInfo").textContent=pages.length+" sayfa • "+(finalBlob.size/1024).toFixed(0)+" KB";show("done");}catch(err){console.error(err);toast("PDF oluşturulamadı.");}finally{$("#makePdf").disabled=false;$("#makePdf").textContent="▣ PDF oluştur";}};
$("#downloadPdf").onclick=()=>{if(!finalBlob)return;const a=document.createElement("a"),u=URL.createObjectURL(finalBlob);a.href=u;a.download=finalName;a.click();setTimeout(()=>URL.revokeObjectURL(u),3000);};
$("#sharePdf").onclick=async()=>{if(!finalBlob)return;const f=new File([finalBlob],finalName,{type:"application/pdf"});if(navigator.canShare?.({files:[f]})){try{await navigator.share({files:[f],title:"Taranan belge"});}catch(e){}}else{$("#downloadPdf").click();toast("PDF indirildi. Dosyalar'dan paylaşabilirsin.");}};
$("#newDoc").onclick=()=>{pages=[];activeIndex=0;finalBlob=null;renderAll();show("home");};
if("serviceWorker"in navigator&&location.protocol.startsWith("http"))window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));
