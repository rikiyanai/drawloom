import { analyzeFigure, planeFrame, newCanvas, objectMask, cutoutPhoto, portraitRect, type Figure } from './core';
import { buildPlaneStudy } from './plane-structure';
import { hairMask } from './hair-tone';
export { corpusPortraitRegions, verifiedCorpusReference } from './corpus-references';
import { editablePortraitVertices } from './core';

export const STUDIO_ENGINE_VERSION = 'drawloom.studio-photo.v3-editable-construction';
type Progress = (message:string)=>void;

export async function pickPhotoPerson(source:HTMLCanvasElement,point:{x:number;y:number},progress:Progress=()=>{}) {
  progress('Isolating the selected person…');
  const mask=await objectMask(source,point),cutout=await cutoutPhoto(source,mask.toDataURL('image/png'),true);
  progress('Framing the selected face and shoulders…');
  const pose=await analyzeFigure(cutout);
  return{canvas:cutout,frame:portraitRect({id:'person',name:'Person',pose,rect:{x:0,y:0,width:source.width,height:source.height}})};
}

/** Shared construction engine. Studio owns source selection, paper, layers,
 * frames, history and persistence; this module has no editor or project store. */
export async function fitPhotoGuides(source:HTMLCanvasElement, progress:Progress=()=>{}, saved?:Pick<Figure,'pose'|'pins'|'corpusReferences'>) {
  progress('Fitting the photo’s head forms…');
  const pose = saved?.pose ?? await analyzeFigure(source);
  const figure:Figure={id:'studio-photo',name:'Photo',pose,pins:saved?.pins,corpusReferences:saved?.corpusReferences,rect:{x:0,y:0,width:source.width,height:source.height}};
  progress('Resolving hair in front of the fitted head…');
  const hair=await hairMask(source,figure.rect);
  return rebuildPhotoGuides({source,figure,hair},progress);
}

/** Rebuild selection from the artist's existing pose and pins. Never rerun the
 * face detector when the artist moves a point or chooses a corpus reference. */
export async function rebuildPhotoGuides(fit:{source:HTMLCanvasElement;figure:Figure;hair:string},progress:Progress=()=>{}) {
  const {source,figure,hair}=fit,region=figure.rect,frame=planeFrame(figure);
  const image=new Image();
  await new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=()=>reject(Error('Hair mask could not be decoded.'));image.src=hair;});
  progress('Constructing visible planes from the corrected head…');
  const study=buildPlaneStudy(source,figure,region,{hairMask:image});
  const mesh=newCanvas(source.width,source.height),c=mesh.getContext('2d')!;
  c.strokeStyle='#244e76';c.lineWidth=Math.max(1,source.width/800);c.beginPath();
  for(const edge of frame.edges){const a=frame.vertices[edge.a],b=frame.vertices[edge.b];if(!a||!b||![a,b].every(p=>['visible','grazing'].includes(p.visibility)))continue;c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);}c.stroke();
  for(const vertex of editablePortraitVertices(figure)){
    c.beginPath();c.arc(vertex.x,vertex.y,Math.max(3,source.width/250),0,Math.PI*2);c.fillStyle=figure.pins?.[vertex.id]?'#c12d16':'#244e76';c.fill();
  }
  return {source,figure,frame,study,hair,pose:figure.pose!,vertices:editablePortraitVertices(figure).map(v=>({id:v.id,label:v.label,x:v.x,y:v.y})),guides:[
    {kind:'mesh',name:'Fitted head mesh',canvas:mesh},
    {kind:'planes',name:'Fitted head planes',canvas:study.planesCanvas},
    {kind:'hatch',name:'Selected head structure',canvas:study.selectedLinesCanvas},
  ]};
}

export async function traceFittedPhoto(fit:Awaited<ReturnType<typeof fitPhotoGuides>>, width:number,height:number,measure:(text:string)=>number,progress:Progress=()=>{},top=0,left=0,style:{hairPattern?:string;hairAmount?:number;planeTone?:number}={}) {
  if(width>640||width<128||height>1530)throw Error('The current photo encoder needs a page 128–640 px wide and at most 90 native rows. Plane guides remain available at larger sizes.');
  const {source,study,frame}=fit,rows=Math.min(90,Math.floor((height-top)/17));
  if(rows<8)throw Error('Use a page with at least eight complete native rows for the photo filter.');
  const nativeHeight=rows*17,region={x:source.width*left/(width+left),y:source.height*top/height,width:source.width*width/(width+left),height:source.height*nativeHeight/height};
  const [{photoEdges},{tracePhoto},{compilePlaneEyes},{composeNativeWords},{normalizeNativeSpacing},{addHairTone,addBoundedTone}]=await Promise.all([
    import('./photo-edges'),import('./model-trace'),import('./plane-eye-words'),import('./native-composition'),import('./native-spacing'),import('./hair-tone')]);
  const edges=await photoEdges(source,{maxSide:768,strength:1.2,onProgress:progress});
  const input=newCanvas(edges.width,edges.height),c=input.getContext('2d')!;
  c.fillStyle='white';c.fillRect(0,0,input.width,input.height);c.drawImage(edges,0,0);
  c.globalCompositeOperation='destination-out';c.drawImage(study.faceMaskCanvas,0,0,input.width,input.height);
  c.globalCompositeOperation='multiply';c.drawImage(study.selectedLinesCanvas,0,0,input.width,input.height);c.globalCompositeOperation='source-over';
  // Preserve the Studio page's exact source registration; the editor controls
  // framing by moving its photo guide, never by silently resizing existing ink.
  const eyePlan=compilePlaneEyes(source,frame,region,width,nativeHeight,measure,fit.figure.corpusReferences ?? []);
  const registeredInput=newCanvas(input.width*region.width/source.width,input.height*region.height/source.height),registered=registeredInput.getContext('2d')!;
  registered.drawImage(input,input.width*region.x/source.width,input.height*region.y/source.height,input.width*region.width/source.width,input.height*region.height/source.height,0,0,registeredInput.width,registeredInput.height);
  registered.fillStyle='white';for(const r of eyePlan.reservedRects)registered.fillRect(r.x/width*registeredInput.width,r.y/nativeHeight*registeredInput.height,r.width/width*registeredInput.width,r.height/nativeHeight*registeredInput.height);
  const result=await tracePhoto(registeredInput,{width,rows,mode:'prepared-lines',onProgress:progress});
  const normalized=normalizeNativeSpacing(result.text,measure);
  let text=composeNativeWords(normalized.text,eyePlan.words,eyePlan.reservedRects,measure);
  for(const band of study.shadowBands)text=addBoundedTone({text,measure,mask:band.maskCanvas,source,region,guideWidth:width,guideHeight:nativeHeight,amount:(style.planeTone??.3)*(band.band===2?1:.65),pattern:band.band===2?';:':':',maxLuminance:1.01});
  const mask=newCanvas(source.width,source.height),m=mask.getContext('2d')!;
  const image=new Image();await new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=()=>reject(Error('Hair mask could not be decoded.'));image.src=fit.hair;});
  m.drawImage(image,0,0);m.drawImage(study.facialHairMaskCanvas,0,0);
  text=addHairTone({text,measure,mask,source,region,guideWidth:width,guideHeight:nativeHeight,amount:style.hairAmount??1,pattern:style.hairPattern??'flow'});
  return{text,model:result.model,constructionGuides:eyePlan.targetGuide?[{image:eyePlan.targetGuide,name:'Fitted eyes and native rows',width,height:nativeHeight,x:left,y:top}]:[],notes:[...study.summary,...eyePlan.notes,...result.warnings],qualification:'Editable photo trace draft; not AAHub-quality acceptance.'};
}
