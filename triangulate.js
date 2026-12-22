// Triangles between measured points. g is the point group (surface, alpha), pts its points {id,x,y,z}.
// Triangles come back as lists of point ids.
/* 2D Delaunay (Bowyer-Watson, jittered so regular grids work) for height maps: triangles of points seen from above */
export function delaunay2(P){
  const n=P.length;if(n<3)return [];
  let x0=1/0,x1=-1/0,y0=1/0,y1=-1/0;P.forEach(([x,y])=>{x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)});
  const dm=Math.max(x1-x0,y1-y0)||1,mx=(x0+x1)/2,my=(y0+y1)/2;let sd=99;const rn=()=>(sd=(sd*16807)%2147483647)/2147483647-.5;
  const Q=P.map(([x,y])=>[x+rn()*dm*1e-6,y+rn()*dm*1e-6]);
  Q.push([mx-1000*dm,my-dm],[mx,my+1000*dm],[mx+1000*dm,my-dm]);
  const mkT=(a,b,c)=>{const [ax,ay]=Q[a],[bx,by]=Q[b],[cx,cy]=Q[c],d=2*(ax*(by-cy)+bx*(cy-ay)+cx*(ay-by));if(!d)return null;
    const ux=((ax*ax+ay*ay)*(by-cy)+(bx*bx+by*by)*(cy-ay)+(cx*cx+cy*cy)*(ay-by))/d,uy=((ax*ax+ay*ay)*(cx-bx)+(bx*bx+by*by)*(ax-cx)+(cx*cx+cy*cy)*(bx-ax))/d;
    return {v:[a,b,c],x:ux,y:uy,r2:(ax-ux)**2+(ay-uy)**2}};
  let T=[mkT(n,n+1,n+2)];
  for(let i=0;i<n;i++){
    const [px,py]=Q[i],bad=[],keep=[];
    for(const t of T)((px-t.x)**2+(py-t.y)**2<t.r2?bad:keep).push(t);
    const cnt=new Map();
    for(const t of bad){const [a,b,c]=t.v;for(const e of [[a,b],[b,c],[c,a]]){const k=e[0]<e[1]?e[0]+','+e[1]:e[1]+','+e[0];const q=cnt.get(k);q?q.n++:cnt.set(k,{e,n:1})}}
    T=keep;for(const {e,n:m} of cnt.values())if(m===1){const t=mkT(e[0],e[1],i);if(t)T.push(t)}
  }
  return T.filter(t=>t.v.every(i=>i<n)).map(t=>t.v);
}
export function heightTris(g,pts){
  if(pts.length<3)return [];
  const tr=delaunay2(pts.map(p=>[p.x,p.y]));
  const len=t=>Math.max(...[[0,1],[1,2],[2,0]].map(([i,j])=>Math.hypot(pts[t[i]].x-pts[t[j]].x,pts[t[i]].y-pts[t[j]].y)));
  const L=tr.map(len),mx=Math.max(...L,0),lim=g.alpha>=1?Infinity:g.alpha*mx;
  return tr.filter((t,i)=>L[i]<=lim).map(t=>t.map(i=>pts[i].id));
}
/* 3D Delaunay by brute force (every 4 points with an empty circumsphere) + alpha filter. Points are jittered by 1e-5 of
   the size only for the triangulation, so cospherical/coplanar input (boxes!) works. Cached per point set. */
const _del=new Map();
export function delaunay3(pts){
  const key=pts.map(p=>p.id+':'+p.x+','+p.y+','+p.z).join('|');
  if(_del.has(key))return _del.get(key);
  const n=pts.length,size=k=>Math.max(...pts.map(p=>p[k]))-Math.min(...pts.map(p=>p[k]));
  const span=Math.max(Math.sqrt(size('x')**2+size('y')**2+size('z')**2),1e-9);
  let seed=12345;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647-.5;
  const X=pts.map(p=>[p.x+rnd()*span*1e-5,p.y+rnd()*span*1e-5,p.z+rnd()*span*1e-5]);
  const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],
    crs=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const mk=(i,j,k,l)=>{
    const a=X[i],u=sub(X[j],a),v=sub(X[k],a),w=sub(X[l],a),den=2*dot(u,crs(v,w));
    if(Math.abs(den)<1e-300)return null;
    const A=crs(v,w),B=crs(w,u),C=crs(u,v),uu=dot(u,u),vv=dot(v,v),ww=dot(w,w);
    const o=[(uu*A[0]+vv*B[0]+ww*C[0])/den,(uu*A[1]+vv*B[1]+ww*C[1])/den,(uu*A[2]+vv*B[2]+ww*C[2])/den];
    return {v:[i,j,k,l],c:[a[0]+o[0],a[1]+o[1],a[2]+o[2]],r2:dot(o,o)};
  };
  const tets=[];
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)for(let k=j+1;k<n;k++)for(let l=k+1;l<n;l++){
    const t=mk(i,j,k,l);if(!t)continue;
    const lim=t.r2*(1-1e-10);let ok=true;
    for(let m=0;m<n&&ok;m++){if(m===i||m===j||m===k||m===l)continue;
      const d=sub(X[m],t.c);if(dot(d,d)<lim)ok=false}
    if(ok)tets.push(t);
  }
  if(_del.size>16)_del.clear();
  const r={tets,span};_del.set(key,r);return r;
}
export function alphaTris(g,pts){
  if(pts.length<4||pts.length>70)return [];
  try{
    const {tets,span}=delaunay3(pts),lim=(g.alpha*span)**2*0.25;
    const cnt=new Map();
    for(const t of tets){
      if(t.r2>lim)continue;
      const [a,b,c,d]=t.v;
      for(const f of [[a,b,c],[a,b,d],[a,c,d],[b,c,d]]){const k=f.slice().sort((x,y)=>x-y).join(',');const e=cnt.get(k);e?e.n++:cnt.set(k,{f,n:1})}
    }
    const ids=pts.map(p=>p.id);
    return [...cnt.values()].filter(e=>e.n===1).map(e=>e.f.map(i=>ids[i]));
  }catch(e){console.warn(e);return []}
}
