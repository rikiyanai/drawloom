import {manualPortraitText} from './authoring-state';
import { analyzeFigure, planeFrame, newCanvas, objectMask, cutoutPhoto, portraitRect, type Figure, type PhotoProject, validatePhotoProject, cropPhoto, loadImage } from './core';
import { buildPlaneStudy } from './plane-structure';
import { hairMask } from './hair-tone';
export { corpusPortraitRegions, verifiedCorpusReference } from './corpus-references';
export { tracePreparedLines } from './prepared-line-trace';
import { editablePortraitVertices } from './core';

export const STUDIO_ENGINE_VERSION = 'drawloom.studio-photo.v3-editable-construction';
type Progress = (message:string)=>void;

export async function pickPhotoPerson(source:HTMLCanvasElement,point:{x:number;y:number},progress:Progress=()=>{}) {
  progress('Isolating the selected person…');
  const mask=await objectMask(source,point),cutout=await cutoutPhoto(source,mask.toDataURL('image/png'),false);
  progress('Framing the selected face and shoulders…');
  const pose=await analyzeFigure(await cutoutPhoto(source,mask.toDataURL('image/png'),true));
  return{canvas:cutout,frame:portraitRect({id:'person',name:'Person',pose,rect:{x:0,y:0,width:source.width,height:source.height}})};
}

/** Shared construction engine. Studio owns source selection, paper, layers,
 * frames, history and persistence; this module has no editor or project store. */
export async function fitPhotoGuides(source:HTMLCanvasElement, progress:Progress=()=>{}, saved?:Pick<Figure,'pose'|'pins'|'surfaceEdits'|'corpusReferences'>) {
  progress('Fitting the photo’s head forms…');
  const pose = saved?.pose ?? await analyzeFigure(source);
  const figure:Figure={id:'studio-photo',name:'Photo',pose,pins:saved?.pins,surfaceEdits:saved?.surfaceEdits,corpusReferences:saved?.corpusReferences,rect:{x:0,y:0,width:source.width,height:source.height}};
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

/** Return to the original photo's crop coordinates. A registered cutout raster
 * is not an original photograph: retaining it as photo while attaching an
 * unrelated originalPhoto would break original-resolution crop and mask editing. */
export async function editablePhotoWorkspace(input:{name:string;figure:Figure;originalPhoto:string;personCutout?:string;personMask?:string;sourceWidth?:number;sourceHeight?:number;text:string;width:number;height:number;factor:number;registration:{x:number;y:number;scale:number;rotation:number};style?:{hairPattern?:string;hairAmount?:number;planeTone?:number}}):Promise<PhotoProject> {
 const {figure,style,registration:r}=input;
 if(![input.width,input.height].every(n=>Number.isFinite(n)&&n>=64)||input.width>2048||input.height>4096)throw Error('Portrait handoff requires supported native paper dimensions.');
 if(![r.x,r.y,r.scale,input.factor].every(Number.isFinite)||r.scale<=0||input.factor<=0||r.rotation!==0)throw Error('This editable handoff requires an unrotated, registered source photo. Save the native project before changing its registration.');
 const multiplier=input.factor*r.scale,exact={x:-r.x/r.scale,y:-r.y/r.scale,width:input.width/r.scale,height:input.height/r.scale};
 // The crop editor owns integer source-pixel rectangles. Keep fractional native
 // framing inside traceRect instead of weakening its saved-crop validation.
 const rect={x:Math.floor(exact.x),y:Math.floor(exact.y),width:Math.ceil(exact.x+exact.width)-Math.floor(exact.x),height:Math.ceil(exact.y+exact.height)-Math.floor(exact.y)};
 const offset={x:exact.x-rect.x,y:exact.y-rect.y},point=(p:{x:number;y:number})=>({x:p.x/multiplier+offset.x,y:p.y/multiplier+offset.y});
 const pose=figure.pose?{...figure.pose,landmarks:figure.pose.landmarks.map(p=>({...point(p),z:p.z/multiplier})),bbox:{cx:figure.pose.bbox.cx/multiplier+offset.x,cy:figure.pose.bbox.cy/multiplier+offset.y,size:figure.pose.bbox.size/multiplier},imageWidth:rect.width,imageHeight:rect.height}:undefined;
 const settings:PhotoProject['settings']={rows:Math.floor(input.height/17),portrait:true,edgeStrength:1.2,traceMode:'planes',hairPattern:style?.hairPattern??'flow',hairTone:style?.hairAmount??1,planeTone:style?.planeTone??.3,rowPhase:'off'};
 const selected:Figure={...figure,id:'studio-photo',name:input.name.slice(0,100),rect,pose,pins:Object.fromEntries(Object.entries(figure.pins??{}).map(([id,p])=>[id,point(p)])),traceRect:{...offset,width:exact.width,height:exact.height},traceLayout:{width:input.width,height:input.height,guideWidth:input.width,guideHeight:input.height}};
 if(input.personMask||input.personCutout){const [cutout,original]=await Promise.all([loadImage((input.personMask??input.personCutout)!),loadImage(input.originalPhoto)]);if(rect.x<0||rect.y<0||rect.x+rect.width>original.naturalWidth||rect.y+rect.height>original.naturalHeight)throw Error('Native paper extends beyond the original photo; retain this native project and reframe the source before this handoff.');if(input.sourceWidth&&input.sourceHeight&&(input.sourceWidth!==original.naturalWidth||input.sourceHeight!==original.naturalHeight))throw Error('The stored cutout was resized relative to its original photo; preserve the native project and reconcile source framing first.');if(cutout.naturalWidth!==original.naturalWidth||cutout.naturalHeight!==original.naturalHeight)throw Error('The isolated source no longer shares the original photo coordinate system.');const crop=cropPhoto(cutout,rect),pixels=crop.getContext('2d')!.getImageData(0,0,crop.width,crop.height).data;if(!input.personMask&&!pixels.some((v,i)=>i%4===3&&v<255))throw Error('This older cutout was flattened onto white. Use Rebuild person mask in Studio before exporting editable mask geometry.');selected.mask=crop.toDataURL('image/png');}
 Object.assign(selected,manualPortraitText(selected,input.text,settings));
 return validatePhotoProject({schema:'drawloom.photo-workspace.v1',name:input.name,photo:input.originalPhoto,originalPhoto:input.originalPhoto,figures:[selected],selected:selected.id,settings});
}

type PhotoConstruction=Pick<Figure,'pose'|'pins'|'surfaceEdits'|'corpusReferences'>;
function workspaceMapping(workspace:PhotoProject,width:number,height:number,factor:number){
 const f=workspace.figures.find(f=>f.id===workspace.selected);if(!f)throw Error('Select the portrait in its saved workspace.');
 const layout=f.traceLayout;if(!layout||layout.width!==width||layout.height!==height||!Number.isFinite(factor)||factor<=0)throw Error('Native paper differs from the retained workspace. Preserve the native project and reconcile its framing before this handoff.');
 const region=f.traceRect??{x:0,y:0,width:f.rect.width,height:f.rect.height},sx=factor*layout.guideWidth/region.width,sy=factor*layout.guideHeight/region.height;
 return{f,region,sx,sy,z:Math.sqrt(sx*sy)};
}
function mappedConstruction(f:PhotoConstruction,map:(p:{x:number;y:number})=>{x:number;y:number},z:number,imageWidth:number,imageHeight:number):PhotoConstruction {
 return{pose:f.pose?{...f.pose,landmarks:f.pose.landmarks.map(p=>({...map(p),z:p.z*z})),bbox:{size:f.pose.bbox.size*z,cx:map({x:f.pose.bbox.cx,y:f.pose.bbox.cy}).x,cy:map({x:f.pose.bbox.cx,y:f.pose.bbox.cy}).y},imageWidth,imageHeight}:undefined,pins:Object.fromEntries(Object.entries(f.pins??{}).map(([id,p])=>[id,map(p)])),surfaceEdits:f.surfaceEdits,corpusReferences:f.corpusReferences};
}
/** Reuse edited Drawloom construction when Studio fits its registered guide. */
export function workspacePhotoConstruction(workspace:PhotoProject,width:number,height:number,factor:number):PhotoConstruction {
 const {f,region,sx,sy,z}=workspaceMapping(workspace,width,height,factor);
 return mappedConstruction(f,p=>({x:(p.x-region.x)*sx,y:(p.y-region.y)*sy}),z,width*factor,height*factor);
}
/** Return the corrected construction and manual drawing; never only its TXT. */
export function workspaceFromNativeConstruction(workspace:PhotoProject,state:PhotoConstruction&{style?:{hairPattern?:string;hairAmount?:number;planeTone?:number}},width:number,height:number,factor:number,text:string):PhotoProject {
 const result=structuredClone(workspace),{f,region,sx,sy,z}=workspaceMapping(result,width,height,factor);
 Object.assign(f,mappedConstruction(state,p=>({x:p.x/sx+region.x,y:p.y/sy+region.y}),1/z,f.rect.width,f.rect.height));
 if(state.style&&result.settings)result.settings={...result.settings,hairPattern:state.style.hairPattern??result.settings.hairPattern,hairTone:state.style.hairAmount??result.settings.hairTone,planeTone:state.style.planeTone??result.settings.planeTone};
 Object.assign(f,manualPortraitText(f,text,result.settings));return validatePhotoProject(result);
}
