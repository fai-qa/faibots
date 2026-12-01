export type Pose = 'listening' | 'thinking' | 'guiding' | 'celebrating' | 'wink'
export type Transform = {translation:number[];rotation:number[];scale:number[]}
export const POSES: Pose[]
export const materials: {name:string;color:number[];roughness:number;emissive?:number[]}[]
export const meshes: {name:string;positions:number[];normals:number[];indices:number[];material?:number}[]
export const nodes: {name:string;children?:number[];translation?:number[];rotation?:number[];mesh?:number;material?:number}[]
export function quaternion(x?:number,y?:number,z?:number):number[]
export function samplePose(pose?:Pose,seconds?:number,still?:boolean):Transform[]
