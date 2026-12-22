// Coordinate registration in project units. Rotation order is yaw, pitch, roll (Z Y X).
export const identityPose = () => ({x:0,y:0,z:0,yaw:0,pitch:0,roll:0,scale:1});
const rad = Math.PI/180;
export function rotation(pose) {
  const [a,b,c]=[pose.yaw,pose.pitch,pose.roll].map(v=>v*rad);
  const u=Math.cos(a),v=Math.sin(a),w=Math.cos(b),t=Math.sin(b),s=Math.cos(c),r=Math.sin(c);
  return [u*w,u*t*r-v*s,u*t*s+v*r, v*w,v*t*r+u*s,v*t*s-u*r, -t,w*r,w*s];
}
export function movePoint([x,y,z],pose,R=rotation(pose)) {
  return [pose.x+pose.scale*(R[0]*x+R[1]*y+R[2]*z),
          pose.y+pose.scale*(R[3]*x+R[4]*y+R[5]*z),
          pose.z+pose.scale*(R[6]*x+R[7]*y+R[8]*z)];
}
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const centroid=ps=>[0,1,2].map(k=>ps.reduce((s,p)=>s+p[k],0)/ps.length);

function angles3D(A,B) {
  // At least three non-collinear matches are needed to determine tilt.
  for(const pts of [A,B]){
    const p=pts.reduce((a,b)=>dot(a,a)>dot(b,b)?a:b),l=dot(p,p);
    if(!pts.some(q=>l*dot(q,q)-dot(p,q)**2 > 1e-10*l*l))
      throw Error('Choose three non-collinear matches or keep the scan upright.');
  }
  const [a,b,c,d,e,f,g,h,i]=Array.from({length:9},(_,k)=>
    A.reduce((s,p,j)=>s+p[Math.floor(k/3)]*B[j][k%3],0));
  // Horn's symmetric quaternion matrix. Jacobi rotations give its largest eigenvector.
  const Q=[[a+e+i,f-h,g-c,b-d],[f-h,a-e-i,b+d,c+g],[g-c,b+d,e-a-i,f+h],[b-d,c+g,f+h,i-a-e]];
  const V=Q.map((row,j)=>row.map((_,k)=>Number(j===k)));
  for(let iter=0;iter<60;iter++) {
    let p=0,q=1;
    for(let j=0;j<4;j++)for(let k=j+1;k<4;k++)if(Math.abs(Q[j][k])>Math.abs(Q[p][q])){p=j;q=k}
    if(Math.abs(Q[p][q])<=1e-14*Math.max(...Q.map((row,j)=>Math.abs(row[j]))))break;
    const theta=Math.atan2(2*Q[p][q],Q[q][q]-Q[p][p])/2,C=Math.cos(theta),S=Math.sin(theta);
    function rotate(row){const x=row[p],y=row[q];row[p]=C*x-S*y;row[q]=S*x+C*y}
    Q.forEach(rotate);V.forEach(rotate);
    for(let k=0;k<4;k++){const x=Q[p][k],y=Q[q][k];Q[p][k]=C*x-S*y;Q[q][k]=S*x+C*y}
  }
  const best=Q.reduce((k,row,j)=>row[j]>Q[k][k]?j:k,0);
  const [w,x,y,z]=V.map(row=>row[best]);
  const pitch=Math.asin(Math.max(-1,Math.min(1,2*(w*y-z*x))));
  const locked=Math.abs(Math.cos(pitch))<1e-7;
  const yaw=locked?Math.atan2(2*(w*z-x*y),1-2*(x*x+z*z)):Math.atan2(2*(w*z+x*y),1-2*(y*y+z*z));
  const roll=locked?0:Math.atan2(2*(w*x+y*z),1-2*(x*x+y*y));
  return {yaw:yaw/rad,pitch:pitch/rad,roll:roll/rad};
}

export function register(matches,{tilt=false,rescale=false}={}) {
  if(matches.length<(tilt?3:2))throw Error(tilt?'Add at least three matches.':'Add at least two matches.');
  const source=matches.map(m=>m.source),target=matches.map(m=>m.target);
  const s=centroid(source),t=centroid(target);
  const A=source.map(p=>sub(p,s)),B=target.map(p=>sub(p,t));
  const pose=identityPose();
  if(tilt)Object.assign(pose,angles3D(A,B));
  else{
    let inner=0,cross=0;
    for(let i=0;i<A.length;i++){
      const [x,y]=A[i],[u,v]=B[i];
      inner+=x*u+y*v;cross+=x*v-y*u;
    }
    if(Math.hypot(inner,cross)<1e-14)throw Error('Use distinct, horizontally separated matches.');
    pose.yaw=Math.atan2(cross,inner)/rad;
  }
  if(rescale){
    const R=rotation(pose);
    pose.scale=A.reduce((sum,p,j)=>sum+dot(movePoint(p,pose,R),B[j]),0)/A.reduce((sum,p)=>sum+dot(p,p),0);
    if(!(pose.scale>0))throw Error('Check the matching point pairs.');
  }
  [pose.x,pose.y,pose.z]=sub(t,movePoint(s,pose));
  if(!Object.values(pose).every(Number.isFinite))throw Error('Invalid point coordinates.');
  return pose;
}
