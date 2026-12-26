// Survey adjustments use the measured surface as a starting point on every solve.
// The inputs, station coordinates and original solved positions are never edited.
export function calibratedCopy(source, name) {
  const N = structuredClone(source);
  N.name = name;
  N.pids = {};
  N.gSurf = N.gSt = null;
  N.family = source.family ?? source.gSurf;
  N.locked = true;
  N.cal ??= {lengths: [], pins: [], strength: 10};
  N.cal.from = source.name;
  return N;
}

export function scaleCalibration(cal, factor) {
  if (!cal) return;
  for (const e of cal.lengths) e.d *= factor;
  for (const p of cal.pins) for (const k of ['x','y','z']) if (p[k] != null) p[k] *= factor;
}

export function lengthError(sol, e) {
  const a = sol.get(e.a), b = sol.get(e.b);
  return a && b ? Math.hypot(a.x-b.x, a.y-b.y, a.z-b.z) - e.d : null;
}

// Conjugate gradients for (J'WJ + damping I) step = -J'Wr.
// Each distance touches at most four coordinates. Keep the system sparse.
function stepFor(rows, size, damping) {
  const step = new Float64Array(size), residual = new Float64Array(size);
  const scatter = (v, row, scale) => {
    const {i,j,ux,uy} = row;
    if (i != null) { v[i] += ux*scale; v[i+1] += uy*scale; }
    if (j != null) { v[j] -= ux*scale; v[j+1] -= uy*scale; }
  };
  for (const row of rows) scatter(residual,row,-row.w*row.err);
  const dot = (a,b) => a.reduce((s,v,i) => s+v*b[i],0);
  const dir = residual.slice(), prod = new Float64Array(size);
  let rr = dot(residual,residual);
  const tol = rr * 1e-18;
  for (let k=0; k<Math.min(200,size*2) && rr>tol; k++) {
    for (let t=0; t<size; t++) prod[t] = damping*dir[t];
    for (const row of rows) {
      const {i,j,ux,uy} = row;
      const at = p => p == null ? 0 : ux*dir[p]+uy*dir[p+1];
      scatter(prod,row,row.w*(at(i)-at(j)));
    }
    const alpha = rr / dot(dir,prod);
    for (let t=0; t<size; t++) {
      step[t] += alpha*dir[t];
      residual[t] -= alpha*prod[t];
    }
    const next = dot(residual,residual);
    for (let t=0; t<size; t++) dir[t] = residual[t] + next/rr*dir[t];
    rr = next;
  }
  return step;
}

export function adjustSurvey(N, raw) {
  const sol = new Map(Array.from(raw, ([id,p]) => [id, {...p}]));
  const {pins,lengths,strength} = N.cal;
  const fixed = new Set(), knownZ = new Set();
  for (const n of N.nodes) {
    if (n.kind === 'station') fixed.add(n.id);
    if (n.z != null) knownZ.add(n.id);
  }
  for (const p of pins) {
    if (fixed.has(p.id)) continue;
    if (p.x != null && p.y != null) {
      fixed.add(p.id);
      sol.set(p.id, {...(sol.get(p.id) || {k:0,z:0}), x:p.x, y:p.y, fixed:true});
    }
    if (p.z != null && sol.has(p.id)) {
      sol.get(p.id).z = p.z;
      knownZ.add(p.id);
    }
  }
  if (!pins.length && !lengths.length) return sol;
  const ix = new Map();
  for (const id of sol.keys()) if (!fixed.has(id)) ix.set(id,ix.size*2);
  const rows = [];
  function add(e,w,manual) {
    const a=sol.get(e.a), b=sol.get(e.b);
    if (!a || !b || (!ix.has(e.a) && !ix.has(e.b))) return;
    // Keep the original survey convention for a missing laser/target height.
    const dz = manual || (!e.flat && knownZ.has(e.a) && knownZ.has(e.b)) ? a.z-b.z : 0;
    rows.push({i:ix.get(e.a),j:ix.get(e.b),a,b,d:e.d,dz,w});
  }
  N.dists.forEach(e=>add(e,1,false));
  lengths.forEach(e=>add(e,strength**2,true));
  const evalCost = () => {
    let cost = 0;
    for (const r of rows) {
      const dx=r.a.x-r.b.x, dy=r.a.y-r.b.y, l=Math.hypot(dx,dy,r.dz);
      r.ux=l ? dx/l : 0;
      r.uy=l ? dy/l : 0;
      r.err=l-r.d;
      cost+=r.w*r.err*r.err;
    }
    return cost;
  };
  let cost=evalCost(), damping=1e-3;
  for (let k=0; k<50 && cost>0; k++) {
    const step=stepFor(rows,ix.size*2,damping);
    const prev=[];
    for (const [id,i] of ix) {
      const p=sol.get(id);
      prev.push([p,p.x,p.y]);
      p.x+=step[i]; p.y+=step[i+1];
    }
    const next=evalCost();
    if (next < cost) {
      if (cost-next < 1e-11*cost) break;
      cost=next;
      damping=Math.max(1e-9,damping/3);
    } else {
      for (const [p,x,y] of prev) { p.x=x; p.y=y; }
      evalCost();
      damping*=10;
      if (damping>1e8) break;
    }
  }
  return sol;
}

// Read only independent measured lengths. Never use a model-derived CSV column as a control.
export function readLengths(text, nodes, sol, unitsPerMetre) {
  const lines=text.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  const names=new Map(nodes.map(n=>[n.label.trim().toLowerCase(),n.id]));
  const header=lines[0].split(',').map(s=>s.trim().toLowerCase());
  const notebook=header.indexOf('notebook (m)');
  const lengths=[];
  for (const [i,line] of lines.entries()) {
    if (!line.trim() || (i===0 && notebook>=0)) continue;
    const cols=line.trim().split(notebook>=0 ? ',' : /[\s,;]+/);
    if (notebook>=0 && !cols[notebook]?.trim()) continue;
    const [a,b]=cols.slice(0,2).map(s=>names.get(s.trim().toLowerCase()));
    const d=notebook>=0 ? Number(cols[notebook])*unitsPerMetre : Number(cols[2]);
    if ((notebook<0 && cols.length!==3) || !sol.has(a) || !sol.has(b) || a===b || !Number.isFinite(d) || d<=0)
      throw new Error('Check line '+(i+1)+'. Use two placed point names and a positive distance.');
    lengths.push({a,b,d});
  }
  if (!lengths.length) throw new Error('No measured distances found.');
  return lengths;
}

// Height of a spot from the laser's tilt: station height + distance x sin(tilt). A reading marked flat holds the horizontal length
// instead; its slope (height / length) comes from the laser's own numbers when there are any. Each reading's error grows with its distance.
// A height typed by hand always wins; this is used only when there is none. off = largest disagreement between stations.
export function tiltHeight(N,id){
  const by=new Map(N.nodes.map(n=>[n.id,n]));
  const list=N.dists.filter(e=>e.b===id&&e.tilt!=null&&by.get(e.a)?.kind==='station').map(e=>({z:(by.get(e.a).z??0)+e.d*(e.flat?e.slope??Math.tan(e.tilt*Math.PI/180):Math.sin(e.tilt*Math.PI/180)),w:1/e.d**2}));
  if(!list.length)return null;
  const z=list.reduce((s,q)=>s+q.z*q.w,0)/list.reduce((s,q)=>s+q.w,0);
  return {z,off:Math.max(...list.map(q=>Math.abs(q.z-z)))};
}
// A dial angle is accurate to about a degree, far less exact than the laser.
const DIAL=Math.PI/180;

/* The solver. Every reading is a slant distance unless it is marked flat (already horizontal); with the two heights it becomes a flat distance. A point without a height is
   assumed to be level with the laser, unless a reading carries the laser's tilt. A reading can also carry a turning angle (clockwise from
   the direction to B, or to A when standing elsewhere): it places a spot from one station and settles which side it is on. A = (0,0), B = (L,0). Other nodes are placed from two placed nodes (two circles meet in two spots:
   the user's own choice for that node decides, else a turning angle, a third reading, or where it was before), then all positions are refined together by least squares. */
export function solveNetwork(N,sd){
  const nodes=N.nodes.map(n=>{const t=n.kind==='point'&&n.z==null?tiltHeight(N,n.id):null;return t?{...n,z:t.z}:n}),by=new Map(nodes.map(n=>[n.id,n]));
  const hlen=e=>{const a=by.get(e.a),b=by.get(e.b);if(!a||!b||a===b)return null;if(e.flat)return e.d>0?e.d:null;const za=a.z!=null?a.z:(b.z!=null?b.z:0),zb=b.z!=null?b.z:za,v=e.d*e.d-(zb-za)**2;return v>0?Math.sqrt(v):null};
  const cons=new Map(nodes.map(n=>[n.id,[]]));
  N.dists.forEach((e,i)=>{const h=hlen(e);if(h==null)return;cons.get(e.a)&&cons.get(e.a).push({o:e.b,h,i});cons.get(e.b)&&cons.get(e.b).push({o:e.a,h,i,turn:by.get(e.a).kind==='station'?e.turn:null})});
  const sol=new Map(),res=new Map(),out={sol,cons,res,errors:new Map(),rings:[],need:null,L:0};
  const ab=(cons.get('A')||[]).filter(c=>c.o==='B');if(!ab.length){out.need='ab';return out}
  const L=ab.reduce((s,c)=>s+c.h,0)/ab.length;out.L=L;
  sol.set('A',{x:0,y:0,fixed:true});sol.set('B',{x:L,y:0,fixed:true});
  const circ=(p,r1,q,r2)=>{const dx=q.x-p.x,dy=q.y-p.y,d=Math.hypot(dx,dy);if(d<1e-9)return null;const a=(r1*r1-r2*r2+d*d)/(2*d);let h2=r1*r1-a*a;
    if(h2<0){if(-h2<4*sd*Math.max(r1,r2)+sd*sd)h2=0;else return null}const h=Math.sqrt(h2),mx=p.x+a*dx/d,my=p.y+a*dy/d;return [[mx-h*dy/d,my+h*dx/d],[mx+h*dy/d,my-h*dx/d]]};
  const idx=id=>nodes.findIndex(n=>n.id===id);
  // The position remembered for this node alone: which side of the line between two named stations. It still works when another pair is used.
  const chosen=(n,cand)=>{const m=N.pick?.[n.id],p=m&&sol.get(m.p),q=m&&sol.get(m.q);if(p&&q){
      const on=cand.map(c=>(q.x-p.x)*(c[1]-p.y)-(q.y-p.y)*(c[0]-p.x)>0===m.left);if(on[0]!==on[1])return Number(on[1])}
    return null};
  const aimed=c=>{const p=sol.get(c.o),q=sol.get(c.o==='A'?'B':'A');if(c.turn==null||!q)return null;const t=Math.atan2(q.y-p.y,q.x-p.x)-c.turn*Math.PI/180;return [p.x+c.h*Math.cos(t),p.y+c.h*Math.sin(t)]};
  // Locate reference stations before their targets, even when C was added later.
  const ordered=[...nodes.filter(n=>n.kind==='station'),...nodes.filter(n=>n.kind!=='station')];
  for(let changed=true;changed;){changed=false;
    for(const n of ordered){if(sol.has(n.id))continue;
      const cs=cons.get(n.id).filter(c=>sol.has(c.o)),dial=n.kind==='point'?cs.map(aimed).find(Boolean):null;
      if(cs.length===1&&dial){sol.set(n.id,{x:dial[0],y:dial[1]});changed=true;continue}
      if(cs.length<2)continue;
      // A noisy pair may have no intersection. Use the longest feasible pair as
      // the initial guess, and use every available range in the fit below.
      let best=null;
      for(let i=0;i<cs.length;i++)for(let j=i+1;j<cs.length;j++){
        let a=cs[i],b=cs[j];if(idx(a.o)>idx(b.o))[a,b]=[b,a];
        const p=sol.get(a.o),q=sol.get(b.o),base=Math.hypot(p.x-q.x,p.y-q.y);
        if(base<1e-9||base<=(best?.base||0))continue;
        const cand=circ(p,a.h,q,b.h);if(cand)best={cand,base,p:a.o,q:b.o};
      }
      let xy,two;
      if(best){
        const {cand}=best;
        const rs=cand.map(c=>cs.reduce((t,k)=>{const q=sol.get(k.o);return t+(Math.hypot(c[0]-q.x,c[1]-q.y)-k.h)**2},0));
        const kept=chosen(n,cand),mine=N.pick?.[n.id]?.set?kept:null;
        const angle=dial?Number(Math.hypot(cand[1][0]-dial[0],cand[1][1]-dial[1])<Math.hypot(cand[0][0]-dial[0],cand[0][1]-dial[1])):null;
        const third=cs.length>=3&&Math.abs(rs[0]-rs[1])>4*sd*sd?Number(rs[1]<rs[0]):null;
        const pick=mine??angle??third??kept??Number((N.side!=='right')===!!N.flip?.[n.id]);
        // both places that fit the two readings, and what decided between them
        if(Math.hypot(cand[0][0]-cand[1][0],cand[0][1]-cand[1][1])>4*sd)two={p:best.p,q:best.q,left:pick===0,alt:cand[1-pick],
          by:mine!=null?'you':angle!=null?'angle':third!=null?'third':null,against:mine!=null&&(angle??third??mine)!==mine};
        xy=cand[pick];
      }else if(cs.length>=3){
        // No pair crosses. Subtract squared ranges from the first to give
        // linear XY equations. Only seed a fit with non-collinear references.
        const p=sol.get(cs[0].o);let xx=0,yy=0,xySum=0,xr=0,yr=0;
        for(const c of cs.slice(1)){
          const q=sol.get(c.o),x=q.x-p.x,y=q.y-p.y,r=(cs[0].h**2-c.h**2+x*x+y*y)/2;
          xx+=x*x;xySum+=x*y;yy+=y*y;xr+=x*r;yr+=y*r;
        }
        const det=xx*yy-xySum**2;if(det<=1e-10*(xx+yy)**2)continue;
        xy=[p.x+(yy*xr-xySum*yr)/det,p.y+(xx*yr-xySum*xr)/det];
      }else continue;
      sol.set(n.id,{x:xy[0],y:xy[1],...(two&&{two})});changed=true}}
  for(const n of nodes){if(sol.has(n.id))continue;const cs=cons.get(n.id).filter(c=>sol.has(c.o));if(cs.length===1)out.rings.push({id:n.id,c:sol.get(cs[0].o),r:cs[0].h,from:cs[0].o})}
  const free=nodes.filter(n=>sol.has(n.id)&&!sol.get(n.id).fixed);
  for(let it=0;it<80;it++){let mv=0;
    for(const n of free){const P=sol.get(n.id);let a=0,b=0,d=0,gx=0,gy=0;
      for(const c of cons.get(n.id)){const q=sol.get(c.o);if(!q)continue;const dx=P.x-q.x,dy=P.y-q.y,r=Math.hypot(dx,dy);if(r<1e-9)continue;const ux=dx/r,uy=dy/r,e=r-c.h;a+=ux*ux;b+=ux*uy;d+=uy*uy;gx+=ux*e;gy+=uy*e}
      const det=a*d-b*b;if(det<1e-4)continue;const sx=-(d*gx-b*gy)/det,sy=-(-b*gx+a*gy)/det;P.x+=.8*sx;P.y+=.8*sy;mv=Math.max(mv,Math.abs(sx),Math.abs(sy))}
    if(mv<1e-7)break}
  for(const n of nodes){const P=sol.get(n.id);if(!P)continue;let a=0,b=0,d=0,k=0;
    for(const c of cons.get(n.id)){const q=sol.get(c.o);if(!q)continue;const dx=P.x-q.x,dy=P.y-q.y,r=Math.hypot(dx,dy)||1e-9,ux=dx/r,uy=dy/r;a+=ux*ux;b+=ux*uy;d+=uy*uy;k++}
    P.k=k;const det=a*d-b*b;P.sig=det>1e-6?sd*Math.sqrt((a+d)/det):Infinity;if(k===1&&!P.fixed){P.dial=true;P.sig=Math.hypot(sd,cons.get(n.id).find(c=>sol.has(c.o)).h*DIAL)}P.weak=k>=2&&(det<0.12*k*k/4*1.0&&k===2||P.sig>6*sd);
  }
  for(const [id,p] of sol){
    const partner=cons.get(id).map(c=>by.get(c.o)).find(n=>n.z!=null);
    p.z=by.get(id).z??partner?.z??0;
  }
  if(N.cal){
    out.raw=sol;
    out.sol=adjustSurvey({...N,nodes},sol);
    out.rings=out.rings.filter(r=>!out.sol.has(r.id));
  }
  // Report errors in the measured slant distances. An assumed, missing
  // height contributes zero vertical difference, just as in the placement.
  const pinnedZ=new Set((N.cal?.pins||[]).filter(p=>p.z!=null).map(p=>p.id));
  const hasZ=id=>by.get(id)?.z!=null||pinnedZ.has(id);
  N.dists.forEach((e,i)=>{
    const a=out.sol.get(e.a),b=out.sol.get(e.b);if(!a||!b)return;
    const dz=!e.flat&&hasZ(e.a)&&hasZ(e.b)?a.z-b.z:0;
    const delta=Math.hypot(a.x-b.x,a.y-b.y,dz)-e.d;
    out.errors.set(i,delta);
    if(Math.abs(delta)>Math.max(5*sd,.003*e.d))res.set(i,delta);
  });
  return out;
}
// The same traversal is used for an on-screen shot, a hardware button and Enter.
// Re-measurement is deliberate and session-only. Never wrap onto a filled row.
export function nextStationRow(network,station,after,repeat=false) {
  const rows=network.nodes.filter(n=>n.kind==='point');
  if(network.dir==='up')rows.reverse();
  const filled=new Set(network.dists.filter(e=>e.a===station).map(e=>e.b));
  const start=after==null?0:rows.findIndex(n=>n.id===after)+1;
  for(let i=start;i<rows.length;i++)if(repeat||!filled.has(rows[i].id))return rows[i].id;
  return 'draft';
}
// Remember where every node is now, so that changing one never moves another. A new spot takes the position nearest its neighbour in the
// list: a walk along a wall or a row stays together, whichever way the stations lie.
export function keepPlaces(N,sol){
  N.pick??={};
  const spots=N.nodes.filter(n=>n.kind==='point'),at=new Map(spots.filter(n=>N.pids[n.id]&&sol.has(n.id)).map(n=>[n.id,sol.get(n.id)]));
  for(const n of N.nodes){
    const q=sol.get(n.id),two=q?.two;if(!q)continue;
    let left=two?.left,here=q;
    if(two&&!two.by&&n.kind==='point'&&!N.pids[n.id]&&!N.pick[n.id]&&!N.flip?.[n.id]){
      const i=spots.indexOf(n);let near=null,gap=Infinity;
      spots.forEach((m,j)=>{if(at.has(m.id)&&Math.abs(i-j)<gap){gap=Math.abs(i-j);near=at.get(m.id)}});
      const alt={x:two.alt[0],y:two.alt[1]};
      if(near&&Math.hypot(alt.x-near.x,alt.y-near.y)<Math.hypot(q.x-near.x,q.y-near.y)){left=!left;here=alt}
    }
    if(n.kind==='point')at.set(n.id,here);
    if(two)N.pick[n.id]={p:two.p,q:two.q,left,...(N.pick[n.id]?.set&&two.by==='you'&&{set:true})};
  }
}
