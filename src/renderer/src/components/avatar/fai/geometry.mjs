// Reference-inspired open-face study. Shared geometry for WebGL and glTF.
// There is no face panel, body or ground/contact geometry.
export const POSES=['listening','thinking','guiding','celebrating','wink'];
export const materials=[
  {name:'Soft pearl frame',color:[.88,.91,.94,1],roughness:.58},
  {name:'Soft blue inner line',color:[.39,.69,.94,1],roughness:.48,emissive:[.015,.035,.065]},
  {name:'Luminous sky gaze',color:[.40,.78,1,1],roughness:.3,emissive:[.035,.07,.10]},
];
const unit=a=>{const n=Math.hypot(...a)||1;return a.map(v=>v/n)};
function curve(start,segments){
  const out=[start];let p=start;
  for(const [a,b,end] of segments){
    for(let i=1;i<=22;i++){const t=i/22,q=1-t;out.push(p.map((v,k)=>q*q*q*v+3*q*q*t*a[k]+3*q*t*t*b[k]+t*t*t*end[k]));}p=end;
  }return out;
}
function soften(path){
  for(let pass=0;pass<14;pass++)path=path.map((p,i)=>i===0||i===path.length-1?p:p.map((v,j)=>v*.5+(path[i-1][j]+path[i+1][j])*.25));
  return path;
}
const crown=soften(curve([-.62,.03],[
  [[-.74,.32],[-.56,.47],[-.43,.27]],
  [[-.49,.66],[-.20,.76],[-.18,.39]],
  [[-.17,.87],[.17,.87],[.18,.39]],
  [[.20,.76],[.49,.66],[.43,.27]],
  [[.56,.47],[.74,.32],[.62,.03]],
]));
const lower=curve([-.60,-.12],[[[-.45,-.83],[.45,-.83],[.60,-.12]]]);
function tube(name,path,radius,depth,zOffset,material){
  const positions=[],normals=[],indices=[],sides=16;
  const tangents=path.map((p,i)=>unit(path[Math.min(i+1,path.length-1)].map((v,j)=>v-path[Math.max(0,i-1)][j])));
  for(let i=0;i<path.length;i++){
    const [x,y]=path[i],[tx,ty]=tangents[i],nx=ty,ny=-tx;
    let width=radius;
    if(i>0&&i<path.length-1){
      const a=unit(path[i].map((v,j)=>v-path[i-1][j])),b=unit(path[i+1].map((v,j)=>v-path[i][j]));
      const sine=Math.abs(a[0]*b[1]-a[1]*b[0]),chord=Math.hypot(...path[i+1].map((v,j)=>v-path[i-1][j]));
      if(sine>.00001)width=Math.min(radius,chord/(2*sine)*.58);
    }
    for(let j=0;j<=sides;j++){
      const a=j/sides*Math.PI*2,c=Math.cos(a),s=Math.sin(a);
      positions.push(x+nx*width*c,y+ny*width*c,zOffset+depth*s);
      normals.push(...unit([nx*c/width,ny*c/width,s/depth]));
    }
  }
  for(let i=0;i<path.length-1;i++)for(let j=0;j<sides;j++){
    const a=i*(sides+1)+j,b=a+sides+1,c=a+1,d=b+1;indices.push(a,b,d,a,d,c);
  }
  for(const end of [0,path.length-1]){
    const center=positions.length/3,[x,y]=path[end],sign=end===0?-1:1;
    positions.push(x,y,zOffset);normals.push(tangents[end][0]*sign,tangents[end][1]*sign,0);
    const ring=positions.length/3;
    for(let j=0;j<=sides;j++){
      const source=(end*(sides+1)+j)*3;positions.push(...positions.slice(source,source+3));normals.push(tangents[end][0]*sign,tangents[end][1]*sign,0);
    }
    for(let j=0;j<sides;j++)indices.push(...(end===0?[center,ring+j,ring+j+1]:[center,ring+j+1,ring+j]));
  }
  // Keep the few compressed valley triangles facing their intended surface.
  for(let i=0;i<indices.length;i+=3){
    const ids=indices.slice(i,i+3).map(n=>n*3),a=positions.slice(ids[1],ids[1]+3).map((v,j)=>v-positions[ids[0]+j]),b=positions.slice(ids[2],ids[2]+3).map((v,j)=>v-positions[ids[0]+j]);
    const n=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],average=[0,1,2].map(j=>ids.reduce((s,k)=>s+normals[k+j],0));
    if(n.reduce((s,v,j)=>s+v*average[j],0)<0)[indices[i+1],indices[i+2]]=[indices[i+2],indices[i+1]];
  }
  return {name,positions,normals,indices,material};
}
function ellipsoid(name,size,material){
  const positions=[],normals=[],indices=[],rows=18,cols=28;
  for(let r=0;r<=rows;r++)for(let c=0;c<=cols;c++){
    const t=Math.PI*r/rows,p=Math.PI*2*c/cols,q=[Math.sin(t)*Math.cos(p),Math.cos(t),Math.sin(t)*Math.sin(p)];
    positions.push(...q.map((v,i)=>v*size[i]/2));normals.push(...unit(q.map((v,i)=>v/size[i])));
  }
  for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){const a=r*(cols+1)+c,b=a+1,d=a+cols+1,e=d+1;indices.push(a,b,d,b,e,d);}
  return {name,positions,normals,indices,material};
}
export const meshes=[
  tube('Scalloped upper frame',crown,.066,.073,0,0),
  tube('Open lower U frame',lower,.066,.073,0,0),
  tube('Upper blue inset',crown,.018,.012,.071,1),
  tube('Lower blue inset',lower,.018,.012,.071,1),
  ellipsoid('Eye pearl rim',[.174,.182,.088],0),
  ellipsoid('Round luminous eye',[.14,.149,.075],2),
];
export const nodes=[
  {name:'floating-root',children:[1]},
  {name:'face-frame-pivot',translation:[0,.76,0],children:[2,3,4,5,6]},
  {name:'upper-frame',mesh:0,material:0},
  {name:'lower-U-frame',mesh:1,material:0},
  {name:'upper-blue-inset',mesh:2,material:1},
  {name:'lower-blue-inset',mesh:3,material:1},
  {name:'gaze',translation:[0,-.045,.02],children:[7,8]},
  {name:'eye-left',translation:[-.174,-.008,.025],mesh:4,material:0,children:[9]},
  {name:'eye-right',translation:[.174,.008,.025],mesh:4,material:0,children:[10]},
  {name:'eye-left-light',translation:[0,0,.028],mesh:5,material:2},
  {name:'eye-right-light',translation:[0,0,.028],mesh:5,material:2},
];
export function quaternion(x=0,y=0,z=0){
  const cx=Math.cos(x/2),sx=Math.sin(x/2),cy=Math.cos(y/2),sy=Math.sin(y/2),cz=Math.cos(z/2),sz=Math.sin(z/2);
  return [sx*cy*cz+cx*sy*sz,cx*sy*cz-sx*cy*sz,cx*cy*sz+sx*sy*cz,cx*cy*cz-sx*sy*sz];
}
export function samplePose(pose='listening',seconds=0,still=false){
  const t=still?0:seconds,out=nodes.map(n=>({translation:[...(n.translation||[0,0,0])],rotation:[0,0,0,1],scale:[1,1,1]}));
  out[0].translation[1]=.045+(still?0:Math.sin(t*1.65)*.022);
  let tilt=-.045,turn=-.035,forward=.045,gx=-.015,gy=.006;
  out[7].scale[1]=1.035;
  if(pose==='thinking'){tilt=.12;turn=-.13;gx=-.055;gy=.055;out[8].scale[1]=.61;}
  if(pose==='guiding'){tilt=-.07;turn=.31;gx=.067;gy=.015;out[7].scale[1]=.95;}
  if(pose==='celebrating'){
    tilt=-.08;forward=-.04;gy=.025;out[7].scale=[1.09,1.18,1];out[8].scale=[1.09,1.18,1];
    out[0].translation[1]+=(still?.05:Math.max(0,Math.sin(t*Math.PI*2/2.4))**4*.07);
    out[1].scale=[1.018,still?1.02:1+Math.sin(t*2.6)*.025,1];
  }
  if(pose==='wink'){tilt=-.095;turn=.055;gx=.018;out[8].scale[1]=.10;out[7].scale[1]=1.08;}
  out[1].rotation=quaternion(forward,turn,tilt);out[6].translation[0]+=gx;out[6].translation[1]+=gy;
  if(!still){const phase=t%5.8,b=phase>5.55?Math.max(.1,Math.abs(phase-5.675)/.125):1;out[7].scale[1]*=b;if(pose!=='wink')out[8].scale[1]*=b;}
  return out;
}
