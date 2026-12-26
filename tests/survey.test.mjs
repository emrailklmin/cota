import test from 'node:test';
import assert from 'node:assert/strict';
import {solveNetwork, tiltHeight, nextStationRow, calibratedCopy, keepPlaces, readLengths, lengthError, scaleCalibration} from '../survey.js';
import {identityPose, movePoint, register} from '../registration.js';
import {readContainer} from '../laser.js';

const near=(x,y,tol=1e-6)=>assert.ok(Math.abs(x-y)<tol, x+' does not match '+y);
function fixture(){
  const nodes=Array.from('AB12C',id=>({id,label:id,kind:'ABC'.includes(id)?'station':'point',z:0}));
  const coords={A:[0,0],B:[9000,0],C:[4000,3100],1:[1900,2400],2:[2600,-2400]};
  const dists=['AB','A1','B1','A2','B2','AC','BC','C1','C2'].map(([a,b])=>{
    const [x,y]=coords[a],[u,v]=coords[b];return {a,b,d:Math.hypot(x-u,y-v)};
  });
  return {name:'original',gSurf:3,gSt:4,pids:{1:5,2:6},nodes,dists,flip:{},side:'left'};
}

test('third station resolves a reflection even when it follows the targets in the sheet',()=>{
  const N=fixture();
  const raw=solveNetwork(N,3);
  near(raw.sol.get('1').y,2400);
  near(raw.sol.get('2').y,-2400);
  assert.equal(raw.res.size,0);
  N.dists=N.dists.filter(e=>e.a!=='C');
  near(solveNetwork(N,3).sol.get('2').y,2400);
  N.flip[2]=true;
  near(solveNetwork(N,3).sol.get('2').y,-2400);
});
test('inconsistent ranges stay intact, with individual signed differences',()=>{
  const N=fixture(); N.dists[7].d+=125;
  const before=structuredClone(N),s=solveNetwork(N,3);
  assert.deepEqual(N,before);
  assert.ok(s.res.size>0);
  for(const [i,e] of N.dists.entries())near(s.errors.get(i),lengthError(s.sol,e));
  assert.equal(s.sol.get('A').x,0); assert.equal(s.sol.get('B').x,9000);
});
test('non-intersecting ranges can seed a three-station fit, never invent a two-station position',()=>{
  const N=fixture();
  for(const e of N.dists)if(e.b==='1')e.d=1000;
  let s=solveNetwork(N,3);
  assert.ok(Number.isFinite(s.sol.get('1').x)&&s.res.size>0);
  N.dists=N.dists.filter(e=>e.a!=='C');
  assert.ok(!solveNetwork(N,3).sol.has('1'));
});
test('independent versions adjust check distances while preserving all stations and raw values',()=>{
  const N=fixture(),before=structuredClone(N),original=solveNetwork(N,3);
  const c=calibratedCopy(N,'adjusted');
  assert.deepEqual(c.pids,{});assert.equal(c.gSurf,null);assert.equal(c.gSt,null);
  assert.deepEqual(solveNetwork(c,3).sol,original.sol);
  const d={a:'1',b:'2',d:5010};c.cal.lengths.push(d);
  const s=solveNetwork(c,3);
  assert.ok(Math.abs(lengthError(s.sol,d))<2);
  assert.ok(Math.abs(lengthError(s.raw,d))>100);
  assert.deepEqual(original.sol,s.raw);assert.deepEqual(before,N);
  for(const k of 'ABC')assert.deepEqual(original.sol.get(k),s.sol.get(k));
  const next=calibratedCopy(c,'adjusted again');
  next.cal.lengths[0].d=4900;
  next.cal.pins.push({id:'1',x:2000,y:2300,z:100});
  assert.equal(c.cal.lengths[0].d,5010);
  assert.equal(c.cal.pins.length,0);
  const p=solveNetwork(next,3).sol.get('1');
  assert.deepEqual([p.x,p.y,p.z],[2000,2300,100]);
  c.cal.lengths=[];
  assert.deepEqual(solveNetwork(c,3).sol,original.sol);
});
test('a vertical control changes plan distances without changing slant readings',()=>{
  const n=fixture();n.dists=n.dists.filter(e=>e.a!=='C');
  const c=calibratedCopy(n,'height');
  c.cal.pins.push({id:'1',z:400});
  const p=solveNetwork(c,3).sol.get('1');
  near(p.z,400);near(p.y,Math.sqrt(2400**2-400**2));
  assert.equal(n.nodes[2].z,0);
  scaleCalibration(c.cal,.001);near(c.cal.pins[0].z,.4);
});
test('CSV import accepts independent notebook values only and validates unknown labels',()=>{
  const n=fixture(),s=solveNetwork(n,3);
  const csv='\uFEFFPoint 1,Point 2,Model distance (m),Notebook (m)\n1,2,4.87,5.03\n1,A,1.31,';
  const items=readLengths(csv,n.nodes,s.sol,1000);
  assert.deepEqual(items,[{a:'1',b:'2',d:5030}]);
  assert.deepEqual(readLengths('1 2 5030',n.nodes,s.sol,1000),items);
  for(const line of ['1,3,300','1 2 -1','1 1 4','2 1 200 300'])assert.throws(()=>readLengths(line,n.nodes,s.sol,1));
});
test('fit translations, upright and tilted rotations and optional uniform scale',()=>{
  const points=[[0,0,0],[11,1,1],[4,2,0],[0,6,9]];
  for(const tilt of [false,true])for(const rescale of [false,true]){
    const pose={...identityPose(),x:124,y:-600,z:352,yaw:-120,roll:tilt?71:0,pitch:tilt?-29:0,scale:rescale?3.5:1};
    const pairs=points.map(source=>({source,target:movePoint(source,pose)}));
    const fit=register(pairs.slice(0,tilt?3:2),{tilt,rescale});
    for(const {source,target} of pairs)movePoint(source,fit).forEach((v,i)=>near(v,target[i]));
  }
});
test('reject coincident or collinear scan control points',()=>{
  const pairs=[0,1,2].map(x=>({source:[x,0,0],target:[0,x,0]}));
  assert.throws(()=>register(pairs,{tilt:true}));
  assert.throws(()=>register([pairs[0],pairs[0]]));
});
test('laser walks the current station in either direction without overwriting finished rows',()=>{
  const n=fixture();
  n.nodes.push({id:'3',kind:'point'},{id:'4',kind:'point'});
  n.dists.push({a:'B',b:'4',d:3000});
  assert.equal(nextStationRow(n,'A'),'3');
  assert.equal(nextStationRow(n,'A','3'),'4');
  assert.equal(nextStationRow(n,'B','3'),'draft');
  assert.equal(nextStationRow(n,'B','1',true),'2');
  n.dir='up';
  assert.equal(nextStationRow(n,'B'),'3');
  assert.equal(nextStationRow(n,'A'),'4');
  assert.equal(nextStationRow(n,'A','4'),'3');
  assert.equal(nextStationRow(n,'B','3',true),'2');
  assert.equal(nextStationRow(n,'B','1',true),'draft');
  assert.deepEqual(n.nodes.map(p=>p.id),Array.from('AB12C34'));
});

/* ---------- distance with tilt and turning angle ---------- */
const bytes=hex=>new DataView(Uint8Array.from(hex.match(/../g),x=>parseInt(x,16)).buffer);
const container=(mode,edge,on,...f)=>{const v=new DataView(new ArrayBuffer(20));v.setUint8(0,0xC0);v.setUint8(1,0x55);v.setUint8(2,16);v.setUint8(3,mode<<2|edge);v.setUint8(4,on);f.forEach((x,i)=>v.setFloat32(7+4*i,x,true));return v};

test('the real PLR 50 C messages give the beam distance and tilt, never the calculated length',()=>{
  const real=[['c055102e009b06afcffe3fec2fff3fefa851c020',1.9936,-3.28],['c055102e009a06b6f7f83f8104f93f6508723fd2',1.9454,.95],
    ['c055102e009906758ae83fe31415402e2a1a428a',2.3294,38.54],['c055102e00980668e6f53f20d20f40d55ff84164',2.2472,31.05]];
  for(const [hex,beam,tilt] of real){const r=readContainer(bytes(hex));near(r.metres,beam,1e-4);near(r.tilt,tilt,.01);assert.equal(r.edge,2)}
  const plain=readContainer(bytes('c0551006009706'+'42ad213f'+'0000000000000000'+'5c'));
  near(plain.metres,.6316,1e-4);assert.equal(plain.tilt,undefined);
});
test('messages that hold no distance are refused or ignored',()=>{
  assert.match(readContainer(container(4,0,0,9.378,2.2,4.1)).error,/area/);
  assert.match(readContainer(container(8,0,0,13.5)).error,/angle/);
  assert.match(readContainer(container(63,0,0,1)).error,/Aim again/);
  assert.match(readContainer(container(11,0,0,1.5,3,10)).error,/do not agree/);
  assert.equal(readContainer(container(0,2,0,0)),null);
  assert.equal(readContainer(container(1,2,1,0)),null);
  assert.equal(readContainer(container(11,2,1,0,0,0)),null);
  // indirect height, and the other reading of Bosch's table
  near(readContainer(container(10,1,0,2.621,6.255,24.8)).metres,6.255,1e-4);
  const t=25*Math.PI/180;near(readContainer(container(11,0,0,6.723*Math.cos(t),6.723*Math.sin(t),25)).metres,6.723,1e-4);
});
test('tilt gives the height and the right plan position; a typed height wins',()=>{
  const N={nodes:[{id:'A',kind:'station',z:1200},{id:'B',kind:'station',z:900},{id:'1',kind:'point',z:null}],flip:{},side:'left',dists:[{a:'A',b:'B',d:Math.hypot(4000,300)}]};
  const target=[1500,2500,2600];
  for(const [id,x,z] of [['A',0,1200],['B',4000,900]]){const flat=Math.hypot(target[0]-x,target[1]);N.dists.push({a:id,b:'1',d:Math.hypot(flat,target[2]-z),tilt:Math.atan2(target[2]-z,flat)*180/Math.PI})}
  const before=structuredClone(N),p=solveNetwork(N,3);
  assert.deepEqual(N,before);
  ['x','y','z'].forEach((k,i)=>near(p.sol.get('1')[k],target[i],1e-3));
  near(tiltHeight(N,'1').off,0,1e-6);
  N.nodes[2].z=2000;near(solveNetwork(N,3).sol.get('1').z,2000);
  N.nodes[2].z=null;N.nodes[1].z=1200;assert.ok(tiltHeight(N,'1').off>100);
});
test('a turning angle places a spot from one station and settles its side',()=>{
  const N={nodes:[{id:'A',kind:'station',z:0},{id:'B',kind:'station',z:0},{id:'1',kind:'point',z:null}],flip:{},side:'left',dists:[{a:'A',b:'B',d:4000},{a:'A',b:'1',d:2000,turn:90,tilt:30}]};
  let s=solveNetwork(N,3),p=s.sol.get('1');
  near(p.x,0,1e-6);near(p.y,-2000*Math.cos(Math.PI/6),1e-6);near(p.z,1000,1e-6);   // clockwise from A to B is the right-hand side
  assert.ok(p.dial&&p.sig>25&&p.sig<40);assert.equal(s.rings.length,0);
  N.dists[1]={a:'B',b:'1',d:2000,turn:90};p=solveNetwork(N,3).sol.get('1');near(p.x,4000,1e-6);near(p.y,2000,1e-6);
  // with a second distance the exact distances decide the position, and the rough angle only picks the side
  const q=[1000,-1500];N.dists=[N.dists[0],{a:'A',b:'1',d:Math.hypot(...q),turn:54},{a:'B',b:'1',d:Math.hypot(3000,1500)}];
  p=solveNetwork(N,3).sol.get('1');near(p.x,1000,1e-3);near(p.y,-1500,1e-3);assert.ok(!p.dial);
  delete N.dists[1].turn;near(solveNetwork(N,3).sol.get('1').y,1500,1e-3);
});

test('horizontal length and beam length give the same place, and the height is never counted twice',()=>{
  const r=readContainer(bytes('c055102e009906758ae83fe31415402e2a1a428a')),a=r.tilt*Math.PI/180;
  near(r.length,1.8167,1e-4);
  const make=edge=>({nodes:[{id:'A',kind:'station',z:1000},{id:'B',kind:'station',z:1000},{id:'1',kind:'point',z:null}],flip:{},side:'left',dists:[{a:'A',b:'B',d:3000},{a:'A',b:'1',...edge},{a:'B',b:'1',d:2500,flat:true}]});
  const slope=r.metres*Math.sin(a)/r.length;
  const flat=solveNetwork(make({d:r.length*1000,flat:true,tilt:r.tilt,slope}),3),beam=solveNetwork(make({d:r.metres*1000,tilt:r.tilt}),3);
  const p=flat.sol.get('1'),q=beam.sol.get('1');
  near(Math.hypot(p.x,p.y),r.length*1000,1e-3);near(Math.hypot(p.x-3000,p.y),2500,1e-3);
  near(p.z,1000+r.metres*1000*Math.sin(a),1e-6);near(p.z,q.z,1e-6);
  assert.ok(Math.hypot(p.x-q.x,p.y-q.y)<8);   // the laser's own length and beam x cos(tilt) differ by 5 mm here
  assert.equal(flat.res.size,0);near(flat.errors.get(1),0,1e-3);
  const N=make({d:r.length*1000,flat:true,tilt:r.tilt,slope});N.nodes[2].z=5000;   // a typed height must not change a horizontal length
  near(Math.hypot(solveNetwork(N,3).sol.get('1').x,solveNetwork(N,3).sol.get('1').y),r.length*1000,1e-3);
  const c=calibratedCopy(N,'copy');c.cal.lengths.push({a:'A',b:'1',d:Math.hypot(r.length*1000,4000)});
  near(solveNetwork(c,3).errors.get(1),0,.01);
});

test('each spot keeps its own place, also between stations that do not lie along A–B',()=>{
  const N=fixture();N.dists=N.dists.filter(e=>!(e.a==='C'&&e.b==='1')&&!(e.a==='A'&&e.b==='2'));   // 1 from A and B, 2 from B and C
  let s=solveNetwork(N,3);keepPlaces(N,s.sol);
  const start=new Map([...s.sol].map(([id,p])=>[id,[p.x,p.y]])),same=(sol,ids)=>ids.forEach(id=>{near(sol.get(id).x,start.get(id)[0],1e-3);near(sol.get(id).y,start.get(id)[1],1e-3)});
  for(const [id,rest] of [['1',['C','2']],['2',['C','1']]]){
    const M=structuredClone(N),t=s.sol.get(id).two;M.pick[id]={p:t.p,q:t.q,left:!t.left,set:true};
    const m=solveNetwork(M,3);near(m.sol.get(id).x,t.alt[0],1e-3);near(m.sol.get(id).y,t.alt[1],1e-3);
    assert.equal(m.sol.get(id).two.by,'you');same(m.sol,rest);assert.equal(m.res.size,0);
  }
  N.side='right';same(solveNetwork(N,3).sol,['1','2','C']);   // the old default no longer moves anything
});
test('a new spot goes beside its neighbour, one that was moved stays, and a saved left/right choice is kept',()=>{
  const at={1:[1000,-2000],2:[2000,-2100],3:[3000,-1900]},N={nodes:[...'AB'].map(id=>({id,label:id,kind:'station',z:0})),flip:{},pick:{},pids:{},side:'left',dists:[{a:'A',b:'B',d:9000}]};
  const add=id=>{N.nodes.push({id,label:id,kind:'point',z:null});for(const [s,x] of [['A',0],['B',9000]])N.dists.push({a:s,b:id,d:Math.hypot(at[id][0]-x,at[id][1])});
    keepPlaces(N,solveNetwork(N,3).sol);N.pids[id]=+id};
  add('1');near(solveNetwork(N,3).sol.get('1').y,2000,1e-3);
  N.pick[1].left=false;N.pick[1].set=true;add('2');add('3');
  const s=solveNetwork(N,3).sol;for(const id of '123')near(s.get(id).y,at[id][1],1e-3);
  const old=fixture();old.dists=old.dists.filter(e=>e.a!=='C'&&e.b!=='C');old.flip[2]=true;keepPlaces(old,solveNetwork(old,3).sol);
  old.flip={};near(solveNetwork(old,3).sol.get('2').y,-2400,1e-3);near(solveNetwork(old,3).sol.get('1').y,2400,1e-3);
});
test('your choice wins over a third reading and an angle, and says when they disagree',()=>{
  const N=fixture();keepPlaces(N,solveNetwork(N,3).sol);
  assert.equal(solveNetwork(N,3).sol.get('1').two.by,'third');
  N.dists=N.dists.filter(e=>!(e.a==='C'&&e.b==='1'));N.dists.find(e=>e.a==='A'&&e.b==='1').turn=-50;   // the angle says left
  assert.equal(solveNetwork(N,3).sol.get('1').two.by,'angle');
  N.pick[1]={p:'A',q:'B',left:false,set:true};
  const p=solveNetwork(N,3).sol.get('1');near(p.y,-2400,1e-3);assert.equal(p.two.by,'you');assert.ok(p.two.against);
  delete N.pick[1];near(solveNetwork(N,3).sol.get('1').y,2400,1e-3);
});

test('stations can be tied to any others: D sees only B and C, and E only D and shared spots',()=>{
  const at={A:[0,0,0],B:[8000,0,200],C:[7000,5000,-100],D:[13000,4000,300],E:[18000,7500,0],1:[12000,8000,100],2:[15000,8500,0],3:[14500,2000,0]};
  const N={name:'n',pids:{},pick:{},flip:{},side:'left',nodes:[...'ABEDC123'].map(id=>({id,label:id,kind:/\d/.test(id)?'point':'station',z:at[id][2]})),
    dists:['AB','AC','BC','BD','CD','DE','C1','D1','B1','C2','D2','B2','E1','E2','E3','D3','B3'].map(([a,b])=>({a,b,d:Math.hypot(...at[a].map((v,i)=>v-at[b][i]))}))};
  let s=solveNetwork(N,3);
  // choose the hollow dot where the true place is there, as a user would
  for(const id of 'CD123E'){const q=s.sol.get(id),far=(x,y)=>Math.hypot(x-at[id][0],y-at[id][1]);
    if(q.two&&far(...q.two.alt)<far(q.x,q.y)-1){N.pick[id]={p:q.two.p,q:q.two.q,left:!q.two.left,set:true};s=solveNetwork(N,3)}}
  for(const id of Object.keys(at)){near(s.sol.get(id).x,at[id][0],.5);near(s.sol.get(id).y,at[id][1],.5)}
  assert.equal(s.res.size,0);
  N.dists.find(e=>e.a==='C'&&e.b==='D').d+=400;assert.ok(solveNetwork(N,3).res.size>0);
});
