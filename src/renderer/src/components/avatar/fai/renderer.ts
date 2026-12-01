import {materials,meshes,nodes,samplePose,quaternion,type Pose,type Transform} from './geometry.mjs'

type Mat = Float32Array
const identity=()=>new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])
function multiply(a:Mat,b:Mat):Mat {
  const o=new Float32Array(16)
  for(let c=0;c<4;c++)for(let r=0;r<4;r++)for(let k=0;k<4;k++)o[c*4+r]=o[c*4+r]!+a[k*4+r]!*b[c*4+k]!
  return o
}
function compose({translation:t,rotation:q,scale:s}:Transform):Mat {
  const [x,y,z,w]=q as [number,number,number,number],x2=x+x,y2=y+y,z2=z+z,xx=x*x2,xy=x*y2,xz=x*z2,yy=y*y2,yz=y*z2,zz=z*z2,wx=w*x2,wy=w*y2,wz=w*z2
  return new Float32Array([(1-yy-zz)*s[0]!,(xy+wz)*s[0]!,(xz-wy)*s[0]!,0,(xy-wz)*s[1]!,(1-xx-zz)*s[1]!,(yz+wx)*s[1]!,0,(xz+wy)*s[2]!,(yz-wx)*s[2]!,(1-xx-yy)*s[2]!,0,t[0]!,t[1]!,t[2]!,1])
}
function projection(aspect:number):Mat {
  const f=1/Math.tan(30*Math.PI/360),near=.1,far=20
  return new Float32Array([f/aspect,0,0,0,0,f,0,0,0,0,(far+near)/(near-far),-1,0,0,2*far*near/(near-far),0])
}
const vertex=`attribute vec3 position;attribute vec3 normal;uniform mat4 world;uniform mat4 projection;varying vec3 n;varying vec3 p;void main(){vec4 v=world*vec4(position,1.);p=v.xyz;n=normalize(mat3(world)*normal);gl_Position=projection*v;}`
const fragment=`precision mediump float;varying vec3 n;varying vec3 p;uniform vec3 color;uniform vec3 emissive;uniform float roughness;void main(){vec3 N=normalize(n);vec3 L=normalize(vec3(-.55,.8,1.));vec3 V=normalize(-p);vec3 H=normalize(L+V);float diffuse=max(dot(N,L),0.);float broad=pow(max(dot(N,H),0.),mix(70.,22.,roughness));float rim=pow(1.-max(dot(N,V),0.),3.);float fill=max(dot(N,normalize(vec3(.7,.25,-.4))),0.);vec3 c=color*(.48+diffuse*.54+fill*.16)+vec3(.65,.77,1.)*broad*.30+vec3(.24,.42,.9)*rim*.11+emissive;gl_FragColor=vec4(c,1.);}`
export type EyeControls={gazeX?:number;gazeY?:number;leftOpen?:number;rightOpen?:number}
export function applyEyes(transforms:Transform[],eyes:EyeControls={}){
  transforms[6]!.translation[0] = transforms[6]!.translation[0]! + (eyes.gazeX??0)*.075;transforms[6]!.translation[1] = transforms[6]!.translation[1]! + (eyes.gazeY??0)*.06
  transforms[7]!.scale[1] = transforms[7]!.scale[1]! * Math.max(.04,eyes.leftOpen??1);transforms[8]!.scale[1] = transforms[8]!.scale[1]! * Math.max(.04,eyes.rightOpen??1)
  return transforms
}
export type CharacterView='front'|'three-quarter'|'side'|'back'
export function createRenderer(canvas:HTMLCanvasElement) {
  const gl=canvas.getContext('webgl',{alpha:true,antialias:true,premultipliedAlpha:false,preserveDrawingBuffer:false})
  if(!gl)throw new Error('WebGL unavailable')
  const shaders:WebGLShader[]=[]
  const shader=(kind:number,source:string)=>{const s=gl.createShader(kind);if(!s)throw new Error('Shader unavailable');gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){gl.deleteShader(s);throw new Error('Shader compilation failed')}shaders.push(s);return s}
  const program=gl.createProgram();if(!program)throw new Error('Program unavailable')
  const buffers:WebGLBuffer[]=[]
  const cleanup=()=>{buffers.forEach(b=>gl.deleteBuffer(b));shaders.forEach(s=>gl.deleteShader(s));gl.deleteProgram(program)}
  try {
  gl.attachShader(program,shader(gl.VERTEX_SHADER,vertex));gl.attachShader(program,shader(gl.FRAGMENT_SHADER,fragment));gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error('Program link failed')
  const position=gl.getAttribLocation(program,'position'),normal=gl.getAttribLocation(program,'normal')
  const world=gl.getUniformLocation(program,'world'),proj=gl.getUniformLocation(program,'projection'),color=gl.getUniformLocation(program,'color'),roughness=gl.getUniformLocation(program,'roughness'),emissive=gl.getUniformLocation(program,'emissive')
  const buffer=(target:number,data:Float32Array|Uint16Array)=>{const b=gl.createBuffer();if(!b)throw new Error('Buffer unavailable');buffers.push(b);gl.bindBuffer(target,b);gl.bufferData(target,data,gl.STATIC_DRAW);return b}
  const gpu=meshes.map(m=>({position:buffer(gl.ARRAY_BUFFER,new Float32Array(m.positions)),normal:buffer(gl.ARRAY_BUFFER,new Float32Array(m.normals)),index:buffer(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(m.indices)),count:m.indices.length}))
  let disposed=false,lastPose:Pose|undefined,start=0,previous:Transform[]|undefined,current:Transform[]|undefined
  function draw(pose:Pose,seconds:number,still:boolean,view:CharacterView,eyes:EyeControls={}) {
    if(disposed||gl!.isContextLost())return
    const width=Math.max(1,canvas.clientWidth),height=Math.max(1,canvas.clientHeight),dpr=Math.min(globalThis.devicePixelRatio||1,1.75)
    const pw=Math.round(width*dpr),ph=Math.round(height*dpr)
    if(canvas.width!==pw||canvas.height!==ph){canvas.width=pw;canvas.height=ph}
    gl!.viewport(0,0,pw,ph);gl!.clearColor(0,0,0,0);gl!.clear(gl!.COLOR_BUFFER_BIT|gl!.DEPTH_BUFFER_BIT);gl!.enable(gl!.DEPTH_TEST);gl!.enable(gl!.CULL_FACE);gl!.cullFace(gl!.BACK)
    gl!.useProgram(program);gl!.enableVertexAttribArray(position);gl!.enableVertexAttribArray(normal)
    const aspect=width/height
    gl!.uniformMatrix4fv(proj,false,projection(aspect))
    const angle={front:0,'three-quarter':-.32,side:-1.35,back:Math.PI}[view]
    const distance=aspect<.9?4.1:3.7
    const camera=multiply(compose({translation:[0,-.76,-distance],rotation:quaternion(.10,0,0),scale:[1,1,1]}),compose({translation:[0,0,0],rotation:quaternion(0,angle,0),scale:[1,1,1]}))
    if(pose!==lastPose){previous=current;start=seconds;lastPose=pose}
    let transforms=applyEyes(samplePose(pose,seconds,still),eyes)
    const ratio=still?1:Math.min(1,(seconds-start)/.38),blend=ratio*ratio*(3-2*ratio)
    if(previous&&blend<1)transforms=transforms.map((target,i)=>{
      const lerp=(key:keyof Transform)=>target[key].map((v,j)=>previous![i]![key][j]!+(v-previous![i]![key][j]!)*blend)
      const q=lerp('rotation'),length=Math.hypot(...q)
      return {translation:lerp('translation'),scale:lerp('scale'),rotation:q.map(v=>v/length)}
    })
    current=transforms
    const visit=(id:number,parent:Mat)=>{
      const transform=multiply(parent,compose(transforms[id]!)),node=nodes[id]!
      if(node.mesh!==undefined){
        const m=gpu[node.mesh]!,mat=materials[node.material??0]!
        gl!.bindBuffer(gl!.ARRAY_BUFFER,m.position);gl!.vertexAttribPointer(position,3,gl!.FLOAT,false,0,0)
        gl!.bindBuffer(gl!.ARRAY_BUFFER,m.normal);gl!.vertexAttribPointer(normal,3,gl!.FLOAT,false,0,0)
        gl!.bindBuffer(gl!.ELEMENT_ARRAY_BUFFER,m.index)
        gl!.uniformMatrix4fv(world,false,multiply(camera,transform));gl!.uniform3fv(color,mat.color.slice(0,3));gl!.uniform3fv(emissive,mat.emissive||[0,0,0]);gl!.uniform1f(roughness,mat.roughness)
        gl!.drawElements(gl!.TRIANGLES,m.count,gl!.UNSIGNED_SHORT,0)
      }
      node.children?.forEach(child=>visit(child,transform))
    }
    visit(0,identity())
  }
  return {draw,dispose(){if(disposed)return;disposed=true;cleanup()}}
  } catch(error) { cleanup(); throw error }
}
