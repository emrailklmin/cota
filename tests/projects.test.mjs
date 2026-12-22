import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {existsSync,readdirSync} from 'node:fs';
import {cleanProject,compare,contentOf,packAll,packProject,readAll,readProject,versionsToDrop} from '../store.js';
import {mergeProject,refine,combineClouds} from '../merge.js';
import {identityPose,movePoint} from '../registration.js';

const group=(id,name)=>({id,name,color:'#000000',visible:true,surface:'hull',alpha:1});
const project=(over={})=>({id:'p1',updated:5,title:'Shed ÅÄÖ',by:'',for:'',notes:'',unit:'mm',edges:[[1,2]],faces:[],dists:[{a:1,b:2,d:1000}],active:1,
  groups:[group(1,'Object 1')],points:[{id:1,g:1,label:'A',x:0,y:0,z:0},{id:2,g:1,label:'B',x:1000,y:0,z:0}],...over});
const scan=(id,name,over={})=>({id,name,count:2,size:3,cunit:'auto',pose:{...identityPose(),x:500},matches:[],...over});

test('a project file brings back the project and its scans exactly',async()=>{
  const p=cleanProject(project({scans:[scan('s1','rum å.xyz'),scan('s2','missing.ply')]})),bytes='1 2 3\n4 5 6\n';
  const {blob,missing}=await packProject(p,async id=>id==='s1'?new Blob([bytes]):undefined);
  assert.deepEqual(missing,['missing.ply']);
  const r=await readProject(blob);
  assert.equal(contentOf(r.project),contentOf(p));assert.equal(r.project.id,'p1');
  assert.equal(await r.scans.get('s1').text(),bytes);assert.equal(r.scans.size,1);
});
test('cut-off, altered, empty and foreign files are refused',async()=>{
  const {blob}=await packProject(project(),async()=>{}),u=new Uint8Array(await blob.arrayBuffer());
  await assert.rejects(readProject(blob.slice(0,blob.size-30)),/damaged/);
  const v=u.slice();v[120]^=1;await assert.rejects(readProject(new Blob([v])),/damaged/);
  await assert.rejects(readProject(new Blob([''])),/empty/);
  await assert.rejects(readProject(new Blob(['{"points":[{"id":1'])),/not a complete/);
  await assert.rejects(readProject(new Blob(['{"a":1}'])),/not a Cota/);
  await assert.rejects(readProject(new Blob([JSON.stringify(project({points:[{id:1,label:'A',x:null,y:0,z:0}]}))])),/no X value/);
});
test('an old .json opens, always with the same id',async()=>{
  const old=project();delete old.id;delete old.updated;
  const a=await readProject(new Blob([JSON.stringify(old)])),b=await readProject(new Blob([JSON.stringify(old,null,1)]));
  assert.ok(a.project.id);assert.equal(a.project.id,b.project.id);
});
test('old versions are thinned to one a day, newest 30 always kept',()=>{
  const day=86400000,now=Date.parse('2026-12-22T12:00');
  const list=Array.from({length:30},(_,i)=>({key:i,t:now-i*1000})).concat([1,2,3].map(i=>({key:100+i,t:now-3*day-i*1000})));
  assert.deepEqual(versionsToDrop(list),[102,103]);
});
test('merging keeps the first project untouched and converts the second',()=>{
  const a=project(),before=structuredClone(a);
  const b=project({id:'p2',title:'Garage',unit:'m',points:[{id:1,g:1,label:'A',x:1,y:2,z:3},{id:7,g:1,label:'Q',x:2,y:0,z:0,tri:true}],edges:[[1,7]],dists:[],
    nets:[{name:'N',nodes:[{id:'A',kind:'station',z:1}],dists:[{a:'A',b:'p1',d:2}],pids:{p1:7},gSurf:1,gSt:null,flip:{}}],
    scans:[scan('s1','x.ply',{pose:{...identityPose(),x:.5},matches:[{index:0,pid:7},{index:1,ref:{scan:'s2',index:0}}]}),scan('s2','y.ply')]});
  const saved=structuredClone(b),ids=new Map(mergeProject(a,b));
  assert.deepEqual(b,saved);assert.deepEqual(a.points.slice(0,2),before.points);
  assert.deepEqual(a.points[2],{id:3,g:2,label:'A',x:1000,y:2000,z:3000});
  assert.deepEqual(a.edges,[[1,2],[3,9]]);assert.equal(a.groups[1].name,'Garage: Object 1');
  assert.equal(a.nets[0].dists[0].d,2000);assert.equal(a.nets[0].pids.p1,9);assert.equal(a.nets[0].gSurf,2);
  assert.equal(a.scans[0].pose.x,500);assert.equal(a.scans[0].matches[0].pid,9);assert.equal(a.scans[0].matches[1].ref.scan,ids.get('s2'));
  cleanProject(a);
});
function room(n,seed){ // floor, two walls and a box
  let s=seed;const r=()=>(s=s*16807%2147483647)/2147483647,P=[];
  for(let i=0;i<n;i++){const u=r(),v=r(),k=i%5;P.push(...(k<2?[u*5000,v*4000,0]:k===2?[u*5000,0,v*2500]:k===3?[0,u*4000,v*2500]:[1500+u*900,2000,v*800]).map(x=>x+(r()-.5)*4))}
  return Float64Array.from(P);
}
for(const tilt of [false,true])test('fine-tuning puts a displaced scan back'+(tilt?', tilt included':''),()=>{
  const target=room(40000,11),same=room(20000,77),off={...identityPose(),x:90,y:-70,z:50,yaw:2,...(tilt?{pitch:1,roll:-1.2}:{})};
  const r=refine(same,target,off,{tilt});
  assert.ok(r.moved&&r.after.rms<r.before.rms);
  for(const p of [[0,0,0],[5000,4000,0],[0,4000,2500]]){const q=movePoint(p,r.pose);assert.ok(Math.hypot(...q.map((v,i)=>v-p[i]))<8,'corner is off by '+q.map((v,i)=>v-p[i]))}
});
test('fine-tuning recovers from a rough start when the scans only partly overlap',()=>{
  const cutAt=(P,keep)=>{const o=[];for(let i=0;i<P.length;i+=3)if(keep(P[i]))o.push(P[i],P[i+1],P[i+2]);return Float64Array.from(o)};
  const a=cutAt(room(40000,5),x=>x<4000),b=room(20000,6),r=refine(b,a,{...identityPose(),x:330,y:-200,yaw:3});
  for(const p of [[0,0,0],[5000,4000,0]]){const q=movePoint(p,r.pose);assert.ok(Math.hypot(...q.map((v,i)=>v-p[i]))<8,'off by '+q.map((v,i)=>v-p[i]))}
});
test('fine-tuning refuses scans that do not overlap',()=>assert.throws(()=>refine(room(5000,3),room(5000,4),{...identityPose(),x:90000}),/overlap/));
test('combining keeps every point, or one per cube',async()=>{
  const a={pos:Float32Array.from([0,0,0,1,0,0]),col:Float32Array.from([1,0,0,0,1,0])},b={pos:Float32Array.from([50,0,0]),col:null};
  assert.equal(combineClouds([a,b],'mm').count,3);assert.equal(combineClouds([a,b],'mm',10).count,2);
  const buf=await combineClouds([a,b],'mm').blob.arrayBuffer();assert.equal((new TextDecoder().decode(buf.slice(0,300)).match(/element vertex (\d+)/))[1],'3');
});
// Real projects of your own, if there are any in output/recovery. They are not part of the repository.
const own=new URL('../output/recovery/',import.meta.url);
for(const name of existsSync(own)?readdirSync(own).filter(n=>n.endsWith('.cota')):[])test('a real project opens complete: '+name,async()=>{
  const {project:p}=await readProject(new Blob([await readFile(new URL(encodeURIComponent(name),own))]));
  assert.ok(p.points.length>0);assert.equal(contentOf(cleanProject(p)),contentOf(p));
});

test('all projects go into one file and come back with versions, scans and settings',async()=>{
  const rec=(p,updated)=>({id:p.id,rev:'r',title:p.title,updated,json:JSON.stringify(p)});
  const a=project({scans:[scan('s1','room.ply'),scan('s2','lost.ply')]}),b=project({id:'p2',title:'Fence'}),old=project({title:'Shed, earlier',scans:[scan('s3','old.ply')]});
  const files={s1:new File(['one'],'room.ply'),s3:new File(['three'],'old.ply')};
  const {blob,count,missing}=await packAll({projects:[rec(a,9),{...rec(b,8),deleted:1}],versions:[{key:4,pid:'p1',t:3,why:'x',json:JSON.stringify(old)},{key:5,pid:'gone',t:3,json:'{}'}],settings:{'cota.laser':'{"off":22.8}'}},async id=>files[id]);
  assert.equal(count,1);assert.deepEqual(missing,['lost.ply']);
  const all=await readAll(blob);
  assert.deepEqual(all.projects.map(p=>p.id),['p1','p2']);assert.equal(all.projects[0].json,JSON.stringify(a));
  assert.deepEqual(all.versions.map(v=>v.pid),['p1']);assert.equal(all.settings['cota.laser'],'{"off":22.8}');
  assert.equal(await all.scans.get('s1').text(),'one');assert.equal(await all.scans.get('s3').text(),'three');
  assert.equal(await readAll((await packProject(a,async()=>null)).blob),null);assert.equal(await readAll(new Blob(['{}'])),null);
  const bytes=new Uint8Array(await blob.arrayBuffer());bytes[200]^=1;await assert.rejects(readAll(new Blob([bytes])),/damaged/);
});
test('bringing projects in never replaces a newer one',()=>{
  const rec=(title,updated)=>({updated,json:JSON.stringify(project({title}))});
  assert.equal(compare(undefined,rec('a',1)),'added');assert.equal(compare(rec('a',5),rec('a',1)),'same');
  assert.equal(compare(rec('a',5),rec('b',9)),'updated');assert.equal(compare(rec('a',9),rec('b',5)),'kept');
});
