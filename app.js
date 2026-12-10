const $=s=>document.querySelector(s);
let pages=[], finalBlob=null, finalName="belge.pdf";
const screens=["home","editor","done"];
function show(id){screens.forEach(x=>$("#"+x).classList.toggle("active",x===id));}
function toast(t){const el=$("#toast");el.textContent=t;el.style.display="block";setTimeout(()=>el.style.display="none",2600);}
function enhance(dataUrl, mode="auto"){
 return new Promise((resolve,reject)=>{
  const img=new Image(); img.onload=()=>{
   const max=2600, scale=Math.min(1,max/Math.max(img.width,img.height));
   const c=document.createElement("canvas");c.width=Math.round(img.width*scale);c.height=Math.round(img.height*scale);
   const ctx=c.getContext("2d",{willReadFrequently:true});ctx.drawImage(img,0,0,c.width,c.height);
   const im=ctx.getImageData(0,0,c.width,c.height), d=im.data;
   // Gentle local contrast/brightness normalization; preserve color in Auto.
   let sum=0,n=0;for(let i=0;i<d.length;i+=16){sum+=(d[i]+d[i+1]+d[i+2])/3;n++;}
   const avg=sum/Math.max(1,n), gain=avg<115?1.12:avg>205?.96:1.04;
   for(let i=0;i<d.length;i+=4){
    if(mode==="bw"){const y=.299*d[i]+.587*d[i+1]+.114*d[i+2];const v=y>166?255:y<105?0:Math.round((y-105)*4.18);d[i]=d[i+1]=d[i+2]=v;}
    else if(mode==="gray"){const y=.299*d[i]+.587*d[i+1]+.114*d[i+2];d[i]=d[i+1]=d[i+2]=y;}
    else {for(let k=0;k<3;k++)d[i+k]=Math.max(0,Math.min(255,(d[i+k]-avg)*gain+avg+3));}
   }
   ctx.putImageData(im,0,0);resolve(c.toDataURL("image/jpeg",.88));
  };img.onerror=reject;img.src=dataUrl;
 });
}
async function addFiles(fileList){
 const files=[...fileList].filter(f=>f.type.startsWith("image/"));if(!files.length)return;
 for(const f of files){try{const url=await readFile(f);const processed=await enhance(url);pages.push({url:processed,mode:"auto"});}catch(e){toast("Bir görüntü okunamadı.");}}
 renderPages();show("editor");
}
function readFile(file){return new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=rej;r.readAsDataURL(file);});}
function renderPages(){
 $("#pageCount").textContent=pages.length+" sayfa";$("#pages").innerHTML="";
 pages.forEach((p,i)=>{const card=document.createElement("div");card.className="page-card";
 const img=document.createElement("img");img.src=p.url;img.alt=`Sayfa ${i+1}`;
 const label=document.createElement("div");label.className="page-label";label.textContent=`Sayfa ${i+1}`;
 const del=document.createElement("button");del.textContent="Sil";del.onclick=()=>{pages.splice(i,1);renderPages();if(!pages.length)show("home");};
 const filter=document.createElement("select");filter.setAttribute("aria-label","Filtre");filter.innerHTML='<option value="auto">Otomatik</option><option value="bw">Siyah-beyaz</option><option value="gray">Gri tonlama</option>';
 filter.value=p.mode;filter.style.cssText="max-width:100%;margin:5px 0;padding:6px;border:1px solid #dce5ec;border-radius:7px";
 filter.onchange=async()=>{p.mode=filter.value;p.url=await enhance(p.original||p.url,p.mode);img.src=p.url;};
 const actions=document.createElement("div");actions.style.display="flex";actions.style.justifyContent="space-between";actions.style.alignItems="center";actions.append(filter,del);
 card.append(img,label,actions);$("#pages").append(card);});
}
$("#cameraInput").addEventListener("change",e=>{addFiles(e.target.files);e.target.value="";});
$("#pickInput").onclick=()=>$("#galleryInput").click();
$("#galleryInput").addEventListener("change",e=>{addFiles(e.target.files);e.target.value="";});
$("#addMore").onclick=()=>$("#cameraInput").click();
$("#backBtn").onclick=()=>show("home");
$("#makePdf").onclick=async()=>{
 if(!pages.length){toast("Önce en az bir sayfa ekle.");return;}
 if(!window.PDFLib){toast("PDF kütüphanesi yüklenemedi. İnternet bağlantını kontrol et.");return;}
 try{
  $("#makePdf").disabled=true;$("#makePdf").textContent="PDF hazırlanıyor…";
  const {PDFDocument}=PDFLib;const pdf=await PDFDocument.create();
  for(const p of pages){const bytes=await (await fetch(p.url)).arrayBuffer();const jpg=await pdf.embedJpg(bytes);const page=pdf.addPage([595.28,841.89]);const margin=20;const s=Math.min((595.28-2*margin)/jpg.width,(841.89-2*margin)/jpg.height);const w=jpg.width*s,h=jpg.height*s;page.drawImage(jpg,{x:(595.28-w)/2,y:(841.89-h)/2,width:w,height:h});}
  const bytes=await pdf.save();finalBlob=new Blob([bytes],{type:"application/pdf"});finalName="Belge_"+new Date().toISOString().slice(0,10)+".pdf";
  $("#pdfInfo").textContent=pages.length+" sayfa • "+(finalBlob.size/1024).toFixed(0)+" KB";show("done");
 }catch(e){console.error(e);toast("PDF oluşturulamadı.");}
 finally{$("#makePdf").disabled=false;$("#makePdf").textContent="PDF oluştur";}
};
$("#downloadPdf").onclick=()=>{if(!finalBlob)return;const a=document.createElement("a");const u=URL.createObjectURL(finalBlob);a.href=u;a.download=finalName;a.click();setTimeout(()=>URL.revokeObjectURL(u),3000);};
$("#sharePdf").onclick=async()=>{if(!finalBlob)return;const f=new File([finalBlob],finalName,{type:"application/pdf"});if(navigator.canShare?.({files:[f]})){try{await navigator.share({files:[f],title:"Taranan belge"});}catch(e){}}else{$("#downloadPdf").click();toast("PDF indirildi. Dosyalar'dan Mail ile paylaşabilirsin.");}};
$("#newDoc").onclick=()=>{pages=[];renderPages();finalBlob=null;show("home");};
if("serviceWorker" in navigator && location.protocol.startsWith("http"))window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));
